@echo off
REM Kina Dashboard - Restart Server (Bypasses PowerShell execution policy)
REM This batch file wraps the PowerShell script to avoid execution policy issues

powershell.exe -ExecutionPolicy Bypass -File "%~dp0restart-server.ps1"
pause

