"""The desktop half of `scripts/publish.sh`: which files go up, and the `latest.json` the
installed apps update from.

A wrong `latest.json` fails quietly and far away — every installed app logs a failed check
and nobody is offered the release — so the manifest is built here against fake builds
under `desktop/dist` and read back as JSON. The script is sourced with
`BB_PUBLISH_FUNCTIONS_ONLY=1`, which stops it after its functions are defined and before it
looks at git or GitHub.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

PUBLISH = Path(__file__).resolve().parents[1] / "scripts" / "publish.sh"

VERSION = "1.2.3"
MAC_SIG = "dW50cnVzdGVkIGNvbW1lbnQ6IG1hYw=="
WIN_SIG = "dW50cnVzdGVkIGNvbW1lbnQ6IHdpbg=="
CHANGELOG = (
    "# Changelog\n\n## Unreleased\n\n"
    f"## v{VERSION} — 2026-12-07\n\n"
    '- Added a "quoted" thing\n'
    "- Fixed a back\\slash and a\ttab\n\n"
    "## v1.2.2 — 2026-11-30\n\n- Older\n"
)

DRIVER = """
set -eu
BB_PUBLISH_FUNCTIONS_ONLY=1 . "$1"
version=$2
tag=v$version
notes=$(changelog_section "$tag")
find_installers
mkdir out
stage_desktop_assets out
"""


def build(
    root: Path,
    *,
    mac: bool = True,
    mac_sig: str | None = MAC_SIG,
    win: bool = True,
    win_sig: str | None = WIN_SIG,
) -> None:
    (root / "CHANGELOG.md").write_text(CHANGELOG, encoding="utf-8")
    mac_dir = root / "desktop" / "dist" / "mac"
    win_dir = root / "desktop" / "dist" / "windows"
    mac_dir.mkdir(parents=True)
    win_dir.mkdir(parents=True)
    if mac:
        (mac_dir / f"Blunderbase_{VERSION}_aarch64.dmg").write_bytes(b"dmg")
        if mac_sig is not None:
            archive = mac_dir / f"Blunderbase_{VERSION}_aarch64.app.tar.gz"
            archive.write_bytes(b"tar")
            # tauri writes the signature without a trailing newline; a copy edited on
            # Windows may carry CRLF. Both have to come out as the bare base64.
            (mac_dir / f"{archive.name}.sig").write_text(mac_sig + "\r\n")
    if win:
        installer = win_dir / f"Blunderbase_{VERSION}_x64-setup.exe"
        installer.write_bytes(b"exe")
        if win_sig is not None:
            (win_dir / f"{installer.name}.sig").write_text(win_sig)


def publish(root: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["sh", "-c", DRIVER, "publish-test", str(PUBLISH), VERSION],
        cwd=root,
        env={"PATH": "/usr/bin:/bin", "BB_SKIP_DESKTOP": "1"},
        capture_output=True,
        text=True,
        check=False,
    )


def asset(name: str) -> str:
    return f"https://github.com/philphilphil/blunderbase/releases/download/v{VERSION}/{name}"


def test_both_platforms(tmp_path: Path) -> None:
    build(tmp_path)
    result = publish(tmp_path)
    assert result.returncode == 0, result.stderr
    out = tmp_path / "out"

    assert sorted(path.name for path in out.iterdir()) == [
        f"Blunderbase-{VERSION}-Windows-x64-setup.exe",
        f"Blunderbase-{VERSION}-Windows-x64-setup.exe.sig",
        f"Blunderbase-{VERSION}-macOS-arm64.app.tar.gz",
        f"Blunderbase-{VERSION}-macOS-arm64.app.tar.gz.sig",
        f"Blunderbase-{VERSION}-macOS-arm64.dmg",
        "latest.json",
    ]
    manifest = json.loads((out / "latest.json").read_text())
    assert manifest["version"] == VERSION
    assert manifest["notes"] == '- Added a "quoted" thing\n- Fixed a back\\slash and a\ttab'
    assert manifest["pub_date"].endswith("Z")
    assert manifest["platforms"] == {
        "darwin-aarch64": {
            "signature": MAC_SIG,
            "url": asset(f"Blunderbase-{VERSION}-macOS-arm64.app.tar.gz"),
        },
        "windows-x86_64": {
            "signature": WIN_SIG,
            "url": asset(f"Blunderbase-{VERSION}-Windows-x64-setup.exe"),
        },
    }
    # Every URL in the manifest names a file that is going up with it.
    for platform in manifest["platforms"].values():
        assert (out / platform["url"].rsplit("/", 1)[1]).is_file()


def test_one_platform_without_a_signature_is_left_out(tmp_path: Path) -> None:
    build(tmp_path, win_sig=None)
    result = publish(tmp_path)
    assert result.returncode == 0, result.stderr
    assert "leaves Windows out" in result.stderr

    manifest = json.loads((tmp_path / "out" / "latest.json").read_text())
    assert list(manifest["platforms"]) == ["darwin-aarch64"]
    assert (tmp_path / "out" / f"Blunderbase-{VERSION}-Windows-x64-setup.exe").is_file()


def test_only_windows(tmp_path: Path) -> None:
    build(tmp_path, mac=False)
    result = publish(tmp_path)
    assert result.returncode == 0, result.stderr

    manifest = json.loads((tmp_path / "out" / "latest.json").read_text())
    assert list(manifest["platforms"]) == ["windows-x86_64"]


@pytest.mark.parametrize("installers", [True, False])
def test_no_signatures_no_manifest(tmp_path: Path, installers: bool) -> None:
    build(tmp_path, mac=installers, win=installers, mac_sig=None, win_sig=None)
    result = publish(tmp_path)
    assert result.returncode == 0, result.stderr
    assert not (tmp_path / "out" / "latest.json").exists()
    if installers:
        assert "no latest.json" in result.stderr


def test_a_signature_that_is_not_base64_stops_the_release(tmp_path: Path) -> None:
    build(tmp_path, win_sig='not "base64"')
    result = publish(tmp_path)
    assert result.returncode != 0
    assert "is not an update signature" in result.stderr
