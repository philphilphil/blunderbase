#!/bin/sh
# Build the web UI, frozen backend, and native macOS bundles.
#
# The manual is not built here: `make desktop-macos` builds it first (`make docs`), and the
# `--add-data` below freezes `manual-site/` into the bundle so `/manual/` works offline in
# the desktop app. `config.py` resolves `root` to the unpacked bundle directory, which is
# where PyInstaller puts both `web/dist` and `manual-site`.
set -eu

desktop_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
repo_dir=$(CDPATH= cd -- "$desktop_dir/.." && pwd)
tauri_dir="$desktop_dir/src-tauri"
pyinstaller_dir="$desktop_dir/.pyinstaller"

# Signing. A build downloaded from the internet is quarantined, and since Sequoia an
# unsigned quarantined app is refused as "damaged" rather than offered an override, so a
# public build has to be signed with a Developer ID certificate and notarized. The
# variables are tauri's own (APPLE_SIGNING_IDENTITY for the identity; APPLE_ID,
# APPLE_PASSWORD and APPLE_TEAM_ID, or an App Store Connect API key, for notarization),
# read from the environment or from desktop/.signing.env, which is ignored by git. Without
# them the build is ad-hoc signed and runs on the machine that built it, which is what
# development wants. desktop/README.md, "Signing", walks through the setup.
#
# tauri signs the shell, the frameworks and any sidecar, then notarizes and staples the
# bundle — but not the files it copies into Contents/Resources, which is where the frozen
# backend lives, and notarization rejects a bundle with one unsigned Mach-O inside. So
# PyInstaller signs its own output first, every collected library and the executable,
# with the hardened runtime and the backend's entitlements; tauri's signature of the
# bundle then seals them.
[ ! -f "$desktop_dir/.signing.env" ] || . "$desktop_dir/.signing.env"
if [ -n "${APPLE_SIGNING_IDENTITY:-}" ]; then
  set -- --codesign-identity "$APPLE_SIGNING_IDENTITY" \
    --osx-entitlements-file "$desktop_dir/backend-entitlements.plist"
  echo "signing as $APPLE_SIGNING_IDENTITY"
  [ -n "${APPLE_ID:-}${APPLE_API_KEY:-}" ] || echo "no notarization credentials set; the build will be signed but not notarized" >&2
else
  set --
  echo "APPLE_SIGNING_IDENTITY is not set; the build is ad-hoc signed and only runs on this machine"
fi

# Updates. `createUpdaterArtifacts` in tauri.conf.json makes tauri pack the finished .app
# into Blunderbase.app.tar.gz and sign that with the updater key, whose public half is the
# `pubkey` installed apps check every update against. The key is TAURI_SIGNING_PRIVATE_KEY
# (a path to the key file, or its contents), from the environment or desktop/.signing.env;
# desktop/README.md, "Updates", has the lines. Without it tauri would refuse to build at all,
# so a developer's build switches the archive off instead and says so: it still runs, it
# just can never be offered to an installed app as an update. The key has no password, and
# tauri prompts for one unless the variable is set, so an unset password means empty.
if [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD-}"
  updater_config=
  echo "signing the update archive with the updater key"
else
  updater_config="$tauri_dir/no-updater.conf.json"
  echo "TAURI_SIGNING_PRIVATE_KEY is not set; the build has no update archive and cannot be offered as an update" >&2
fi

cd "$repo_dir/web"
pnpm build

rm -rf "$pyinstaller_dir"
mkdir -p "$pyinstaller_dir/dist" "$pyinstaller_dir/work" "$pyinstaller_dir/spec"

# The backend is frozen from an environment of its own, resolved for the oldest macOS the app
# says it runs on (`minimumSystemVersion` in tauri.conf.json). Left to itself uv picks wheels
# for the Mac that builds, and NumPy has one that needs macOS 14: the app would then start on
# this machine and not on an older one. The developer's own `.venv` is left alone.
export UV_PROJECT_ENVIRONMENT="$desktop_dir/.venv-build"
mac=aarch64-apple-darwin
MACOSX_DEPLOYMENT_TARGET=$(sed -n 's/.*"minimumSystemVersion": "\([^"]*\)".*/\1/p' "$tauri_dir/tauri.conf.json")
export MACOSX_DEPLOYMENT_TARGET

cd "$repo_dir"
UV_CACHE_DIR="$repo_dir/.uv-desktop-cache" uv run --frozen --python-platform "$mac" --group desktop-build pyinstaller \
  --noconfirm \
  --clean \
  --onedir \
  --noconsole \
  --name blunderbase-desktop \
  --paths "$repo_dir" \
  --collect-submodules backend \
  --add-data "$repo_dir/backend/migrations:backend/migrations" \
  --add-data "$repo_dir/backend/data:backend/data" \
  --add-data "$repo_dir/web/dist:web/dist" \
  --add-data "$repo_dir/manual-site:manual-site" \
  --distpath "$pyinstaller_dir/dist" \
  --workpath "$pyinstaller_dir/work" \
  --specpath "$pyinstaller_dir/spec" \
  ${1+"$@"} \
  "$desktop_dir/backend_entry.py"

