# shellcheck shell=bash
# macOS stand-ins for the Linux commands the installer scripts use (Docker Desktop runs the engine in its own Linux VM).
# Sourced before every local script on macOS (exec.js, elo.sh); does nothing elsewhere. Exported so child bash shells get them.
[ "$(uname -s)" = Darwin ] || return 0

sed() { if [ "${1:-}" = -i ]; then shift; command sed -i '' "$@"; else command sed "$@"; fi; }
timeout() { perl -e 'alarm shift; exec @ARGV or exit 127' "$@"; }
nproc() { command sysctl -n hw.ncpu; }
setsid() { "$@"; }
# Docker Desktop's VM already has the Elasticsearch value of vm.max_map_count; it cannot be set from the Mac side.
sysctl() { case "${1:-} ${2:-}" in "-w vm.max_map_count="*) return 0 ;; *) command sysctl "$@" ;; esac; }
# Listening TCP ports of the Mac in the column layout of "ss -ltnH" (local address in column 4).
ss() { lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR>1 { print "LISTEN 0 0 " $9 " " $1 }'; }
# Memory of the Docker VM in the layout of "free": total used free shared buff/cache available.
free() {
  local div=1024; case "${1:-}" in -m) div=1048576 ;; -b) div=1 ;; esac
  local total; total=$(docker info --format '{{.MemTotal}}' 2>/dev/null); [ -n "$total" ] || return 1
  docker stats --no-stream --format '{{.MemUsage}}' 2>/dev/null | awk -v total="$total" -v div="$div" '
    { v = $1; m = 1; if (v ~ /GiB$/) m = 1073741824; else if (v ~ /MiB$/) m = 1048576; else if (v ~ /KiB$/) m = 1024; used += (v + 0) * m }
    END { printf "Mem: %.0f %.0f %.0f 0 0 %.0f\n", total/div, used/div, (total-used)/div, (total-used)/div }'
}
# Only what the installer asks of systemd, mapped to the Docker Desktop application.
systemctl() {
  case "${1:-}" in
    is-active) if docker info >/dev/null 2>&1; then echo active; else echo inactive; return 3; fi ;;
    start) open -a Docker || return 1; local i; for i in $(seq 1 90); do docker info >/dev/null 2>&1 && return 0; sleep 2; done; return 1 ;;
    stop) osascript -e 'quit app "Docker"' ;;
    *) return 1 ;;
  esac
}
export -f sed timeout nproc setsid sysctl ss free systemctl
