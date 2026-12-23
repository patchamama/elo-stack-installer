#!/bin/bash
# ELO test stack on Docker (official ECK images). Run as root in Linux / the WSL distro, from this directory.
#   elo.sh env [--force]   create .env (values from the environment; passwords default to "elo") + license
#   elo.sh pull            get the images: local Docker → local cache backup/*.tar → registry (login needed only then)
#   elo.sh cache           save the stack's images to the local cache backup/ (for offline installs)
#   elo.sh sources         which stack images the cache sources (CACHE_SOURCES) contain
#   elo.sh up              start the stack (sets vm.max_map_count for Elasticsearch)
#   elo.sh status          container states and ELO URLs
#   elo.sh stats           memory/CPU per container (JSON lines)
#   elo.sh backup <folder>                  cold copy of all data volumes (repository, database, index) + configuration
#   elo.sh restore <folder>                 OVERWRITE this instance with a backup (keeps its name and ports)
#   elo.sh rerun <ix-setup|ix-import>     run a one-shot container again
#   elo.sh stop|start|restart <service...>   manage single services (server, search, as, flows, tr2, ...)
#   elo.sh enable|disable <as|flows|pgadmin|docxtractor|explorer|cloudbeaver> optional services (persisted in COMPOSE_PROFILES)
#   elo.sh license [file]  apply a new license (re-runs ix-setup, restarts the server)
#   elo.sh logs <service> [lines]
#   elo.sh down [--volumes] stop the stack (--volumes also deletes the repository data)
#   elo.sh delete [--images] remove the instance: containers, data volumes, its configuration (and its images unless used elsewhere)
#   elo.sh diagnose        memory, kernel OOM events and per-container state (why something did not start); ends with __RESULT__
#
# Several versions side by side: ELO_INSTANCE=<name> (elo, elo23, elo25b …: letters/digits, starts with "elo"). The default
# instance "elo" keeps its settings in .env; others in instances/<name>/.env. The instance is the compose project, the
# container prefix and the network; host ports come from PORT_SERVER PORT_AS PORT_FLOWS PORT_SEARCH PORT_SEARCH_T PORT_PGADMIN.
#
# Install-time settings (environment, written to .env): ELO_TAG ELO_SEARCH_TAG REPO REPO_LANGUAGE ELO_DISPLAY_NAME
# ELO_LICENSE_TYPE AUTH_ADMIN_USERNAME AUTH_ADMIN_PASSWORD AUTH_SERVICE_USERNAME AUTH_SERVICE_PASSWORD
# DATABASE_USERNAME DATABASE_PASSWORD KEYSTORE_PASSWORD AUTH_TOMCAT_PASSWORD AUTH_KARAF_PASSWORD IX_URL_PUBLIC
# COMPOSE_PROFILES LICENSE_FILE
set -eu
cd "${ELO_DIR:-$(dirname "$0")}"   # ELO_DIR: when run from a copy (e.g. CRLF-stripped in /tmp)
INST=${ELO_INSTANCE:-elo}
case "$INST" in elo|elo[a-z0-9]*) ;; *) echo "ERROR: instance name must start with 'elo' (letters/digits)"; exit 2 ;; esac
if [ "$INST" = elo ]; then ENVF=.env; else ENVF=instances/$INST/.env; mkdir -p "instances/$INST"; fi
export ELO_INSTANCE=$INST COMPOSE_PROJECT_NAME=$INST COMPOSE_ENV_FILES=$ENVF
# macOS (Docker Desktop): stand-ins for the Linux commands; the ELO images exist only as linux/amd64.
if [ "$(uname -s)" = Darwin ]; then . "$PWD/installer/macos.sh"; export DOCKER_DEFAULT_PLATFORM=linux/amd64; fi
# Local image cache folder (ELO_CACHE_DIR, absolute path; default backup/ next to elo.sh).
CACHE=${ELO_CACHE_DIR:-backup}
# Default password of every account of a new (test) stack; override with the variables listed above.
DEF_PASSWORD=elo

# License: LICENSE_FILE, elo-license.lic, or the ELO private key (*.pk; ELO then fetches the license from
# license.services.elo.cloud / license.elo.com, which must be reachable).
# A license text names its product (product=23e): ELO 25 rejects an ELO 23 license ("Invalid license") and the other way round.
lic_fits() {   # <file> <tag>
  [ -f "$1" ] || return 1
  local product major
  product=$(sed -n 's/^product=\([0-9]*\).*/\1/p' "$1" | head -1); major=$(echo "$2" | sed -n 's/^v\([0-9]*\).*/\1/p')
  [ -z "$product" ] || [ -z "$major" ] || [ $((product >= 25)) = $((major >= 25)) ]
}
license_file() {
  if [ -n "${LICENSE_FILE:-}" ]; then echo "$LICENSE_FILE"; return; fi
  local tag=${ELO_TAG:-$(grep -s '^ELO_TAG=' "$ENVF" | cut -d= -f2)} l
  # ELO 23 (and older) use their license text (ELO_23*.txt); ELO 25 its license file or the private key (*.pk)
  case "$tag" in v23*|v21*|v20*) l=$(ls -t ELO_23*.txt 2>/dev/null | head -1); [ -z "$l" ] && lic_fits elo-license.lic "$tag" && l=elo-license.lic; echo "$l"; return 0 ;; esac
  lic_fits elo-license.lic "$tag" && { echo elo-license.lic; return 0; }
  ls -t ELO_25*.pk uploaded-license.pk 2>/dev/null | head -1
}

