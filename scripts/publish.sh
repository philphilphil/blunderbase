#!/bin/sh
#
# Push the release `scripts/release.sh` cut, and open the GitHub release that ships it.
# Driven by `make publish`.
#
# This is the step that leaves the machine. Everything before it is local and reversible;
# publishing waits for main CI, then the release builds the image, moves `latest` and tells
# Komodo to pull. It is deliberately a separate command you run after looking at the tag.
#
# The release body is the changelog's section for this version, not the tag message —
# `--notes-from-tag` would publish "Blunderbase v0.3.0" and nothing else, and the notes
# are the one part of a release a person actually reads.
set -eu

die() {
	echo "publish: $*" >&2
	exit 1
}

# `## v0.3.0 — 2026-08-28` opens the section and the next `## ` closes it. Comparing the
# heading's second field rather than matching the whole line keeps the date out of it.
changelog_section() {
	awk -v want="$1" '
		# CHANGELOG.md is edited on Windows and checked out CRLF; a stray carriage
		# return would ride into the release body.
		{ sub(/\r$/, "") }
		/^## / { inside = ($2 == want); next }
		inside { line[++n] = $0 }
		END {
			first = 1
			last = n
			while (first <= n && line[first] ~ /^[[:space:]]*$/) first++
			while (last >= first && line[last] ~ /^[[:space:]]*$/) last--
			for (i = first; i <= last; i++) print line[i]
		}
	' CHANGELOG.md
}

# The desktop installers `make desktop` left under desktop/dist go up with the release,
# renamed to carry the version and the platform in one readable name — a file that says
# which Blunderbase it is once it is sitting in somebody's Downloads folder, and does not
# collide with the last one they kept. The site's download buttons link these names
# directly: scripts/site.sh writes the version from pyproject.toml into the page, and the
# push below is what rebuilds blunderbase.org, so the two names here and the two URLs
# there have to agree. The name is built from the tag, and the file it is built from is
# found by version, so a stale build from the last release cannot ride along under this
# release's name.
find_installer() {
	set -- "desktop/dist/$1/Blunderbase_${version}_$2"
	[ -f "$1" ] && echo "$1"
}

# Called once `version` is known, which is why the two names are set here and not at the
# top of the file: under `set -u` they would abort the script before the tag is read.
find_installers() {
	mac_asset="Blunderbase-${version}-macOS-arm64.dmg"
	win_asset="Blunderbase-${version}-Windows-x64-setup.exe"
	mac=$(find_installer mac aarch64.dmg || true)
	win=$(find_installer windows x64-setup.exe || true)
	if [ -z "$mac" ] || [ -z "$win" ]; then
		[ -n "${BB_SKIP_DESKTOP:-}" ] || die "desktop/dist has no $version installers for both platforms — run \`make desktop\` first, or BB_SKIP_DESKTOP=1 to release without them (the site's download buttons will point at files that do not exist)"
	fi
	find_update_artifacts
}

# What the installed apps update from (desktop/src-tauri/src/updater.rs). Each asks
# `releases/latest/download/latest.json` — the endpoint in tauri.conf.json, on this
# repository — and the file names a download and its signature per platform. On macOS that
# is the signed `.app.tar.gz` `build-macos.sh` copied out beside the .dmg; on Windows it is
# the installer itself, with the `.sig` the workflow made beside it. Both are found by
# version, like the installers, and only beside an installer of the same build.
#
# A platform without its signature is left out of latest.json rather than stopping the
# release: its installer still goes up for people to download by hand, and its installed
# apps get "no update for this platform" in their log. With neither, there is no latest.json
# at all, and since "latest" now names this release, every installed app's check finds
# nothing until the next release that has one.
repo=philphilphil/blunderbase

