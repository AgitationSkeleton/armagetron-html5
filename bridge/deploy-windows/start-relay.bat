@echo off
rem Brings back the relay and tunnel that SETUP.bat saved in pm2 (SETUP.bat also
rem writes an equivalent file into the Startup folder, so this is for manual use).
set "PATH=%ProgramFiles%\nodejs;%APPDATA%\npm;%PATH%"
set "PM2=%APPDATA%\npm\pm2.cmd"
if not exist "%PM2%" set "PM2=pm2"
call "%PM2%" resurrect
call "%PM2%" ls
