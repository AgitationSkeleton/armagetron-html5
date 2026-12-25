@echo off
rem ===========================================================================
rem  Armagetron_HTML5 relay: update and restart.
rem
rem  Run it on the server, in the relay folder (where SETUP.bat ran before).
rem    1. Finds the new relay files: the "update" folder next to this file if
rem       there is one, else one exact commit of the public repository on
rem       GitHub (https only). For GitHub, set RELAY_COMMIT in
rem       relay-settings.bat to the 40-character commit id, or give the id on
rem       the command line: UPDATE-RELAY.bat 0123abcd...  A branch name is not
rem       accepted: whatever is on the branch at the time would be installed.
rem    2. Checks them before touching anything: every file present, the
rem       SHA256SUMS that package.mjs writes into an "update" folder, and that
rem       every .mjs file parses. If a check fails, the running relay is left
rem       running as it is.
rem    3. Saves the current files in "previous", stops the relay under pm2 and
rem       installs the new files. The relay is installed as armarelay.mjs and
rem       the setup as RELAY-SETUP.bat, which are used, so a locked relay.mjs
rem       or SETUP.bat cannot stop an update. relay-settings.bat (your
rem       settings) and this script are never replaced. If a file cannot be
rem       written, the previous files go back and the old relay is restarted.
rem    4. Runs the setup, which skips what is already done and restarts the
rem       relay and the tunnel under pm2 with the current settings.
rem ===========================================================================
setlocal EnableExtensions
pushd "%~dp0"

set "FILES=relay.mjs lobby.mjs frame.mjs limits.mjs policy.mjs resource.mjs package.json package-lock.json"
set "SCRIPTS=SETUP.bat start-relay.bat README.md"
set "RAW=https://raw.githubusercontent.com/AgitationSkeleton/armagetron-html5"

set "RELAY_COMMIT="
if exist "relay-settings.bat" call "relay-settings.bat"
if not "%~1"=="" set "RELAY_COMMIT=%~1"

call :findnode
if not defined NODE (
  echo Node.js not found. Run RELAY-SETUP.bat once first.
  goto :failed
)
for %%i in ("%NODE%") do set "NODEDIR=%%~dpi"
set "PATH=%NODEDIR%;%APPDATA%\npm;%PATH%"

set "SRC=update"
set "CHECK=1"
if exist "update\relay.mjs" goto :verify

if not defined RELAY_COMMIT goto :nocommit
call :iscommit "%RELAY_COMMIT%" || goto :badcommit
echo === Downloading the relay at commit %RELAY_COMMIT% from GitHub
set "SRC=update-dl"
set "CHECK=0"
if exist "update-dl" rd /s /q "update-dl"
mkdir "update-dl" || goto :failed
for %%f in (%FILES%) do (
  set "LAST=%%f"
  curl.exe --proto =https --tlsv1.2 -fsSL --max-time 60 -o "update-dl\%%f" "%RAW%/%RELAY_COMMIT%/bridge/%%f" || goto :dlfail
)
for %%f in (%SCRIPTS%) do (
  set "LAST=%%f"
  curl.exe --proto =https --tlsv1.2 -fsSL --max-time 60 -o "update-dl\%%f" "%RAW%/%RELAY_COMMIT%/bridge/deploy-windows/%%f" || goto :dlfail
)

:verify
echo === Checking the new files in %SRC%
for %%f in (%FILES% %SCRIPTS%) do if not exist "%SRC%\%%f" (
  echo   missing: %%f
  goto :badsrc
)
if "%CHECK%"=="1" if exist "%SRC%\SHA256SUMS" (
  call :checksums "%SRC%" || goto :badsrc
)
if "%CHECK%"=="1" if not exist "%SRC%\SHA256SUMS" echo   No SHA256SUMS in %SRC%: only checking that the files parse.
for %%f in (%FILES%) do if /i "%%~xf"==".mjs" (
  "%NODE%" --check "%SRC%\%%f" || goto :badsrc
)
set "NEWLOCK="
fc /b "package-lock.json" "%SRC%\package-lock.json" >nul 2>&1 || set "NEWLOCK=1"

echo === Saving the current files in "previous"
if not exist "previous" mkdir "previous"
del /q "previous\*" >nul 2>&1
for %%f in (armarelay.mjs RELAY-SETUP.bat %FILES% start-relay.bat README.md) do if exist "%%f" copy /y "%%f" "previous\%%f" >nul

echo === Stopping the relay
call :findpm2
if defined PM2 call "%PM2%" delete armarelay >nul 2>&1