find_update_artifacts() {
	mac_update_asset="Blunderbase-${version}-macOS-arm64.app.tar.gz"
	mac_update=""
	mac_sig=""
	win_sig=""
	if [ -n "$mac" ] && [ -f "desktop/dist/mac/Blunderbase_${version}_aarch64.app.tar.gz.sig" ]; then
		mac_update="desktop/dist/mac/Blunderbase_${version}_aarch64.app.tar.gz"
		mac_sig="$mac_update.sig"
		[ -f "$mac_update" ] || die "$mac_sig has no $mac_update beside it"
	fi
	if [ -n "$win" ] && [ -f "$win.sig" ]; then
		win_sig="$win.sig"
	fi
	[ -n "$mac$win" ] || return 0
	if [ -z "$mac_sig$win_sig" ]; then
		echo "publish: no update signatures for $version — no latest.json, so installed apps are not offered this release (set TAURI_SIGNING_PRIVATE_KEY for the builds; desktop/README.md, \"Updates\")" >&2
		return 0
	fi
	[ -z "$mac" ] || [ -n "$mac_sig" ] ||
		echo "publish: the macOS build has no update archive — latest.json leaves macOS out, and installed Macs are not offered $version" >&2
	[ -z "$win" ] || [ -n "$win_sig" ] ||
		echo "publish: the Windows installer has no .sig — latest.json leaves Windows out, and installed Windows apps are not offered $version" >&2
	return 0
}

asset_url() {
	echo "https://github.com/$repo/releases/download/$tag/$1"
}

# The contents of a `.sig`: one line of base64, which needs no escaping inside a JSON
# string — checked, since a file that is anything else would make latest.json invalid, and
# the updater rejects the whole file then, for every platform.
signature() {
	sig=$(tr -d '\r\n' <"$1")
	case "$sig" in
	"" | *[!A-Za-z0-9+/=]*) die "$1 is not an update signature" ;;
	esac
	echo "$sig"
}

# Lines on stdin as one JSON string: backslashes and quotes escaped, tabs spelled out, lines
# joined with \n. Done in sed, whose backslashes mean the same in every implementation,
# which awk's gsub replacements do not.
json_string() {
	tab=$(printf '\t')
	sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e "s/$tab/\\\\t/g" |
		awk '{ out = out (NR > 1 ? "\\n" : "") $0 } END { printf "\"%s\"", out }'
}

# tauri's static update manifest. `notes` is the changelog section, which the apps do not
# show today but which is what the release says; `pub_date` is RFC 3339. The URLs name the
# assets as `upload_installers` uploads them: renaming a file leaves its signature valid,
# but the URL has to be the name on the release.
write_latest_json() {
	[ -n "$mac_sig$win_sig" ] || return 0
	# Plain assignments, so that a `die` in `signature` stops the script under `set -e`
	# instead of leaving an empty string in the file.
	platforms=""
	if [ -n "$mac_sig" ]; then
		sig=$(signature "$mac_sig")
		platforms=$(printf '    "darwin-aarch64": {\n      "signature": "%s",\n      "url": "%s"\n    }' \
			"$sig" "$(asset_url "$mac_update_asset")")
	fi
	if [ -n "$win_sig" ]; then
		[ -z "$platforms" ] || platforms="$platforms,
"
		sig=$(signature "$win_sig")
		platforms="$platforms$(printf '    "windows-x86_64": {\n      "signature": "%s",\n      "url": "%s"\n    }' \
			"$sig" "$(asset_url "$win_asset")")"
	fi
	notes_json=$(printf '%s\n' "$notes" | json_string)
	printf '{\n  "version": "%s",\n  "notes": %s,\n  "pub_date": "%s",\n  "platforms": {\n%s\n  }\n}\n' \
		"$version" "$notes_json" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$platforms" >"$1/latest.json"
}

# Everything the release carries for the desktop, staged under the names it is published
# as. latest.json sorts after every `Blunderbase-…` name, so `gh` uploads it last and an app
# that checks during the upload finds a manifest only once what it points at is there.
stage_desktop_assets() {
	[ -z "$mac" ] || cp "$mac" "$1/$mac_asset"
	[ -z "$win" ] || cp "$win" "$1/$win_asset"
	if [ -n "$mac_sig" ]; then
		cp "$mac_update" "$1/$mac_update_asset"
		cp "$mac_sig" "$1/$mac_update_asset.sig"
	fi
	[ -z "$win_sig" ] || cp "$win_sig" "$1/$win_asset.sig"
	write_latest_json "$1"
}

