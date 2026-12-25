@echo off
rem ===========================================================================
rem  Armagetron_HTML5 relay: one-click setup (Cloudflare Tunnel + pm2).
rem
rem  Run this on the server machine, from the relay folder. It:
rem    1. finds Node.js (installs the LTS with winget if missing)
rem    2. installs the relay's one npm package (ws)
rem    3. finds pm2 (installs it with npm if missing)
rem    4. finds cloudflared by full path (PATH, Program Files, WinGet links,
rem       this folder); installs it with winget, or downloads it here
rem    5. signs in to Cloudflare once (a browser opens: pick your domain),
rem       creates the tunnel and points the hostname at it
rem    6. starts the relay and the tunnel under pm2 and saves them
rem    7. adds a Startup-folder entry so both come back after a reboot
rem  Safe to run again: finished steps are skipped, the pm2 processes restart.
rem ===========================================================================
setlocal EnableExtensions
pushd "%~dp0"

rem ---- settings ---------------------------------------------------------------
rem Put your own values in relay-settings.bat next to this file (it is read last and
rem overrides these). See README.md.
set "TUNNEL=armarelay"
set "HOSTNAME=relay.example.com"
set "PORT=8010"
rem Pages and apps whose players may connect (comma-separated): your site, local
rem testing, the Android app (https://localhost) and the desktop app (app://game).
set "BRIDGE_ORIGINS=https://game.example.com,http://localhost:*,http://127.0.0.1:*,https://localhost,app://game"
rem The only game server(s) the relay carries players to (host:port, comma-separated).
set "BRIDGE_ALLOW_SERVERS=game.example.com:4534"
rem Behind cloudflared every player arrives from 127.0.0.1; this header has the real address.
set "BRIDGE_CLIENT_IP_HEADER=CF-Connecting-IP"
set "BRIDGE_HOST=127.0.0.1"
rem A game server on this same machine: its public name goes to loopback here, so
rem the relay does not depend on the router's hairpin NAT. Empty: none.
set "BRIDGE_LOCAL_ALIASES="
if exist "%~dp0relay-settings.bat" call "%~dp0relay-settings.bat"
if "%HOSTNAME%"=="relay.example.com" goto :nosettings
rem -----------------------------------------------------------------------------

echo.
echo === 1/7 Node.js
call :findnode
if not defined NODE (
  echo Node.js not found: installing the LTS with winget...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  call :findnode
)
if not defined NODE goto :nonode
echo Using "%NODE%"
for %%i in ("%NODE%") do set "NODEDIR=%%~dpi"
set "PATH=%NODEDIR%;%APPDATA%\npm;%PATH%"

echo.
echo === 2/7 relay package
if exist "node_modules\ws\package.json" goto :havews
call "%NODEDIR%npm.cmd" ci --omit=dev --no-audit --no-fund
if errorlevel 1 goto :npmfail
:havews
echo ws installed.

echo.
echo === 3/7 pm2
call :findpm2
if not defined PM2 (
  echo pm2 not found: installing it with npm...
  call "%NODEDIR%npm.cmd" install -g pm2 --no-audit --no-fund
  call :findpm2
)
if not defined PM2 goto :nopm2
echo Using "%PM2%"

echo.
echo === 4/7 cloudflared
call :findcf
if not defined CF (
  echo cloudflared not found: trying winget...
  winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
  call :findcf
)
if not defined CF (
  echo Downloading cloudflared into this folder...
  if not exist "bin" mkdir "bin"
  curl.exe --proto =https --tlsv1.2 -fL -o "bin\cloudflared.exe" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
  call :findcf
)
if not defined CF goto :nocf
echo Using "%CF%"

echo.
echo === 5/7 Cloudflare tunnel %TUNNEL% for %HOSTNAME%
if exist "%USERPROFILE%\.cloudflared\cert.pem" goto :signedin
echo Signing in to Cloudflare: a browser window opens, choose your domain.
"%CF%" tunnel login
if errorlevel 1 goto :loginfail
:signedin
"%CF%" tunnel list | findstr /c:" %TUNNEL% " >nul
if not errorlevel 1 goto :havetunnel
"%CF%" tunnel create %TUNNEL%
if errorlevel 1 goto :tunnelfail
:havetunnel
rem (fails harmlessly if the DNS record already exists)
"%CF%" tunnel route dns %TUNNEL% %HOSTNAME%

echo.
echo === 6/7 starting the relay and the tunnel under pm2
call "%PM2%" delete armarelay >nul 2>&1
rem UPDATE-RELAY.bat installs the relay as armarelay.mjs too (in case relay.mjs is locked)
set "ENTRY=relay.mjs"
if exist "armarelay.mjs" set "ENTRY=armarelay.mjs"
call "%PM2%" start "%NODE%" --name armarelay --interpreter none --cwd "%CD%" -- "%CD%\%ENTRY%" --port %PORT%
if errorlevel 1 goto :startfail
call "%PM2%" delete armatunnel >nul 2>&1
call "%PM2%" start "%CF%" --name armatunnel --interpreter none -- tunnel run --url http://127.0.0.1:%PORT% %TUNNEL%
if errorlevel 1 goto :startfail
call "%PM2%" save

echo.
echo === 7/7 start after a reboot
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\armagetron-html5-relay.bat"
> "%STARTUP%" echo @echo off
>> "%STARTUP%" echo rem Armagetron_HTML5 relay and tunnel (written by SETUP.bat)
>> "%STARTUP%" echo set "PATH=%NODEDIR%;%APPDATA%\npm;%%PATH%%"
>> "%STARTUP%" echo call "%PM2%" resurrect
echo Wrote "%STARTUP%"

call "%PM2%" ls
echo.
echo Done. The relay is wss://%HOSTNAME%/
echo Check: open https://%HOSTNAME%/ in a browser. A plain "Not Found" means the tunnel
echo reaches the relay. Logs: pm2 logs armarelay  /  pm2 logs armatunnel
popd
if /i not "%~1"=="nopause" pause
exit /b 0

rem ---- helpers ------------------------------------------------------------------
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

:findcf
set "CF="
for /f "delims=" %%i in ('where cloudflared 2^>nul') do if not defined CF set "CF=%%i"
if not defined CF if exist "%ProgramFiles%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles%\cloudflared\cloudflared.exe"
if not defined CF if exist "%ProgramFiles(x86)%\cloudflared\cloudflared.exe" set "CF=%ProgramFiles(x86)%\cloudflared\cloudflared.exe"
if not defined CF if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\cloudflared.exe" set "CF=%LOCALAPPDATA%\Microsoft\WinGet\Links\cloudflared.exe"
if not defined CF if exist "%USERPROFILE%\cloudflared.exe" set "CF=%USERPROFILE%\cloudflared.exe"
if not defined CF if exist "%~dp0bin\cloudflared.exe" set "CF=%~dp0bin\cloudflared.exe"
exit /b 0

:nosettings
echo Set HOSTNAME, BRIDGE_ORIGINS and BRIDGE_ALLOW_SERVERS in relay-settings.bat first (see README.md).
pause
exit /b 1
:nonode
echo Could not find or install Node.js. Install the LTS from https://nodejs.org and run this again.
goto :failed
:npmfail
echo npm could not install the relay's package (ws). Is this folder writable?
goto :failed
:nopm2
echo Could not find or install pm2.
goto :failed
:nocf
echo Could not find, install or download cloudflared.
goto :failed
:loginfail
echo Cloudflare sign-in failed.
goto :failed
:tunnelfail
echo Could not create the tunnel %TUNNEL%.
goto :failed
:startfail
echo pm2 could not start a process. See: pm2 logs
goto :failed
:failed
popd
if /i not "%~1"=="nopause" pause
exit /b 1
