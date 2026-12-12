#!/bin/bash
# macOS requirements, run by start-installer.sh: Node.js 18+, Docker Desktop with Compose; on Apple Silicon the Rosetta
# emulation for the linux/amd64 ELO images; Docker memory raised to 24 GB when the Mac has at least 32 GB.
# ELO_YES=1 restarts Docker without asking. ELO_DRY_RUN=1 only edits the settings file (ELO_DOCKER_SETTINGS, ELO_HOST_GB).
set -eu
[ "$(uname -s)" = Darwin ] || exit 0
command -v node >/dev/null || { echo "Install Node.js 18+ first (https://nodejs.org or: brew install node)"; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || { echo "Node.js 18+ is required (found $(node -v))"; exit 1; }
if [ -z "${ELO_DRY_RUN:-}" ]; then
  command -v docker >/dev/null || { echo "Install Docker Desktop first: https://www.docker.com/products/docker-desktop"; exit 1; }
  docker compose version >/dev/null 2>&1 || { echo "Docker Compose is missing: update Docker Desktop"; exit 1; }
fi

DIR="$HOME/Library/Group Containers/group.com.docker"
FILE=${ELO_DOCKER_SETTINGS:-}
if [ -z "$FILE" ]; then
  if [ -f "$DIR/settings-store.json" ]; then FILE="$DIR/settings-store.json"; else FILE="$DIR/settings.json"; fi
fi
[ -f "$FILE" ] || { echo "Docker Desktop settings not found: start Docker Desktop once, then run this again"; exit 0; }
HOST_GB=${ELO_HOST_GB:-$(( $(sysctl -n hw.memsize) / 1073741824 ))}
ARCH=$(node -p process.arch)

# Prints the changes needed; with "write" as third argument also saves them.
plan() {
  node -e '
    const fs = require("fs"), [file, hostGB, arch, write] = process.argv.slice(1);
    const s = JSON.parse(fs.readFileSync(file, "utf8")), store = /settings-store\.json$/.test(file);
    const key = name => Object.keys(s).find(k => k.toLowerCase() === name.toLowerCase()) || (store ? name[0].toUpperCase() + name.slice(1) : name);
    const out = [];
    const mem = key("memoryMiB");
    if (+hostGB >= 32 && !(s[mem] >= 24576)) { out.push(`Docker memory: ${s[mem] ? Math.round(s[mem] / 1024) + " GB" : "default"} -> 24 GB`); s[mem] = 24576; }
    if (arch === "arm64") for (const [name, label] of [["useVirtualizationFramework", "Apple Virtualization framework"], ["useVirtualizationFrameworkRosetta", "Rosetta emulation for amd64 images"]]) {
      if (s[key(name)] !== true) { out.push(`${label}: on`); s[key(name)] = true; }
    }
    if (write && out.length) { fs.copyFileSync(file, file + ".bak-elo-installer"); fs.writeFileSync(file, JSON.stringify(s, null, 2) + "\n"); }
    console.log(out.join("\n"));
  ' "$FILE" "$HOST_GB" "$ARCH" "${1:-}"
}

CHANGES=$(plan) || { echo "Could not read $FILE: Docker settings left unchanged."; exit 0; }
[ "$HOST_GB" -ge 32 ] || echo "Note: this Mac has $HOST_GB GB; the full ELO stack needs about 16 GB for Docker (memory left unchanged)."
[ -n "$CHANGES" ] || exit 0
echo "Docker Desktop settings to change:"; echo "$CHANGES" | /usr/bin/sed 's/^/  - /'

if [ -n "${ELO_DRY_RUN:-}" ]; then plan write >/dev/null; exit 0; fi

RUNNING=$(docker ps -q 2>/dev/null || true)
if [ -z "${ELO_YES:-}" ]; then
  [ -t 0 ] || { echo "Not applied: run ./start.sh in a terminal (or set ELO_YES=1)."; exit 0; }
  printf 'Apply them now? Docker Desktop restarts%s. [y/N] ' "${RUNNING:+ and running containers stop for a moment}"
  read -r answer; case "$answer" in y|Y|yes|s|S) ;; *) echo "Not applied."; exit 0 ;; esac
fi

# The settings file is rewritten by a running Docker Desktop: quit it first.
osascript -e 'quit app "Docker"' >/dev/null 2>&1 || true
for _ in $(seq 1 60); do pgrep -qf com.docker.backend || break; sleep 2; done
! pgrep -qf com.docker.backend || { echo "Docker Desktop did not quit: settings left unchanged."; exit 0; }
plan write >/dev/null
open -a Docker
for _ in $(seq 1 90); do docker info >/dev/null 2>&1 && break; sleep 2; done
docker info >/dev/null 2>&1 || { echo "Docker Desktop did not start again: open it manually"; exit 1; }
[ -z "$RUNNING" ] || docker start $RUNNING >/dev/null || echo "Some containers did not start again: check 'docker ps -a'"
echo "Docker Desktop restarted with the new settings."
