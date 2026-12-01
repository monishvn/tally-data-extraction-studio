@echo off
setlocal
cd /d "%~dp0"
title Tally Data Extraction Studio - Local Backup Assistant
where powershell.exe >nul 2>nul
if errorlevel 1 (
  echo Windows PowerShell was not found. This helper requires Windows PowerShell 5.1 or later.
  pause
  exit /b 1
)
echo Starting Tally Data Extraction Studio local backup assistant...
echo Keep this black window open while using the website.
echo.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -STA -File "%~dp0windows_connector\TallyLocalConnector.ps1"
echo.
echo The local connector has stopped.
pause