upload_installers() {
	[ -n "$mac$win" ] || return 0
	stage=$(mktemp -d)
	stage_desktop_assets "$stage"
	gh release upload "$tag" "$stage"/*
	rm -rf "$stage"
}

# `tests/test_publish_script.py` sources the file this far to run the functions above
# against fake builds; nothing below runs then.
[ -z "${BB_PUBLISH_FUNCTIONS_ONLY:-}" ] || return 0

[ -z "$(git status --porcelain)" ] || die "the working tree is dirty; commit or stash first"

branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = "main" ] || die "HEAD is on '$branch'; releases are published from main"

# One tag, on this commit, spelled the way `make release` spells them.
tag=$(git tag --points-at HEAD --list 'v*' | head -2)
case "$tag" in
"") die "HEAD carries no vX.Y.Z tag — run \`make release v=X.Y.Z\` first" ;;
*"
"*) die "HEAD carries more than one version tag: $(echo "$tag" | tr '\n' ' ')" ;;
esac
version="${tag#v}"
find_installers

notes=$(changelog_section "$tag")
[ -n "$notes" ] || die "CHANGELOG.md has no '## $tag' section — write the notes first"

# A prerelease publishes its image but must not move `latest`, and the workflow reads
# that from the release rather than from the tag's spelling.
prerelease=""
case "$version" in
*-*) prerelease="--prerelease" ;;
esac

if [ -n "${BB_DRY:-}" ]; then
	echo "publish: dry run for $tag — nothing pushed"
	echo "  git push origin main --follow-tags"
	echo "  wait for this commit's main CI to pass"
	echo "  gh release create $tag --title \"Blunderbase $tag\" $prerelease --notes-file -"
	[ -z "$mac" ] || echo "  gh release upload $tag $mac  (as $mac_asset)"
	[ -z "$mac_sig" ] || echo "  gh release upload $tag $mac_update  (as $mac_update_asset)"
	[ -z "$mac_sig" ] || echo "  gh release upload $tag $mac_sig  (as $mac_update_asset.sig)"
	[ -z "$win" ] || echo "  gh release upload $tag $win  (as $win_asset)"
	[ -z "$win_sig" ] || echo "  gh release upload $tag $win_sig  (as $win_asset.sig)"
	if [ -n "$mac_sig$win_sig" ]; then
		preview=$(mktemp -d)
		write_latest_json "$preview"
		echo "  gh release upload $tag latest.json, last:"
		sed 's/^/    /' "$preview/latest.json"
		rm -rf "$preview"
	fi
	echo "  notes:"
	echo "$notes" | sed 's/^/    /'
	exit 0
fi

git push origin main --follow-tags

# The release workflow builds and deploys; it does not spend another pair of runners
# repeating the backend and web suites. Wait for the push workflow that already owns
# that proof before creating the release. A newly pushed run can take a moment to appear.
sha=$(git rev-parse HEAD)
run_id=""
attempt=0
while [ -z "$run_id" ] && [ "$attempt" -lt 30 ]; do
	run_id=$(gh run list --workflow=ci.yml --event=push --commit="$sha" --limit=1 \
		--json databaseId --jq '.[0].databaseId // empty')
	[ -n "$run_id" ] || sleep 2
	attempt=$((attempt + 1))
done
[ -n "$run_id" ] || die "main CI for $sha did not appear within 60 seconds"
echo "publish: waiting for main CI run $run_id"
gh run watch "$run_id" --exit-status || die "main CI failed; the release was not created"

# shellcheck disable=SC2086  # $prerelease is a flag or nothing, and must not be quoted.
printf '%s\n' "$notes" |
	gh release create "$tag" --title "Blunderbase $tag" $prerelease --notes-file -
upload_installers

echo "publish: $tag released. The release builds the image and Komodo pulls it — watch it with"
echo "  gh run watch \$(gh run list --workflow=release --limit=1 --json databaseId --jq '.[0].databaseId')"