echo === Installing the files from %SRC%
set "FAILED="
copy /y "%SRC%\relay.mjs" "armarelay.mjs" >nul || set "FAILED=armarelay.mjs"
copy /y "%SRC%\SETUP.bat" "RELAY-SETUP.bat" >nul || set "FAILED=RELAY-SETUP.bat"
for %%f in (lobby.mjs frame.mjs limits.mjs policy.mjs resource.mjs package.json package-lock.json) do (
  copy /y "%SRC%\%%f" "%%f" >nul || set "FAILED=%%f"
)
if defined FAILED goto :restore
rem relay.mjs and SETUP.bat may be refused (a locked old copy): their twins are in.
for %%f in (relay.mjs SETUP.bat start-relay.bat README.md) do copy /y "%SRC%\%%f" "%%f" >nul 2>&1
if defined NEWLOCK (
  echo === The package list changed: npm ci
  call "%NODEDIR%npm.cmd" ci --omit=dev --no-audit --no-fund || set "FAILED=the npm packages"
)
if defined FAILED goto :restore
rd /s /q "%SRC%" 2>nul
if exist "%SRC%" echo   Could not remove the %SRC% folder; remove it by hand before the next update.

echo === Restarting
call "%~dp0RELAY-SETUP.bat"
set "RC=%errorlevel%"
if not "%RC%"=="0" echo The setup reported a problem. The old files are in "previous": copy them back and run RELAY-SETUP.bat to go back.
popd
exit /b %RC%

rem ---- helpers ------------------------------------------------------------------
:restore
echo Could not install %FAILED%. Putting the previous files back and restarting the old relay.
for %%f in ("previous\*") do copy /y "%%f" "%%~nxf" >nul 2>&1
if defined NEWLOCK call "%NODEDIR%npm.cmd" ci --omit=dev --no-audit --no-fund
call "%~dp0RELAY-SETUP.bat" nopause
goto :failed

rem A 40-character hexadecimal commit id, nothing else.
:iscommit
set "C=%~1"
if "%C:~39,1%"=="" exit /b 1
if not "%C:~40,1%"=="" exit /b 1
for /f "delims=0123456789abcdefABCDEF" %%x in ("%C%") do exit /b 1
exit /b 0

rem Every relay file and script must be listed in SHA256SUMS with its hash.
rem Hashed by Node in one run (no certutil: antivirus such as Bitdefender
rem blocks repeated certutil calls from a batch file, which failed the check).
:checksums
"%NODE%" -e "const c=require('crypto'),f=require('fs'),p=require('path');const[d,...n]=process.argv.slice(1);const m={};for(const l of f.readFileSync(p.join(d,'SHA256SUMS'),'utf8').split(/\r?\n/)){const[h,x]=l.trim().split(/\s+/);if(x)m[x.replace(/^\*/,'').toLowerCase()]=h.toLowerCase()}let bad=0;for(const x of n){const e=m[x.toLowerCase()];if(!e){console.log('  '+x+' is not listed in SHA256SUMS');bad=1;continue}let h='';try{h=c.createHash('sha256').update(f.readFileSync(p.join(d,x))).digest('hex')}catch(_){}if(h!==e){console.log('  '+x+' does not match SHA256SUMS');bad=1}}process.exit(bad)" "%~1" %FILES% %SCRIPTS%
if errorlevel 1 exit /b 1
exit /b 0

:findnode
set "NODE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
exit /b 0

:findpm2
set "PM2="
if exist "%APPDATA%\npm\pm2.cmd" set "PM2=%APPDATA%\npm\pm2.cmd"
if not defined PM2 for /f "delims=" %%i in ('where pm2.cmd 2^>nul') do if not defined PM2 set "PM2=%%i"
exit /b 0

:nocommit
echo No "update" folder here, and no commit to download from GitHub.
echo Either put the new files in an "update" folder next to this script
echo (node bridge/deploy-windows/package.mjs ^<folder^>\update), or set
echo RELAY_COMMIT in relay-settings.bat to a 40-character commit id.
echo The relay was not stopped.
goto :failed
:badcommit
echo RELAY_COMMIT must be a full 40-character commit id, not a branch or tag.
echo The relay was not stopped.
goto :failed
:dlfail
echo Could not download %LAST% from GitHub. Check the connection and the commit id.
echo The relay was not stopped.
if exist "update-dl" rd /s /q "update-dl"
goto :failed
:badsrc
echo The files in %SRC% did not pass the checks above, so nothing was installed.
echo The relay was not stopped.
if /i "%SRC%"=="update-dl" rd /s /q "update-dl"
goto :failed
:failed
pause
popd
exit /b 1