# Two things PyInstaller's signing leaves that notarization rejects, both in the
# Python.framework it assembles under _internal:
#
# - It signs the framework's binary as a bundle (the Info.plist beside it makes codesign
#   treat it as one) but never writes the bundle's _CodeSignature, so the signature
#   promises a resource seal that is not there — "The signature of the binary is invalid".
#   Signing the Versions/<n> directory ourselves writes the seal and verifies.
# - It links to the binary from outside the framework: `_internal/Python`, which the
#   bootloader opens, and inside it (Python -> Versions/Current/Python and so on). tauri's
#   resource copy follows symlinks, so each would become a bare copy of the binary carrying
#   a bundle signature, which is the same rejection again. The ones inside the framework go
#   — nothing loads through them, which the smoke test below proves. The bootloader's is
#   made a real file here and signed as a plain binary, six megabytes for a bundle that
#   passes.
#
# Only a framework build of Python has any of this. uv's own interpreter is not one: it
# freezes as a plain `_internal/libpython3.x.dylib`, which PyInstaller signs like every
# other library, and there is nothing to repair.
internal="$pyinstaller_dir/dist/blunderbase-desktop/_internal"
if [ -n "${APPLE_SIGNING_IDENTITY:-}" ] && [ -d "$internal/Python.framework" ]; then
  find "$internal/Python.framework" -type l -delete
  for version in "$internal"/Python.framework/Versions/*; do
    codesign --force --timestamp --options runtime -s "$APPLE_SIGNING_IDENTITY" "$version"
    codesign --verify --strict "$version"
  done
  rm "$internal/Python"
  cp "$internal"/Python.framework/Versions/*/Python "$internal/Python"
  codesign --force --timestamp --options runtime -s "$APPLE_SIGNING_IDENTITY" "$internal/Python"
  codesign --verify --strict "$internal/Python"
fi

UV_CACHE_DIR="$repo_dir/.uv-desktop-cache" uv run --frozen --python-platform "$mac" --group desktop-build \
  python "$desktop_dir/scripts/smoke-backend.py" \
  "$pyinstaller_dir/dist/blunderbase-desktop/blunderbase-desktop"

cd "$desktop_dir"
pnpm exec tauri icon "$repo_dir/docs/design/brand/logo.png" --output "$tauri_dir/icons"
if [ -n "$updater_config" ]; then
  pnpm exec tauri build --bundles app,dmg --config "$updater_config"
else
  pnpm exec tauri build --bundles app,dmg
fi

# The update archive should hold the same notarized, stapled app as the .dmg, so that an
# updated install is the same thing as a fresh one. tauri gets the order right — it signs, notarizes and staples the .app while bundling it, and packs the archive
# from it afterwards — but it does not check the stapler's exit status, so a staple that
# failed would ship quietly. Validate it here, before anything is copied out.
app_bundle="$tauri_dir/target/release/bundle/macos/Blunderbase.app"
if [ -n "${APPLE_SIGNING_IDENTITY:-}" ] && [ -n "${APPLE_ID:-}${APPLE_API_KEY:-}" ]; then
  xcrun stapler validate "$app_bundle"
fi

# The .dmg is copied out to sit beside the Windows installer `windows-ci.sh` collects, so a
# finished `make desktop` leaves both platforms together under desktop/dist instead of one
# there and one seven directories deep in the Rust target tree. Only the .dmg and the update
# archive with its signature: the bundle directory also holds tauri's own bundle_dmg.sh and
# the generated icon, and dist/ is the place you go to find something to hand to somebody.
# The .app is left where it is built, which is where `open` wants it during development.
#
# tauri names the archive after the app, not the version, so it is copied under the .dmg's
# own `Blunderbase_<version>_aarch64` stem: `scripts/publish.sh` finds the release's files by
# version, and an archive left over from an older build cannot pass for this one.
dist_dir="$desktop_dir/dist/mac"
rm -rf "$dist_dir"
mkdir -p "$dist_dir"
cp "$tauri_dir"/target/release/bundle/dmg/*.dmg "$dist_dir"
if [ -z "$updater_config" ]; then
  version=$(sed -n 's/^  "version": "\([^"]*\)",*$/\1/p' "$tauri_dir/tauri.conf.json")
  archive="$dist_dir/Blunderbase_${version}_aarch64.app.tar.gz"
  cp "$app_bundle.tar.gz" "$archive"
  cp "$app_bundle.tar.gz.sig" "$archive.sig"
fi

echo "macOS installer: $dist_dir"
echo "Desktop bundles: $tauri_dir/target/release/bundle"