# Apple Silicon: "native" mode runs local arm64 copies of the Java images (installer/convert-arm64.sh) through a compose
# override next to the env file; without that file the original amd64 images run under Rosetta. iSearch is always native.
ARM_SERVICES="server ix-setup ix-import as flows flows-worker"
if [ "$INST" = elo ]; then ARM_OVERRIDE=arm64.override.yml; else ARM_OVERRIDE=instances/$INST/arm64.override.yml; fi
if [ -f "$ARM_OVERRIDE" ]; then export COMPOSE_FILE="docker-compose.yml:$ARM_OVERRIDE"; fi

env_value() { grep -s "^$1=" "$ENVF" | cut -d= -f2-; }
# Converted images kept as tar files: ELO_ARM64_DIR, else "<cache folder>_arm64" when it exists, else <cache folder>/arm64.
ARM_DIR=${ELO_ARM64_DIR:-}
if [ -z "$ARM_DIR" ]; then if [ -d "${CACHE%/}_arm64" ]; then ARM_DIR=${CACHE%/}_arm64; else ARM_DIR=${CACHE%/}/arm64; fi; fi
arm_load() { # <image> <tar name>: true when the image is in Docker, loading it from ARM_DIR if needed
  docker image inspect "$1" >/dev/null 2>&1 && return 0
  [ -f "$ARM_DIR/$2" ] || return 1
  echo "cache   $1 (docker load $ARM_DIR/$2)"; docker load -q -i "$ARM_DIR/$2" >/dev/null
}
arm_tag() { # <service>: the image tag this stack uses for it
  local var t; var=ELO_TAG_$(echo "$1" | tr 'a-z-' 'A-Z_'); t=$(env_value "$var"); [ -n "$t" ] || t=${!var:-}; [ -n "$t" ] || t=$(env_value ELO_TAG)
  echo "${t:-${ELO_TAG:-}}"
}
arm_status() {
  local svc t state
  [ -f "$ARM_OVERRIDE" ] && echo "__ARM64_MODE__ native" || echo "__ARM64_MODE__ rosetta"
  for svc in $ARM_SERVICES; do
    t=$(arm_tag "$svc"); [ -n "$t" ] || { echo "ERROR: no ELO version yet: install first or set ELO_TAG"; return 1; }
    state=original; { docker image inspect "elo-local/$svc-arm64:$t" >/dev/null 2>&1 || [ -f "$ARM_DIR/$svc-arm64_$t.tar" ]; } && state=converted
    echo "__ARM64__ $svc $state registry.elo.com/eck-services/$svc:$t"
  done
  echo "__ARM64__ tr2 unsupported registry.elo.com/eck-services/tr2:$(arm_tag tr2)"
}
arm_source() { # <ELO image>: load the original from the cache folder, so that it is not downloaded again
  local tar; tar="$CACHE/$(echo "$1" | tr '/:' '~@').tar"
  docker image inspect "$1" >/dev/null 2>&1 || [ ! -f "$tar" ] || docker load -q -i "$tar" >/dev/null
}
arm_convert() { # [folder for copies of the converted images]
  local svc t n=0 total tag
  total=$(echo $ARM_SERVICES | wc -w | tr -d ' ')
  [ -z "${1:-}" ] || mkdir -p "$1"
  for svc in $ARM_SERVICES; do
    t=$(arm_tag "$svc"); [ -n "$t" ] || { echo "ERROR: no ELO version yet: install first or set ELO_TAG"; return 1; }
    tag=elo-local/$svc-arm64:$t; n=$((n+1)); echo "__PROGRESS__ $n/$total $svc"
    arm_load "$tag" "$svc-arm64_$t.tar" || arm_source "registry.elo.com/eck-services/$svc:$t"
    arm_load "$tag" "$svc-arm64_$t.tar" || sh installer/convert-arm64.sh "registry.elo.com/eck-services/$svc:$t" "$tag"
    if [ -n "${1:-}" ] && [ ! -f "$1/$svc-arm64_$t.tar" ]; then
      docker save "$tag" -o "$1/$svc-arm64_$t.tar.part"; mv "$1/$svc-arm64_$t.tar.part" "$1/$svc-arm64_$t.tar"; echo "saved $1/$svc-arm64_$t.tar"
    fi
  done
  echo "__PROGRESS__ $total/$total done"
}
arm_on() {
  arm_convert
  { echo "# written by: elo.sh arm64 on (native arm64 copies of the Java images)"; echo "services:"
    for svc in $ARM_SERVICES; do printf '  %s:\n    image: elo-local/%s-arm64:%s\n    platform: linux/arm64\n' "$svc" "$svc" "$(arm_tag "$svc")"; done; } > "$ARM_OVERRIDE"
  echo "native arm64 mode on: run \"elo.sh up\" to recreate the services"
}

