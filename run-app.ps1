<#
  One-shot launcher: starts the backend, boots the Android emulator (if not
  already running), forwards the ports it needs, starts Metro, builds +
  installs the app, and opens it.

  Usage (from the repo root, in PowerShell):
    .\run-app.ps1
#>
$ErrorActionPreference = "Stop"
$root       = $PSScriptRoot
$backendDir = Join-Path $root "apps\backend"
$mobileDir  = Join-Path $root "apps\mobile"

function Wait-Http200($url, $timeoutSec = 90) {
  $deadline = (Get-Date).AddSeconds($timeoutSec)
  while ((Get-Date) -lt $deadline) {
    try {
      $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
      if ($r.StatusCode -eq 200) { return $true }
    } catch {}
    Start-Sleep -Seconds 2
  }
  return $false
}

# --- Sanity check: backend needs its own .env with a DB connection ---
if (-not (Test-Path (Join-Path $backendDir ".env"))) {
  Write-Host "Missing apps\backend\.env - copy apps\backend\.env.example to apps\backend\.env" -ForegroundColor Red
  Write-Host "and fill in at least DATABASE_URL, JWT_SECRET, PORT before running this." -ForegroundColor Red
  exit 1
}

# --- Sanity check: some native Android modules (gesture-handler, screens, svg,
#     safe-area-context) generate build paths long enough to exceed Windows'
#     260-character path limit once combined with a deep repo path (a folder
#     nested under OneDrive\Desktop\... is a common way to hit this). Ninja
#     fails with a cryptic "Filename longer than 260 characters" late into the
#     build when that happens - warn up front instead. ---
if ($root.Length -gt 40) {
  Write-Host "WARNING: this repo is checked out at a long path ($($root.Length) chars):" -ForegroundColor Yellow
  Write-Host "  $root" -ForegroundColor Yellow
  Write-Host "  The Android native build can fail with 'Filename longer than 260 characters'" -ForegroundColor Yellow
  Write-Host "  on paths this deep. If the Gradle step below fails that way, move the repo" -ForegroundColor Yellow
  Write-Host "  to a short path (e.g. C:\HRMS) and run this script from there instead." -ForegroundColor Yellow
}

# --- 0. Dependencies (npm workspaces: always install from the repo root, so a
#        package.json change anywhere is picked up - a merely-present
#        node_modules folder can still be missing packages added since the
#        last install) ---
Write-Host "==> Dependencies" -ForegroundColor Cyan
Set-Location $root
npm install
if ($LASTEXITCODE -ne 0) { Write-Host "    npm install failed - see the output above." -ForegroundColor Red; exit 1 }

# --- 1. Backend ---
Write-Host "==> Backend" -ForegroundColor Cyan
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "*\HRMS\*" } | Stop-Process -Force -ErrorAction SilentlyContinue
Set-Location $backendDir
npm run build
$env:NODE_ENV = "development"
Start-Process -FilePath "node" -ArgumentList "dist/main.js" -WindowStyle Hidden `
  -RedirectStandardOutput "$backendDir\backend.log" -RedirectStandardError "$backendDir\backend.err.log"

if (Wait-Http200 "http://localhost:3000/api/v1/health" 60) {
  Write-Host "    up: http://localhost:3000/api/v1/health" -ForegroundColor Green
} else {
  Write-Host "    backend did not respond in time - check apps\backend\backend.err.log" -ForegroundColor Yellow
}

# --- 2. Emulator ---
Write-Host "==> Emulator" -ForegroundColor Cyan
$already = (& adb devices) -match "device$"
if (-not $already) {
  # `emulator -list-avds` interleaves INFO/WARNING banner lines with the
  # actual AVD names on stdout, so filter those out before picking one.
  $avd = (& emulator -list-avds 2>$null) |
    Where-Object { $_ -and ($_ -notmatch '^(INFO|WARNING|ERROR)\s*\|') } |
    Select-Object -First 1
  if (-not $avd) {
    Write-Host "    No AVD found. Create one via Android Studio > Device Manager, then re-run." -ForegroundColor Red
    exit 1
  }
  Write-Host "    booting '$avd'..."
  Start-Process -FilePath "emulator" -ArgumentList "-avd `"$avd`" -gpu swiftshader_indirect -no-boot-anim" -WindowStyle Minimized
  & adb wait-for-device
  do { Start-Sleep -Seconds 3; $booted = (& adb shell getprop sys.boot_completed 2>$null) } while ($booted -notmatch "1")
}
Write-Host "    device ready" -ForegroundColor Green

# --- 3. Port forwarding (Metro + backend, both reachable from the emulator) ---
& adb reverse tcp:8081 tcp:8081 | Out-Null
& adb reverse tcp:3000 tcp:3000 | Out-Null

# --- 4. Build, install, launch, and start Metro (Expo) ---
#     `expo run:android` does all of it: generates the native android/ project
#     from app.json (it is NOT checked in - see apps/mobile/.gitignore), builds
#     with Gradle, installs, launches, and starts the dev server. The old
#     `react-native start` + `gradlew app:installDebug` pair is gone with the
#     bare workflow.
Write-Host "==> Build + install (first run takes several minutes)" -ForegroundColor Cyan

# Kill a stale dev server so the new one gets port 8081 instead of silently
# picking 8082, which the installed app is not looking at.
Get-CimInstance Win32_Process -Filter "name='node.exe'" |
  Where-Object { $_.CommandLine -match 'expo (start|run)|cli.js start' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Set-Location $mobileDir
& npx expo run:android
if ($LASTEXITCODE -ne 0) {
  Write-Host "    Build failed - see the output above." -ForegroundColor Red
  Write-Host "    If it complains about the android/ folder, run:  npx expo prebuild --clean" -ForegroundColor Yellow
  exit 1
}

Write-Host ""
Write-Host "Ready. Logins (password Admin@123): admin@hrms.com / hr@hrms.com / manager@hrms.com / employee@hrms.com" -ForegroundColor Green
Set-Location $root
