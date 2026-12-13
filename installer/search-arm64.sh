#!/bin/bash
# Apple Silicon only. ELO publishes iSearch for amd64, and Elasticsearch 8 aborts under amd64 emulation
# ("seccomp unavailable"). This builds a LOCAL native copy: the application files of ELO's image on an arm64 base, with the
# JDK and the native libraries of the official Elasticsearch release of the same version. Never push the result anywhere.
#   search-arm64.sh <elo search image> <local tag to create>
set -eu
SRC=$1 TAG=$2
docker image inspect "$SRC" >/dev/null 2>&1 || docker pull -q --platform linux/amd64 "$SRC" >/dev/null
ES=$(docker run --rm --platform linux/amd64 --entrypoint sh "$SRC" -c 'ls -d /opt/elo/prog/elasticsearch-* | head -1' | sed 's/.*elasticsearch-//' | tr -d '\r')
[ -n "$ES" ] || { echo "ERROR: no Elasticsearch found in $SRC"; exit 1; }
# ELO 21 images are Debian based, without ELO's amd64 tools.
DEBIAN=$(docker run --rm --platform linux/amd64 --entrypoint sh "$SRC" -c '[ ! -f /etc/debian_version ] || { . /etc/os-release; echo "$VERSION_ID"; }' | tr -d '\r')
BASE=cgr.dev/chainguard/wolfi-base PACKAGES='apk add --no-cache bash coreutils curl gettext openssl unzip procps libstdc++ zlib libzstd1 libgcc fontconfig ttf-dejavu'
[ -z "$DEBIAN" ] || { BASE=debian:$DEBIAN-slim; PACKAGES='sed -i /-security/d /etc/apt/sources.list && apt-get update >/dev/null && apt-get install -y --no-install-recommends curl gettext-base openssl unzip procps fontconfig libfreetype6 >/dev/null && rm -rf /var/lib/apt/lists/*'; }
inspect() { docker image inspect -f "$1" "$SRC"; }
DIR=$(mktemp -d "${TMPDIR:-/tmp}/elo-search-XXXXXX"); trap 'rm -rf "$DIR"' EXIT
{
  cat <<DOCKERFILE
FROM --platform=linux/amd64 $SRC AS elo
FROM --platform=linux/arm64 docker.elastic.co/elasticsearch/elasticsearch:$ES AS es
FROM --platform=linux/arm64 $BASE
RUN $PACKAGES
COPY --from=elo --chown=1001:0 /opt /opt
# Every Java of ELO's image is amd64 (ELO 23: openjdk/jre, ELO 25: openjdk/jdk and jre): replace them with the arm64 JDK
# of Elasticsearch, and add its arm64 native libraries.
COPY --from=es /usr/share/elasticsearch/jdk/ /opt/java-arm64/
RUN for d in /opt/openjdk /opt/openjdk/jdk /opt/openjdk/jre; do if [ -e \$d/bin/java ]; then rm -rf \$d; ln -s /opt/java-arm64 \$d; fi; done
DOCKERFILE
  [ -n "$DEBIAN" ] || cat <<DOCKERFILE
COPY --from=es /usr/share/elasticsearch/lib/platform/linux-aarch64 /opt/elo/prog/elasticsearch-$ES/lib/platform/linux-aarch64
COPY --from=es /usr/share/elasticsearch/modules/x-pack-ml/platform/linux-aarch64 /opt/elo/prog/elasticsearch-$ES/modules/x-pack-ml/platform/linux-aarch64
# ELO's own tools are not in the public Wolfi repository. process_config is a shell script; gonfig and elo-cloud-tools are
# amd64 binaries, which run under emulation with their own glibc (kept apart from the arm64 libraries).
COPY --from=elo /usr/sbin/process_config /usr/sbin/process_config
COPY --from=elo /lib64/ld-linux-x86-64.so.2 /lib64/ld-linux-x86-64.so.2
COPY --from=elo /lib64/libc.so.6 /lib64/libpthread.so.0 /lib64/libresolv.so.2 /opt/amd64lib/
COPY --from=elo /usr/sbin/gonfig /usr/sbin/elo-cloud-tools /opt/amd64lib/
RUN for t in gonfig elo-cloud-tools; do printf '#!/bin/sh\\nexec /lib64/ld-linux-x86-64.so.2 --library-path /opt/amd64lib /opt/amd64lib/%s "\$@"\\n' \$t > /usr/sbin/\$t; chmod 755 /usr/sbin/\$t; done
DOCKERFILE
  # Same environment, user, directory and start command as ELO's image.
  inspect '{{range .Config.Env}}{{println .}}{{end}}' | while IFS= read -r line; do
    [ -n "$line" ] || continue
    printf 'ENV %s="%s"\n' "${line%%=*}" "$(printf '%s' "${line#*=}" | sed 's/[\\"$]/\\&/g')"
  done
  wd=$(inspect '{{.Config.WorkingDir}}'); [ -z "$wd" ] || echo "WORKDIR $wd"
  echo "USER $(inspect '{{.Config.User}}')"
  ep=$(inspect '{{json .Config.Entrypoint}}'); [ "$ep" = null ] || echo "ENTRYPOINT $ep"
  cmd=$(inspect '{{json .Config.Cmd}}'); [ "$cmd" = null ] || echo "CMD $cmd"
} > "$DIR/Dockerfile"
echo "building $TAG (native arm64 iSearch, Elasticsearch $ES) from $SRC"
DOCKER_BUILDKIT=1 docker build --platform linux/arm64 -t "$TAG" "$DIR"
