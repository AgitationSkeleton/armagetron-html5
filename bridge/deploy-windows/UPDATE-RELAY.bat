@echo off
rem ===========================================================================
rem  Armagetron_HTML5 relay: update and restart.
rem
rem  Run it on the server, in the relay folder (where SETUP.bat ran before).
rem    1. New relay files: from the "update" folder next to this file if there
rem       is one (it is applied, then removed), else the latest from GitHub.
rem       relay-settings.bat (your settings) is never replaced.
rem    2. Runs SETUP.bat, which skips what is already done and restarts the
rem       relay and the tunnel under pm2 with the current settings.
rem ===========================================================================
setlocal EnableExtensions
pushd "%~dp0"

set "FILES=relay.mjs lobby.mjs frame.mjs limits.mjs policy.mjs resource.mjs package.json package-lock.json"
set "SCRIPTS=SETUP.bat start-relay.bat README.md"

if exist "update\relay.mjs" goto :fromfolder

echo === Downloading the latest relay from GitHub
set "RAW=https://raw.githubusercontent.com/AgitationSkeleton/armagetron-html5/main/bridge"
if exist "update-dl" rd /s /q "update-dl"
mkdir "update-dl"
for %%f in (%FILES%) do (
  set "LAST=%%f"
  curl.exe -fsSL -o "update-dl\%%f" "%RAW%/%%f" || goto :dlfail
)
for %%f in (%SCRIPTS%) do (
  set "LAST=%%f"
  curl.exe -fsSL -o "update-dl\%%f" "%RAW%/deploy-windows/%%f" || goto :dlfail
)
for %%f in (%FILES% %SCRIPTS%) do copy /y "update-dl\%%f" "%%f" >nul || goto :copyfail
rd /s /q "update-dl"
goto :setup

:fromfolder
echo === Applying the files in the update folder
for %%f in ("update\*") do (
  rem (not this script while it runs, and never the settings)
  if /i not "%%~nxf"=="relay-settings.bat" if /i not "%%~nxf"=="UPDATE-RELAY.bat" copy /y "%%f" "%%~nxf" >nul || goto :copyfail
)
if not exist "relay-settings.bat" if exist "update\relay-settings.bat" copy /y "update\relay-settings.bat" "relay-settings.bat" >nul
rd /s /q "update"

:setup
echo === Restarting
call "%~dp0SETUP.bat"
popd
exit /b %errorlevel%

:dlfail
echo Could not download %LAST% from GitHub. Check the connection and run this again.
if exist "update-dl" rd /s /q "update-dl"
goto :failed
:copyfail
echo Could not replace a relay file. Is this folder writable, and is this window running as the folder's owner?
goto :failed
:failed
pause
popd
exit /b 1
