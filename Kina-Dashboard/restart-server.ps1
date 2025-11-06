# Kina Dashboard - Restart Server Script (PowerShell)
Write-Host "================================================" -ForegroundColor Cyan
Write-Host "Kina Dashboard - Restarting Server" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# Change to script directory first (where .env and package.json are located)
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $scriptDir

# Check for .env file
if (-not (Test-Path ".env")) {
    Write-Host "[WARNING] .env file not found in $scriptDir!" -ForegroundColor Yellow
    Write-Host "Please copy env.example.txt to .env and configure it." -ForegroundColor Yellow
    Write-Host ""
    pause
    exit 1
}

# Check if node_modules exists and has content
$nodeModulesExists = Test-Path "node_modules"
$nodeModulesEmpty = if ($nodeModulesExists) { (Get-ChildItem "node_modules" | Measure-Object).Count -eq 0 } else { $true }

if (-not $nodeModulesExists -or $nodeModulesEmpty) {
    Write-Host "[INFO] Installing/updating dependencies..." -ForegroundColor Yellow
    npm install
    Write-Host ""
}

# Get Admin Dashboard port from environment or use default 3000
$envPort = $env:ADMIN_PORT
if ([string]::IsNullOrEmpty($envPort)) {
    # Try to read from .env file
    if (Test-Path ".env") {
        $envContent = Get-Content ".env" -Raw
        if ($envContent -match "ADMIN_PORT=(\d+)") {
            $envPort = $matches[1]
        } elseif ($envContent -match "PORT=(\d+)") {
            $envPort = $matches[1]
        }
    }
}
$ADMIN_PORT = if ($envPort) { [int]$envPort } else { 3000 }

Write-Host "Stopping Admin Dashboard server on port $ADMIN_PORT (ADMIN ONLY)..." -ForegroundColor Yellow

# IMPORTANT: Only kill processes on ADMIN_PORT (3000) - do not touch port 3001
$connections = Get-NetTCPConnection -LocalPort $ADMIN_PORT -State Listen -ErrorAction SilentlyContinue

if ($connections) {
    $processIds = $connections | Select-Object -Unique -ExpandProperty OwningProcess
    $killed = $false
    
    foreach ($processId in $processIds) {
        try {
            $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
            if ($process -and $process.ProcessName -eq "node") {
                # Kill any node process on ADMIN_PORT - this script only handles port 3000
                Write-Host "Found process (PID: $processId) on port $ADMIN_PORT" -ForegroundColor Yellow
                Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
                Write-Host "Stopped process on port $ADMIN_PORT" -ForegroundColor Green
                $killed = $true
            }
        } catch {
            # Process might have already stopped
        }
    }
    
    if ($killed) {
        Start-Sleep -Seconds 2
    } else {
        Write-Host "No process found using port $ADMIN_PORT" -ForegroundColor Gray
    }
} else {
    Write-Host "No process found using port $ADMIN_PORT" -ForegroundColor Gray
}

Write-Host ""
Write-Host ".env file found!" -ForegroundColor Green
Write-Host "Starting Admin Dashboard server on port $ADMIN_PORT..." -ForegroundColor Cyan
Write-Host ""
Write-Host "Server will be available at:" -ForegroundColor Green
Write-Host "  - Local: http://localhost:$ADMIN_PORT" -ForegroundColor White
Write-Host "  - Network: http://$($env:COMPUTERNAME):$ADMIN_PORT" -ForegroundColor White
Write-Host ""
Write-Host "Press Ctrl+C to stop the server" -ForegroundColor Gray
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# Verify package.json exists (we're already in the script directory)
if (-not (Test-Path "package.json")) {
    Write-Host "[ERROR] package.json not found in $scriptDir" -ForegroundColor Red
    Write-Host "   Make sure you're running this script from the correct location." -ForegroundColor Yellow
    pause
    exit 1
}

# Check if dependencies are installed
if (-not (Test-Path "node_modules")) {
    Write-Host "[INFO] Installing dependencies (this may take a minute)..." -ForegroundColor Yellow
    npm install
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Failed to install dependencies" -ForegroundColor Red
        Write-Host "   Please run 'npm install' manually and try again." -ForegroundColor Yellow
        pause
        exit 1
    }
    Write-Host "[SUCCESS] Dependencies installed successfully" -ForegroundColor Green
    Write-Host ""
}

npm start