make_env() {
  LIC=$(license_file)
  # NO_LICENSE=1: only the compose configuration is needed (image cache before the license is uploaded)
  if [ -z "${NO_LICENSE:-}" ]; then
    [ -n "$LIC" ] && [ -f "$LIC" ] || { echo "ERROR: no license for this ELO version: ELO 23 needs its license text (product=23), ELO 25 its own license file or private key (.pk). Upload it in the License step, or put it into $(pwd)"; exit 1; }
  fi
  if [ ! -f "$ENVF" ] || [ "${1:-}" = --force ]; then
    local svc=${AUTH_SERVICE_PASSWORD:-$DEF_PASSWORD} repo=${REPO:-repository}
    command -v htpasswd >/dev/null || apt-get install -y -qq apache2-utils >/dev/null
    # search needs the service password also as bcrypt; "$" doubled for docker compose interpolation.
    local bc; bc=$(htpasswd -nbBC 4 x "$svc" | cut -d: -f2 | sed 's/\$/$$/g')
    # the display name is also the Indexserver application path: another value breaks Web Client, ELOwf and Admin Console
    if [ -n "${ELO_DISPLAY_NAME:-}" ] && [ "$ELO_DISPLAY_NAME" != "$repo" ]; then
      echo "ERROR: ELO_DISPLAY_NAME must be the repository name ($repo); leave it empty." >&2; exit 1
    fi
    cat > "$ENVF" <<EOF
ELO_INSTANCE=$INST
PORT_SERVER=${PORT_SERVER:-9090}
PORT_AS=${PORT_AS:-9060}
PORT_FLOWS=${PORT_FLOWS:-9010}
PORT_SEARCH=${PORT_SEARCH:-9200}
PORT_SEARCH_T=${PORT_SEARCH_T:-9204}
PORT_PGADMIN=${PORT_PGADMIN:-5050}
ELO_TAG=${ELO_TAG:-v25-0.30.1}
ELO_SEARCH_TAG=${ELO_SEARCH_TAG:-v25-0.7}
REPO=$repo
REPO_LANGUAGE=${REPO_LANGUAGE:-en}
ELO_DISPLAY_NAME=${ELO_DISPLAY_NAME:-$repo}
ELO_LICENSE_TYPE=${ELO_LICENSE_TYPE:-0}
COMPOSE_PROFILES=${COMPOSE_PROFILES:-as,flows}
MSSQL_ACCEPT_EULA=${MSSQL_ACCEPT_EULA:-N}
AUTH_ADMIN_USERNAME=${AUTH_ADMIN_USERNAME:-Administrator}
AUTH_ADMIN_PASSWORD=${AUTH_ADMIN_PASSWORD:-$DEF_PASSWORD}
AUTH_SERVICE_USERNAME=${AUTH_SERVICE_USERNAME:-ELO Service}
AUTH_SERVICE_PASSWORD=$svc
AUTH_SERVICE_PASSWORD_BCRYPT=$bc
DATABASE_USERNAME=${DATABASE_USERNAME:-elodb}
DATABASE_PASSWORD=${DATABASE_PASSWORD:-$DEF_PASSWORD}
KEYSTORE_PASSWORD=${KEYSTORE_PASSWORD:-$DEF_PASSWORD}
AUTH_TOMCAT_PASSWORD=${AUTH_TOMCAT_PASSWORD:-$DEF_PASSWORD}
AUTH_KARAF_PASSWORD=${AUTH_KARAF_PASSWORD:-$DEF_PASSWORD}
IX_URL_PUBLIC=${IX_URL_PUBLIC:-http://localhost:${PORT_SERVER:-9090}/$repo/ix}
EOF
    chmod 600 "$ENVF"
    echo "$ENVF written (instance $INST)"
  fi
  # The env file may have been edited on Windows: keep it LF-only so sed/compose read clean values.
  if grep -q $'\r' "$ENVF"; then local lf; lf=$(tr -d '\r' < "$ENVF"); printf '%s\n' "$lf" > "$ENVF"; fi
  case "${cmd:-}" in pull|cache) resolve_tags ;; esac
  # DocXtractor Lab gets its own host port per instance (5200 for the default ports), unless the env file sets one.
  if ! grep -qs '^PORT_DOCXTRACTOR=' "$ENVF"; then local ps; ps=$(grep -s '^PORT_SERVER=' "$ENVF" | cut -d= -f2); export PORT_DOCXTRACTOR=$((5200 + ${ps:-9090} - 9090)); fi
  if ! grep -qs '^PORT_MSSQL=' "$ENVF"; then local pm; pm=$(grep -s '^PORT_SERVER=' "$ENVF" | cut -d= -f2); export PORT_MSSQL=$((1433 + ${pm:-9090} - 9090)); fi
  if ! grep -qs '^PORT_EXPLORER=' "$ENVF"; then local px; px=$(grep -s '^PORT_SERVER=' "$ENVF" | cut -d= -f2); export PORT_EXPLORER=$((5100 + ${px:-9090} - 9090)); fi
  if ! grep -qs '^PORT_CLOUDBEAVER=' "$ENVF"; then local pc; pc=$(grep -s '^PORT_SERVER=' "$ENVF" | cut -d= -f2); export PORT_CLOUDBEAVER=$((5160 + ${pc:-9090} - 9090)); fi
  # The license goes in verbatim (multi-line); docker compose reads it from the environment.
  if [ -n "$LIC" ] && [ -f "$LIC" ]; then export ELO_LIC; ELO_LIC=$(tr -d '\r' < "$LIC"); echo "license: $LIC"; else export ELO_LIC=none; fi
}

# Cache sources (CACHE_SOURCES, ";"-separated): ftp:// http(s):// URLs (curl), unc:\\server\share\dir (mounted with
# drvfs in WSL, Windows credentials of the user) or a Linux directory. Each holds <ref>.tar files named like backup/.
src_dir() {   # directory for a source (mounts UNC shares once)
  case "$1" in
    unc:*) local mp=/mnt/elo-src-$(echo "$1" | md5sum | cut -c1-8); mkdir -p "$mp"
           mountpoint -q "$mp" || mount -t drvfs "${1#unc:}" "$mp" 2>/dev/null || return 1; echo "$mp" ;;
    *) echo "$1" ;;
  esac
}
src_has() {   # prints the first source that has file $1
  local IFS=';' s d
  for s in ${CACHE_SOURCES:-}; do
    [ -z "$s" ] && continue
    case "$s" in
      ftp://*|http://*|https://*) curl -fsSI --max-time 20 "${s%/}/$1" >/dev/null 2>&1 && { echo "$s" | sed -E 's#//[^:/@]+:[^@]+@#//***@#'; return 0; } ;;
      *) d=$(src_dir "$s") && [ -f "$d/$1" ] && { echo "${s#unc:}"; return 0; } ;;
    esac
  done; return 1
}
src_get() {   # copies file $1 from the first source that has it into $CACHE/
  local IFS=';' s d
  for s in ${CACHE_SOURCES:-}; do
    [ -z "$s" ] && continue
    case "$s" in
      ftp://*|http://*|https://*)
        if curl -fsS --max-time 3600 -o "$CACHE/$1.part" "${s%/}/$1" 2>/dev/null; then mv "$CACHE/$1.part" "$CACHE/$1"
          echo "source  $(echo "$s" | sed -E 's#//[^:/@]+:[^@]+@#//***@#')/$1"; return 0; fi; rm -f "$CACHE/$1.part" ;;
      *) d=$(src_dir "$s") && [ -f "$d/$1" ] && cp "$d/$1" "$CACHE/$1" && { echo "source  ${s#unc:}/$1"; return 0; } ;;
    esac
  done; return 1
}

