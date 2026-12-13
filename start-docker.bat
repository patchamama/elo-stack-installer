@echo off
:: The installer as a Docker container (needs only Docker Desktop): installs it when missing, updates it when its version
:: differs from this folder, and starts it. For a local run use start.bat.
setlocal
cd /d "%~dp0"
if "%ELO_INSTALLER_PORT%"=="" set ELO_INSTALLER_PORT=3200
docker info >nul 2>&1 || (echo Docker is not running: start Docker Desktop and run this again & pause & exit /b 1)
for /f "tokens=2 delims=:, " %%v in ('findstr /r /c:"\"version\":" installer\package.json') do set ELO_INSTALLER_VERSION=%%~v
set CURRENT=
for /f "delims=" %%v in ('docker inspect -f "{{index .Config.Labels \"elo.installer.version\"}}" elo-installer-app 2^>nul') do set CURRENT=%%v
if "%CURRENT%"=="%ELO_INSTALLER_VERSION%" (
  echo Installer %ELO_INSTALLER_VERSION% is installed in Docker: starting it
  docker compose -f installer/compose.yml up -d
) else (
  echo Installing or updating the installer to %ELO_INSTALLER_VERSION% in Docker
  docker compose -f installer/compose.yml up -d --build
)
if errorlevel 1 (pause & exit /b 1)
echo ELO installer: http://localhost:%ELO_INSTALLER_PORT%
start "" http://localhost:%ELO_INSTALLER_PORT%
endlocal
