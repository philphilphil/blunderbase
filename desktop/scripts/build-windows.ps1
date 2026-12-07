# Build the web UI, frozen backend, and native Windows installer.
#
# The manual is not built here: the `desktop-windows` workflow builds it first (mkdocs), and
# the `--add-data` below freezes `manual-site\` into the bundle so `/manual/` works offline
# in the desktop app.
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $true

$desktopDir = Split-Path -Parent $PSScriptRoot
$repoDir = Split-Path -Parent $desktopDir
$tauriDir = Join-Path $desktopDir "src-tauri"
$pyinstallerDir = Join-Path $desktopDir ".pyinstaller"

Push-Location (Join-Path $repoDir "web")
try {
    pnpm build
}
finally {
    Pop-Location
}

if (Test-Path $pyinstallerDir) {
    Remove-Item -Recurse -Force $pyinstallerDir
}
$buildDirectories = @(
    (Join-Path $pyinstallerDir "dist")
    (Join-Path $pyinstallerDir "work")
    (Join-Path $pyinstallerDir "spec")
)
New-Item -ItemType Directory -Force -Path $buildDirectories | Out-Null

$env:UV_CACHE_DIR = Join-Path $repoDir ".uv-desktop-cache"
$migrationData = "$(Join-Path $repoDir 'backend/migrations');backend/migrations"
$openingData = "$(Join-Path $repoDir 'backend/data');backend/data"
$webData = "$(Join-Path $repoDir 'web/dist');web/dist"
$manualData = "$(Join-Path $repoDir 'manual-site');manual-site"

Push-Location $repoDir
try {
    uv run --frozen --group desktop-build pyinstaller `
        --noconfirm `
        --clean `
        --onedir `
        --noconsole `
        --name blunderbase-desktop `
        --paths $repoDir `
        --collect-submodules backend `
        --add-data $migrationData `
        --add-data $openingData `
        --add-data $webData `
        --add-data $manualData `
        --distpath (Join-Path $pyinstallerDir "dist") `
        --workpath (Join-Path $pyinstallerDir "work") `
        --specpath (Join-Path $pyinstallerDir "spec") `
        (Join-Path $desktopDir "backend_entry.py")

    uv run python (Join-Path $PSScriptRoot "smoke-backend.py") `
        (Join-Path $pyinstallerDir "dist/blunderbase-desktop/blunderbase-desktop.exe")
}
finally {
    Pop-Location
}

# Updates. `createUpdaterArtifacts` in tauri.conf.json makes tauri sign the -setup.exe with
# the updater key and write the signature beside it as -setup.exe.sig; the installer itself
# is what an installed app downloads. The key comes from TAURI_SIGNING_PRIVATE_KEY (the
# workflow fills it from the repository secret of that name; desktop/README.md, "Updates").
# Without it tauri would refuse to build at all, so a build without the key switches the
# signature off instead and says so. The override is a file rather than inline JSON because
# pnpm is a .cmd here, and PowerShell passes quotes to a .cmd the old, mangling way. `--ci`
# takes the key's password as empty, which is what it has.
$buildArgs = @("--bundles", "nsis", "--ci")
if (-not $env:TAURI_SIGNING_PRIVATE_KEY) {
    [Console]::Error.WriteLine(
        "TAURI_SIGNING_PRIVATE_KEY is not set; the installer has no update signature and cannot be offered as an update")
    $buildArgs += @("--config", (Join-Path $tauriDir "no-updater.conf.json"))
}

Push-Location $desktopDir
try {
    pnpm exec tauri icon (Join-Path $repoDir "docs/design/brand/logo.png") `
        --output (Join-Path $tauriDir "icons")
    pnpm exec tauri build @buildArgs
}
finally {
    Pop-Location
}

Write-Host "Windows installer: $tauriDir\target\release\bundle\nsis"