# --- crane (go-containerregistry): fallback client for the registry, installed on demand --------------------------
ensure_crane() {
  command -v crane >/dev/null 2>&1 && return 0
  command -v curl >/dev/null 2>&1 || { echo "  crane: curl is needed to download it"; return 1; }
  local arch os url tmp dir
  case "$(uname -m)" in x86_64|amd64) arch=x86_64 ;; aarch64|arm64) arch=arm64 ;; *) echo "  crane: unsupported architecture $(uname -m)"; return 1 ;; esac
  os=Linux; [ "$(uname -s)" = Darwin ] && os=Darwin
  url="https://github.com/google/go-containerregistry/releases/latest/download/go-containerregistry_${os}_${arch}.tar.gz"
  tmp=$(mktemp -d) || return 1; echo "  installing crane from $url"
  if curl -fsSL --max-time 300 "$url" | tar -xz -C "$tmp" crane 2>/dev/null && [ -x "$tmp/crane" ]; then
    dir=/usr/local/bin; [ -w "$dir" ] || dir="${HOME:-/root}/.local/bin"; mkdir -p "$dir"; mv "$tmp/crane" "$dir/crane"
    case ":$PATH:" in *":$dir:"*) ;; *) PATH="$dir:$PATH"; export PATH ;; esac
    rm -rf "$tmp"; return 0
  fi
  rm -rf "$tmp"; echo "  crane: download or extraction failed"; return 1
}
# Login of registry host $1 as base64("user:secret"), never printed. Sources, in order: ELO_REGISTRY_USER + ELO_REGISTRY_SECRET;
# inline auth or credential helper (credsStore, e.g. Docker Desktop) of this user's Docker config; the same from the Windows
# profile's Docker config (WSL, where the login was made with Docker Desktop on Windows).
reg_auth() {
  local host=$1 cfg flat a store h out u p ru=${ELO_REGISTRY_USER:-} rs=${ELO_REGISTRY_SECRET:-}
  # registry.env next to elo.sh (git-ignored, chmod 600): ELO_REGISTRY_USER=... / ELO_REGISTRY_SECRET=... (the CLI secret)
  if [ -z "$ru$rs" ] && [ -f registry.env ]; then
    ru=$(grep -s '^ELO_REGISTRY_USER=' registry.env | tail -1 | cut -d= -f2- | tr -d '\r'); rs=$(grep -s '^ELO_REGISTRY_SECRET=' registry.env | tail -1 | cut -d= -f2- | tr -d '\r')
  fi
  if [ -n "$ru" ] && [ -n "$rs" ]; then printf '%s:%s' "$ru" "$rs" | base64 -w0; return 0; fi
  for cfg in "${DOCKER_CONFIG:-${HOME:-/root}/.docker}/config.json" /mnt/c/Users/*/.docker/config.json; do
    [ -f "$cfg" ] || continue
    flat=$(tr -d ' \n\r\t' < "$cfg")
    a=$(printf '%s' "$flat" | sed -n "s/.*\"$host\":{[^}]*\"auth\":\"\([^\"]*\)\".*/\1/p"); [ -n "$a" ] && { printf '%s' "$a"; return 0; }
    store=$(printf '%s' "$flat" | sed -n 's/.*"credsStore":"\([^"]*\)".*/\1/p')
    for h in ${store:+"docker-credential-$store.exe" "docker-credential-$store"}; do
      command -v "$h" >/dev/null 2>&1 || continue
      out=$(printf '%s' "$host" | "$h" get 2>/dev/null | tr -d '\r\n ') || continue
      u=$(printf '%s' "$out" | sed -n 's/.*"Username":"\([^"]*\)".*/\1/p'); p=$(printf '%s' "$out" | sed -n 's/.*"Secret":"\([^"]*\)".*/\1/p')
      [ -n "$u" ] && [ -n "$p" ] && { printf '%s:%s' "$u" "$p" | base64 -w0; return 0; }
    done
  done; return 1
}
# crane with the registry login of CRANE_HOST (private temporary Docker config; nothing is written to ~/.docker).
crane_run() {
  local host=${CRANE_HOST:-registry.elo.com} a d rc
  if a=$(reg_auth "$host") && [ -n "$a" ]; then
    d=$(mktemp -d); printf '{"auths":{"%s":{"auth":"%s"}}}' "$host" "$a" > "$d/config.json"
    DOCKER_CONFIG=$d crane "$@"; rc=$?; rm -rf "$d"; return $rc
  fi
  echo "  no registry login found for $host: run 'docker login $host' in this Linux, or put ELO_REGISTRY_USER and ELO_REGISTRY_SECRET (CLI secret) into registry.env next to elo.sh"
  crane "$@"
}
# Pulls image $1 with docker ($2 attempts); if that fails, installs crane when missing and pulls with it (tarball → docker load).
pull_img() {
  local img=$1 tries=${2:-1} try tmp
  for try in $(seq 1 "$tries"); do
    docker pull -q "$img" >/dev/null && return 0
    [ "$try" -lt "$tries" ] && { echo "  attempt $try failed, retrying in $((try*10)) s"; sleep $((try*10)); }
  done
  echo "  docker pull failed, trying crane"
  ensure_crane || return 1
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/crane-XXXXXX") || return 1
  if CRANE_HOST=${img%%/*} crane_run pull "$img" "$tmp/image.tar" && docker load -q -i "$tmp/image.tar" >/dev/null; then rm -rf "$tmp"; return 0; fi
  rm -rf "$tmp"; return 1
}
# ELO publishes each image with its own newest tag per series (v21: server v21-4.4 but as v21-4.1). Where an image has no
# $ELO_TAG, the newest tag of the same series is used and recorded as ELO_TAG_<SERVICE> in the env file (the compose file
# reads it). Needs the registry; offline or unlisted, nothing changes.
resolve_tags() {
  local tag s v ref list pick
  tag=$(grep -s '^ELO_TAG=' "$ENVF" | cut -d= -f2); [ -n "$tag" ] || return 0
  for s in server ix-setup ix-import as flows flows-worker tr2; do
    v="ELO_TAG_$(echo "$s" | tr 'a-z-' 'A-Z_')"; sed -i "/^$v=/d" "$ENVF"
    ref=registry.elo.com/eck-services/$s
    docker image inspect "$ref:$tag" >/dev/null 2>&1 && continue
    docker manifest inspect "$ref:$tag" >/dev/null 2>&1 && continue
    ensure_crane >/dev/null 2>&1 || continue
    list=$(CRANE_HOST=registry.elo.com crane_run ls "$ref" 2>/dev/null) || continue
    pick=$(printf '%s\n' "$list" | grep -E "^${tag%%-*}-[0-9.]+$" | sort -V | tail -1)
    [ -n "$pick" ] && { echo "tag     $s: $tag not published, using $pick"; echo "$v=$pick" >> "$ENVF"; }
  done
}

# Apple Silicon and other arm64 machines: build (once per version) and use the native iSearch image, see installer/search-arm64.sh.
native_search() {
  case "$(uname -m)" in arm64|aarch64) ;; *) return 0 ;; esac
  local tag; tag=$(grep -s '^ELO_SEARCH_TAG=' "$ENVF" | cut -d= -f2)
  local img="elo-local/search-arm64:$tag"
  arm_load "$img" "search-arm64_$tag.tar" || bash installer/search-arm64.sh "registry.elo.com/eck-services/search:$tag" "$img"
  export ELO_SEARCH_IMAGE="$img" ELO_SEARCH_PLATFORM=linux/arm64
}

cmd=${1:-}; shift || true
# Commands that need the Docker engine start it if it was stopped (e.g. from the Administration panel).
case "$cmd" in pull|cache|up|start|restart|rerun|license|enable|sources|backup|restore)
  docker info >/dev/null 2>&1 || { echo "starting the Docker engine"; systemctl start docker 2>/dev/null || service docker start >/dev/null 2>&1; sleep 3; } ;;
esac
# COMPOSE_PROFILES of the env file with profile $2 added ($1=add) or removed ($1=remove); portable (no GNU sed).
set_profile() {
  local cur new="" x
  cur=$(grep -s '^COMPOSE_PROFILES=' "$ENVF" | head -1 | cut -d= -f2-)
  for x in $(printf '%s' "$cur" | tr ',' ' '); do [ "$x" = "$2" ] || [ "$x" = none ] || new="$new${new:+,}$x"; done
  [ "$1" = add ] && new="$new${new:+,}$2"
  new=$(awk -v v="$new" '/^COMPOSE_PROFILES=/ { print "COMPOSE_PROFILES=" v; next } { print }' "$ENVF"); printf '%s\n' "$new" > "$ENVF"
}

# --- backup / restore of a whole instance --------------------------------------------------------------------
project_volumes() { docker volume ls -q --filter "label=com.docker.compose.project=$INST"; }
# The stack's own PostgreSQL image (always there once installed) reads and writes the volumes, so nothing extra is pulled.
volume_tool() { grep -m1 -E '^[[:space:]]*image: docker\.io/library/postgres' docker-compose.yml | awk '{print $2}'; }
# Cold copy: the instance is stopped so database, repository and search index match each other. The volumes are streamed
# over stdout, so it also works when this script runs inside a container or against another Docker host.
backup_instance() {
  local dest=$1 img running v short names=""
  [ -f "$ENVF" ] || { echo "ERROR: instance $INST is not installed (no $ENVF)"; return 1; }
  [ ! -e "$dest/manifest.json" ] || { echo "ERROR: $dest already holds a backup"; return 1; }
  [ -n "$(project_volumes)" ] || { echo "ERROR: instance $INST has no data volumes"; return 1; }
  mkdir -p "$dest"; chmod 700 "$dest"; img=$(volume_tool)
  running=$(docker ps -q --filter "label=com.docker.compose.project=$INST" | tr '\n' ' ')
  # Whatever happens, what was running runs again.
  trap '[ -z "$running" ] || docker start $running >/dev/null' EXIT
  [ -z "$running" ] || { echo "__STEP__ Stopping $INST for a consistent copy"; docker stop $running >/dev/null; }
  echo "__STEP__ Saving the data volumes"
  for v in $(project_volumes); do
    short=${v#"${INST}"_}; echo "saving  $short"
    ( set -o pipefail; docker run --rm -v "$v:/v:ro" --entrypoint tar "$img" -C /v --numeric-owner -cf - . | gzip > "$dest/vol-$short.tar.gz" )
    names="$names${names:+,}\"$short\""
  done
  cp "$ENVF" "$dest/instance.env"; chmod 600 "$dest/instance.env"; cp docker-compose.yml "$dest/docker-compose.yml"
  # Written last: a folder with a manifest is a complete backup.
  printf '{"instance":"%s","eloTag":"%s","savedAt":"%s","bytes":%s,"volumes":[%s]}\n' "$INST" "$(grep -s '^ELO_TAG=' "$ENVF" | cut -d= -f2)" \
    "$(date -u +%FT%TZ)" "$(cat "$dest"/vol-*.tar.gz | wc -c | tr -d ' ')" "$names" > "$dest/manifest.json"
  [ -z "$running" ] || { echo "__STEP__ Starting $INST again"; docker start $running >/dev/null; }
  trap - EXIT
  echo "backup  $dest"
}
# Overwrites this instance with a backup: data and credentials come from the backup, name and ports stay the instance's.
restore_instance() {
  local src=$1 img f v short keep
  { [ -f "$src/manifest.json" ] && [ -f "$src/instance.env" ]; } || { echo "ERROR: $src is not a backup folder"; return 1; }
  ls "$src"/vol-*.tar.gz >/dev/null 2>&1 || { echo "ERROR: $src holds no data"; return 1; }
  for f in "$src"/vol-*.tar.gz; do gzip -t "$f" 2>/dev/null || { echo "ERROR: damaged backup file: $f"; return 1; }; done
  [ -f "$ENVF" ] || { echo "ERROR: instance $INST is not installed (no $ENVF)"; return 1; }
  img=$(volume_tool)
  NO_LICENSE=1 make_env >/dev/null
  echo "__STEP__ Stopping $INST"; docker compose --profile as --profile flows --profile pgadmin --profile docxtractor --profile explorer --profile cloudbeaver down --remove-orphans
  echo "__STEP__ Restoring the data volumes"
  for v in $(project_volumes); do
    [ -f "$src/vol-${v#"${INST}"_}.tar.gz" ] || docker run --rm -v "$v:/v" --entrypoint find "$img" /v -mindepth 1 -delete
  done
  for f in "$src"/vol-*.tar.gz; do
    short=${f##*/vol-}; short=${short%.tar.gz}; v="${INST}_$short"; echo "restore $short"
    docker volume inspect "$v" >/dev/null 2>&1 || docker volume create --label "com.docker.compose.project=$INST" --label "com.docker.compose.volume=$short" "$v" >/dev/null
    ( set -o pipefail; gzip -dc "$f" | docker run --rm -i -v "$v:/v" --entrypoint sh "$img" -c 'find /v -mindepth 1 -delete && tar -C /v --numeric-owner -xpf -' )
  done
  keep=$(grep -E '^(ELO_INSTANCE|PORT_[A-Z_]+)=' "$ENVF"); cp "$ENVF" "$ENVF.before-restore"
  { grep -vE '^(ELO_INSTANCE|PORT_[A-Z_]+)=' "$src/instance.env"; printf '%s\n' "$keep"; } > "$ENVF"
  local port; port=$(grep '^PORT_SERVER=' "$ENVF" | cut -d= -f2)
  [ -z "$port" ] || sed -i "s#^\(IX_URL_PUBLIC=http://[^:/]*\):[0-9]*#\1:$port#" "$ENVF"
  [ -z "${ELO_NO_START:-}" ] || return 0
  # ix-setup and ix-import are left alone: they would write into the restored repository.
  echo "__STEP__ Starting the restored stack"
  NO_LICENSE=1 make_env >/dev/null; native_search; sysctl -w vm.max_map_count=262144 >/dev/null
  docker compose up -d --no-deps $(docker compose config --services | grep -vx -E 'ix-setup|ix-import')
}

