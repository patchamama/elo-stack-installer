#!/bin/bash
# The installer as a Docker container (needs only Docker): installs it when missing, updates it when its version differs
# from this folder, and starts it on http://localhost:${ELO_INSTALLER_PORT:-3200}. For a local run use start.sh.
set -e
cd "$(dirname "$0")"
command -v docker >/dev/null || { echo "Install Docker first (Docker Desktop, or Docker Engine on Linux)"; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is not running: start it and run this again"; exit 1; }
export ELO_INSTALLER_VERSION=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' installer/package.json | head -1)
url="http://localhost:${ELO_INSTALLER_PORT:-3200}"
current=$(docker inspect -f '{{index .Config.Labels "elo.installer.version"}}' elo-installer-app 2>/dev/null || true)
if [ "$current" = "$ELO_INSTALLER_VERSION" ]; then
  echo "Installer $ELO_INSTALLER_VERSION is installed in Docker: starting it"
  docker compose -f installer/compose.yml up -d
else
  if [ -z "$current" ]; then echo "Installing the installer $ELO_INSTALLER_VERSION in Docker"; else echo "Updating the installer in Docker: $current -> $ELO_INSTALLER_VERSION"; fi
  docker compose -f installer/compose.yml up -d --build
fi
echo "ELO installer: $url"
if [ -z "${ELO_NO_BROWSER:-}" ]; then
  if command -v open >/dev/null; then open "$url"; elif command -v xdg-open >/dev/null; then xdg-open "$url" >/dev/null 2>&1 || true; fi
fi
