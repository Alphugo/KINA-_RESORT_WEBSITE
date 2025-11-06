@echo off
REM Create Admin Account - Easy way to set up admin login

echo ================================================
echo Kina Resort - Create Admin Account
echo ================================================
echo.

cd /d %~dp0

REM Check if .env exists
if not exist .env (
    echo [ERROR] .env file not found!
    echo Please configure your .env file first.
    pause
    exit /b 1
)

echo Creating admin account...
echo.
echo Default credentials:
echo   Email: admin@kinaresort.com
echo   Password: admin123
echo.
echo To use custom credentials, run:
echo   node create-admin.js your-email@example.com your-password "Your Name"
echo.
echo ================================================
echo.

node create-admin.js

echo.
echo ================================================
pause



