@echo off
rem ===========================================================================
rem  Armagetron_HTML5 relay: update and restart.
rem
rem  Run it on the server, in the relay folder (where SETUP.bat ran before).
rem    1. Stops the relay under pm2, so nothing holds its files.
rem    2. New relay files: from the "update" folder next to this file if there
rem       is one (it is applied, then removed), else the latest from GitHub.
rem       relay-settings.bat (your settings) is never replaced.
rem       The relay is also installed as armarelay.mjs and the setup as
rem       RELAY-SETUP.bat, which are used, so a locked relay.mjs or SETUP.bat
rem       cannot stop an update.
rem    3. Runs the setup, which skips what is already done and restarts the
rem       relay and the tunnel under pm2 with the current settings.
rem ===========================================================================
setlocal EnableExtensions
pushd "%~dp0"

set "FILES=relay.mjs lobby.mjs frame.mjs limits.mjs policy.mjs resource.mjs package.json package-lock.json"
set "SCRIPTS=SETUP.bat start-relay.bat README.md"

echo === Stopping the relay
set "PM2="
if exist "%APPDATA%\npm\pm2.cmd" set "PM2=%APPDATA%\npm\pm2.cmd"
if not defined PM2 for /f "delims=" %%i in ('where pm2.cmd 2^>nul') do if not defined PM2 set "PM2=%%i"
if defined PM2 call "%PM2%" delete armarelay >nul 2>&1

set "SRC=update"
if exist "update\relay.mjs" goto :apply

echo === Downloading the latest relay from GitHub
set "SRC=update-dl"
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

:apply
echo === Installing the files from %SRC%
copy /y "%SRC%\relay.mjs" "armarelay.mjs" >nul || goto :copyfail
copy /y "%SRC%\SETUP.bat" "RELAY-SETUP.bat" >nul || goto :copyfail
for %%f in ("%SRC%\*") do call :put "%%f"
if not exist "relay-settings.bat" if exist "%SRC%\relay-settings.bat" copy /y "%SRC%\relay-settings.bat" "relay-settings.bat" >nul
rd /s /q "%SRC%"

echo === Restarting
call "%~dp0RELAY-SETUP.bat"
popd
exit /b %errorlevel%

rem Copies one file in, except this script and the settings. relay.mjs and
rem SETUP.bat may be refused (a locked old copy): their twins are already in.
:put
if /i "%~nx1"=="relay-settings.bat" exit /b 0
if /i "%~nx1"=="UPDATE-RELAY.bat" exit /b 0
copy /y "%~1" "%~nx1" >nul 2>&1 && exit /b 0
if /i "%~nx1"=="relay.mjs" (echo   relay.mjs is locked here: using armarelay.mjs& exit /b 0)
if /i "%~nx1"=="SETUP.bat" (echo   SETUP.bat is locked here: using RELAY-SETUP.bat& exit /b 0)
echo   Could not replace %~nx1
exit /b 0

:dlfail
echo Could not download %LAST% from GitHub. Check the connection and run this again.
if exist "update-dl" rd /s /q "update-dl"
goto :failed
:copyfail
echo Could not write armarelay.mjs or RELAY-SETUP.bat. Is this folder writable?
goto :failed
:failed
pause
popd
exit /b 1