case "$cmd" in
  backup)  backup_instance "${1:?usage: elo.sh backup <folder>}" ;;
  restore) restore_instance "${1:?usage: elo.sh restore <folder>}" ;;
  env)     make_env "${1:-}" ;;
  # Local first: an image already in Docker is kept, one in the local cache (backup/<ref>.tar) is loaded, one found in a
  # cache source (CACHE_SOURCES) is copied into the local cache and loaded; only the rest comes from the registry.
  # backup/ file name = ref with "/"→"~" and ":"→"@".
  pull)    make_env; mkdir -p "$CACHE"
           for img in $(docker compose config --images | grep -v '^elo-local/' | sort -u); do
             if docker image inspect "$img" >/dev/null 2>&1; then echo "local   $img"; continue; fi
             name="$(echo "$img" | tr '/:' '~@').tar"
             if [ -f "$CACHE/$name" ]; then echo "cache   $img (docker load $CACHE/$name)"; docker load -q -i "$CACHE/$name" >/dev/null && continue; fi
             if src_get "$name"; then echo "        → $img loaded from the source"; docker load -q -i "$CACHE/$name" >/dev/null && continue; fi
             echo "pull    $img"
             pull_img "$img" 4 || { echo "ERROR pulling $img"; exit 1; }
           done ;;
  # Which images of the stack (current .env versions) each cache source has.
  sources) make_env >/dev/null
           for img in $(docker compose --profile as --profile flows --profile pgadmin --profile docxtractor --profile explorer --profile cloudbeaver config --images | grep -v '^elo-local/' | sort -u); do
             name="$(echo "$img" | tr '/:' '~@').tar"; where=$(src_has "$name") || true
             if [ -n "$where" ]; then echo "found   $img  @ $where"; else echo "missing $img"; fi
           done ;;
  # Save the stack's images (current .env versions) into the local cache backup/ (offline install / own repository).
  cache)   NO_LICENSE=1 make_env >/dev/null || { echo "ERROR: could not prepare the configuration"; exit 1; }; mkdir -p "$CACHE"
           imgs=$(docker compose --profile as --profile flows --profile pgadmin --profile docxtractor --profile explorer --profile cloudbeaver config --images | grep -v '^elo-local/' | sort -u); n=$(echo "$imgs" | wc -l); k=0
           for img in $imgs; do
             echo "__PROGRESS__ $k/$n $img"; k=$((k+1))
             tar="$CACHE/$(echo "$img" | tr '/:' '~@').tar"
             [ -f "$tar" ] && { echo "[$k/$n] cached  $img"; continue; }
             echo "[$k/$n] $img"
             docker image inspect "$img" >/dev/null 2>&1 || pull_img "$img" 1 || { echo "ERROR pulling $img"; exit 1; }
             docker save -o "$tar" "$img" && echo "        saved ($(du -h "$tar" | cut -f1))"
           done
           echo "__PROGRESS__ $n/$n done"
           # Manifest next to the images: what the cache holds + the stack configuration (without passwords), so the
           # installer can list and configure this version without internet; docker-compose.yml is kept with it.
           etag=$(grep -s '^ELO_TAG=' "$ENVF" | cut -d= -f2); js() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
           [ -f docker-compose.yml ] && cp docker-compose.yml "$CACHE/docker-compose-$etag.yml"
           { echo "{"; echo "  \"savedAt\": \"$(date -u +%FT%TZ)\", \"eloTag\": \"$etag\", \"searchTag\": \"$(grep -s '^ELO_SEARCH_TAG=' "$ENVF" | cut -d= -f2)\","
             echo "  \"compose\": \"docker-compose-$etag.yml\","
             echo "  \"images\": ["; f=1
             for img in $imgs; do t="$(echo "$img" | tr '/:' '~@').tar"; [ $f = 1 ] || echo ","; f=0
               size=0; [ -f "$CACHE/$t" ] && size=$(wc -c < "$CACHE/$t" | tr -d ' ')
               printf '    {"ref": "%s", "file": "%s", "size": %s}' "$(js "$img")" "$t" "$size"; done
             echo; echo "  ],"; echo "  \"config\": {"; f=1
             for kv in $(grep -sE '^(PORT_[A-Z_]+|REPO|REPO_LANGUAGE|ELO_LICENSE_TYPE|COMPOSE_PROFILES|AUTH_ADMIN_USERNAME|DATABASE_USERNAME)=' "$ENVF"); do
               [ $f = 1 ] || echo ","; f=0; printf '    "%s": "%s"' "${kv%%=*}" "$(js "${kv#*=}")"; done
             echo; echo "  }"; echo "}"; } > "$CACHE/manifest-$etag.json"
           echo "manifest $CACHE/manifest-$etag.json" ;;
  # up [service...]: the whole stack, or only the given services (recreated when their definition changed).
  up)      make_env; native_search; sysctl -w vm.max_map_count=262144 >/dev/null
           [ ! -f "$ARM_OVERRIDE" ] || arm_on   # native mode follows the installed version
           if [ $# -gt 0 ]; then docker compose up -d --no-deps "$@"; else docker compose up -d; fi ;;
  status)  REPO=$(grep -h '^REPO=' "$ENVF" | cut -d= -f2-); PORT_SERVER=$(grep -h '^PORT_SERVER=' "$ENVF" | cut -d= -f2-)   # not sourced: values may hold spaces
           # a licence without WEBCLIENT starts fine, but the Web Client answers "No license detected"
           if docker logs "$INST-server" 2>&1 | grep -q -i 'Missing Webclient'; then
             echo "WARNING: the licence has no Web Client. Upload one with WEBCLIENT: bash elo.sh license <file>"
           fi
           docker compose ps -a --format 'table {{.Name}}\t{{.State}}\t{{.Status}}'
           echo "Web Client:    http://localhost:${PORT_SERVER:-9090}/$REPO/plugin/de.elo.ix.plugin.proxy/web/"
           echo "Admin Console: http://localhost:${PORT_SERVER:-9090}/$REPO/plugin/de.elo.ix.plugin.proxy/ac/" ;;
  stats)   docker stats --no-stream --format '{{json .}}' $(docker compose ps -q) ;;
  stop|start|restart) make_env >/dev/null; docker compose "$cmd" "$@" ;;
  # One-shot containers (ix-setup, ix-import) run once and exit: create them again to repeat their work.
  rerun)   make_env >/dev/null; docker compose up -d --force-recreate --no-deps "$@" ;;
  # Optional services by profile (as | flows | pgadmin | docxtractor | explorer | cloudbeaver): enable = add to COMPOSE_PROFILES and start; disable = stop + remove.
  enable)  make_env >/dev/null; p=$1
           # DocXtractor Lab comes with SQL Server, which starts only when its Microsoft EULA is accepted (kept in the env file).
           if [ "$p" = docxtractor ] && ! grep -q '^MSSQL_ACCEPT_EULA=Y' "$ENVF"; then
             [ "${MSSQL_ACCEPT_EULA:-}" = Y ] || { echo "ERROR: accept the Microsoft SQL Server EULA first: MSSQL_ACCEPT_EULA=Y elo.sh enable docxtractor"; exit 1; }
             new=$(grep -v '^MSSQL_ACCEPT_EULA=' "$ENVF"); printf '%s\nMSSQL_ACCEPT_EULA=Y\n' "$new" > "$ENVF"
           fi
           grep -q "^COMPOSE_PROFILES=\(.*,\)\{0,1\}$p\(,.*\)\{0,1\}$" "$ENVF" || set_profile add "$p"
           [ "$p" != docxtractor ] || docker compose --profile "$p" build "$p"
           [ "$p" != explorer ] || docker compose --profile "$p" build explorer-api
           docker compose --profile "$p" up -d --no-deps $(docker compose --profile "$p" config --services | grep -x -E "$p|$p-worker|$p-api" || true) ;;
  disable) make_env >/dev/null; p=$1
           set_profile remove "$p"
           for s in $(docker compose --profile "$p" config --services | grep -x -E "$p|$p-worker|$p-api" || true); do docker compose --profile "$p" rm -sf "$s"; done ;;
  # New license: re-run the ELO setup container with it (writes the license into the repository), then restart the server.
  license) LICENSE_FILE=${1:-${LICENSE_FILE:-}} make_env >/dev/null
           docker compose up -d --force-recreate --no-deps ix-setup
           for i in $(seq 1 60); do s=$(docker inspect -f '{{.State.Status}}/{{.State.ExitCode}}' $INST-ix-setup); case "$s" in exited/0) break ;; exited/*) docker logs --tail 30 $INST-ix-setup; exit 1 ;; esac; sleep 5; done
           docker logs $INST-ix-setup 2>&1 | grep -i -E 'license|customer1' | tail -5
           docker compose restart server ;;
  logs)    docker compose logs --no-color --tail "${2:-200}" "$1" ;;
  down)    [ -f "$ENVF" ] || { echo "no $ENVF yet: nothing to remove"; exit 0; }
           if [ "${1:-}" = --volumes ]; then docker compose down -v; else docker compose down; fi ;;
  # Remove the instance for good: containers, data volumes, network, configuration; its images only if nothing else uses them.
  delete)  imgs=""; [ -f "$ENVF" ] && imgs=$(docker compose --profile as --profile flows --profile pgadmin --profile docxtractor --profile explorer --profile cloudbeaver config --images 2>/dev/null | sort -u || true)
           if [ -f "$ENVF" ]; then docker compose --profile as --profile flows --profile pgadmin --profile docxtractor --profile explorer --profile cloudbeaver down -v --remove-orphans || true
           else   # no env file (lost): remove by compose project label, then volumes and network
             c=$(docker ps -aq --filter "label=com.docker.compose.project=$INST"); [ -z "$c" ] || docker rm -f -v $c
             v=$(docker volume ls -q --filter "label=com.docker.compose.project=$INST"); [ -z "$v" ] || docker volume rm -f $v
             docker network rm "$INST-network" >/dev/null 2>&1 || true
           fi
           if [ "${1:-}" = --images ]; then for i in $imgs; do if docker rmi "$i" >/dev/null 2>&1; then echo "removed image $i"; else echo "kept image $i (in use or missing)"; fi; done; fi
           rm -f "$ARM_OVERRIDE"; if [ "$INST" = elo ]; then rm -f .env; else rm -rf "instances/$INST"; fi; echo "instance $INST removed" ;;
  # Why did it (not) start: memory, kernel OOM events, state of every container of the instance.
  diagnose) echo "memory: $(free -m | awk '/Mem:/{print "total " $2 " MB, available " $7 " MB"}')"
           echo "kernel OOM events: $(dmesg 2>/dev/null | grep -ci -E 'out of memory|oom-kill' || true)"
           bad=0
           for c in $(docker ps -a --filter "label=com.docker.compose.project=$INST" --format '{{.Names}}'); do
             f=$(docker inspect -f '{{.State.Status}}|{{.State.ExitCode}}|{{.State.OOMKilled}}|{{.RestartCount}}|{{.State.Error}}' "$c")
             IFS='|' read -r st ec oom rc err <<<"$f"; why=""
             case "$st/$ec" in running/*|exited/0) ;; *) why="state $st, exit code $ec" ;; esac
             [ "$ec" = 137 ] && why="killed (exit 137: usually out of memory, or stopped from outside)"
             [ "$oom" = true ] && why="killed: out of memory (OOMKilled)"
             [ "$st" = created ] && why="never started: ${err:-a dependency or a published port is not available}"
             # restarted but running now: worth knowing (usually a slow first start), not a failure
             [ "$rc" != 0 ] && [ -z "$why" ] && echo "note    $c restarted $rc time(s) by Docker, running now"
             if [ -n "$why" ]; then bad=$((bad+1)); echo "PROBLEM $c: $why"; docker logs --tail 5 "$c" 2>&1 | sed 's/^/    /'; else echo "ok      $c ($st)"; fi
           done
           [ "$bad" = 0 ] && echo "__RESULT__ ok" || echo "__RESULT__ problems $bad" ;;
  # Native arm64 copies of the images, or back to the originals under Rosetta.
  arm64)   case "$(uname -m)" in arm64|aarch64) ;; *) echo "ERROR: only for ARM computers"; exit 1 ;; esac
           case "${1:-status}" in
             status) arm_status ;;
             convert) arm_convert "${2:-backup/arm64}" ;;
             on) arm_on ;;
             off) rm -f "$ARM_OVERRIDE"; echo "using ELO's amd64 images (Rosetta): run \"elo.sh up\" to recreate the services" ;;
             *) echo "usage: elo.sh arm64 status|convert [folder]|on|off"; exit 2 ;;
           esac ;;
  *) echo "usage: elo.sh arm64|env|pull|cache|sources|up|backup|restore|rerun|status|stats|stop|start|restart|enable|disable|license|logs|down|delete|diagnose"; exit 2 ;;
esac
