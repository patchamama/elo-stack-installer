#!/bin/bash
# Apple Silicon: builds a LOCAL arm64 copy of an ELO Java image. The original image is only read. Java runs natively;
# ELO's small amd64 tools (gonfig, elo-cloud-tools) keep running under emulation with their own glibc.
# Images that need amd64 native libraries (the Textreader's ABBYY engine) cannot be converted.
# Never push the result anywhere.
#   convert-arm64.sh <elo image> <local tag to create>
set -eu
SRC=$1 TAG=$2
docker image inspect "$SRC" >/dev/null 2>&1 || docker pull -q --platform linux/amd64 "$SRC" >/dev/null
# What the image holds: its packages, and whether x86 libraries are needed to work.
PROBE=$(docker run --rm --platform linux/amd64 -u 0 --entrypoint sh "$SRC" -c '
  [ -d /opt/ABBYY ] && echo UNSUPPORTED
  for f in /*.sh; do [ ! -f "$f" ] || echo "ROOTFILE $f"; done
  for j in /opt/openjdk/bin/java /opt/openjdk/*/bin/java; do [ ! -x "$j" ] || "$j" -version 2>&1; done | sed -n "s/.*version \"\([0-9]*\).*/JAVA \1/p"
  if [ -f /lib/apk/db/installed ]; then echo "PACKAGES $(awk -F: "/^P:/{printf \"%s \", \$2}" /lib/apk/db/installed)"
  else . /etc/os-release; echo "DEBIAN $VERSION_ID"; echo "PACKAGES $(apt-mark showmanual | tr "\n" " ")"; fi') || { echo "ERROR: cannot read $SRC"; exit 1; }
case "$PROBE" in *UNSUPPORTED*) echo "ERROR: $SRC needs x86 native libraries (ABBYY OCR engine): keep the original image"; exit 3 ;; esac
PACKAGES=$(echo "$PROBE" | sed -n 's/^PACKAGES //p')
ROOTFILES=$(echo "$PROBE" | sed -n 's/^ROOTFILE //p')
# The arm64 runtime has the same major version as the Java of ELO's image.
JAVA=$(echo "$PROBE" | sed -n 's/^JAVA //p' | head -1); JAVA=${JAVA:-21}
DEBIAN=$(echo "$PROBE" | sed -n 's/^DEBIAN //p')
inspect() { docker image inspect -f "$1" "$SRC"; }
DIR=$(mktemp -d "${TMPDIR:-/tmp}/elo-arm64-XXXXXX"); trap 'rm -rf "$DIR"' EXIT
{
  if [ -n "$DEBIAN" ]; then
    # ELO 21: Debian with Java and shell scripts only (no amd64 tools of ELO's own).
    cat <<DOCKERFILE
FROM --platform=linux/amd64 $SRC AS elo
FROM --platform=linux/arm64 eclipse-temurin:$JAVA-jre AS java
FROM --platform=linux/arm64 debian:$DEBIAN-slim
RUN sed -i /-security/d /etc/apt/sources.list && apt-get update >/dev/null && for p in $PACKAGES; do apt-get install -y --no-install-recommends \$p >/dev/null 2>&1 || echo "not installed: \$p"; done; rm -rf /var/lib/apt/lists/*
COPY --from=elo /opt /opt
COPY --from=elo /etc/passwd /etc/group /etc/
COPY --from=java /opt/java/openjdk/ /opt/java-arm64/
RUN for d in /opt/openjdk /opt/openjdk/*; do if [ -x \$d/bin/java ]; then for c in \$d/lib/security/cacerts \$d/jre/lib/security/cacerts; do [ ! -f \$c ] || cp \$c /opt/java-arm64/lib/security/cacerts; done; rm -rf \$d; ln -s /opt/java-arm64 \$d; fi; done; rm -rf /opt/tomcat/native-jni-lib
DOCKERFILE
  else
  cat <<DOCKERFILE
FROM --platform=linux/amd64 $SRC AS elo
FROM --platform=linux/arm64 eclipse-temurin:$JAVA-jre AS java
FROM --platform=linux/arm64 cgr.dev/chainguard/wolfi-base
# The same packages as ELO's image; those only ELO's own repository has are copied below.
RUN for p in $PACKAGES; do apk add --no-cache \$p >/dev/null 2>&1 || echo "not in the public repository: \$p"; done
COPY --from=elo /opt /opt
COPY --from=elo /etc/passwd /etc/group /etc/
# Every Java of ELO's image is amd64: replace each by the arm64 runtime, keeping ELO's certificate store.
COPY --from=java /opt/java/openjdk/ /opt/java-arm64/
RUN if [ -f /opt/openjdk/jre/lib/security/cacerts ]; then cp /opt/openjdk/jre/lib/security/cacerts /opt/java-arm64/lib/security/cacerts; fi; \\
    for d in /opt/openjdk/*; do if [ -e \$d/bin/java ]; then rm -rf \$d; ln -s /opt/java-arm64 \$d; fi; done; \\
    rm -rf /opt/tomcat/native-jni-lib
# ELO's own tools: process_config is a shell script; gonfig and elo-cloud-tools are amd64 binaries.
COPY --from=elo /usr/sbin/process_config /usr/sbin/process_config
COPY --from=elo /lib64/ld-linux-x86-64.so.2 /lib64/ld-linux-x86-64.so.2
COPY --from=elo /lib64/libc.so.6 /lib64/libpthread.so.0 /lib64/libresolv.so.2 /opt/amd64lib/
COPY --from=elo /usr/sbin/gonfig /usr/sbin/elo-cloud-tools /opt/amd64lib/
RUN for t in gonfig elo-cloud-tools; do printf '#!/bin/sh\\nexec /lib64/ld-linux-x86-64.so.2 --library-path /opt/amd64lib /opt/amd64lib/%s "\$@"\\n' \$t > /usr/sbin/\$t; chmod 755 /usr/sbin/\$t; done
DOCKERFILE
  fi
  # Start scripts some images keep in the root folder.
  for f in $ROOTFILES; do echo "COPY --from=elo $f $f"; done
  # Ownership of /opt as in the original (COPY would give everything to root).
  docker run --rm --platform linux/amd64 -u 0 --entrypoint sh "$SRC" -c 'find /opt -xdev ! -user root ! -path "/opt/openjdk/*" -exec stat -c "%u:%g %n" {} + 2>/dev/null | awk "{o=\$1; \$1=\"\"; print o \$0}"' > "$DIR/owners"
  echo 'COPY owners /tmp/owners'
  echo "RUN while IFS=' ' read -r o f; do chown -h \"\$o\" \"\$f\" 2>/dev/null || true; done < /tmp/owners; rm /tmp/owners"
  # Same environment, user, directory and start command as ELO's image.
  inspect '{{range .Config.Env}}{{println .}}{{end}}' | while IFS= read -r line; do
    [ -n "$line" ] || continue
    printf 'ENV %s="%s"\n' "${line%%=*}" "$(printf '%s' "${line#*=}" | sed 's/[\\"$]/\\&/g')"
  done
  wd=$(inspect '{{.Config.WorkingDir}}'); [ -z "$wd" ] || echo "WORKDIR $wd"
  u=$(inspect '{{.Config.User}}'); [ -z "$u" ] || echo "USER $u"
  ep=$(inspect '{{json .Config.Entrypoint}}'); [ "$ep" = null ] || echo "ENTRYPOINT $ep"
  cmd=$(inspect '{{json .Config.Cmd}}'); [ "$cmd" = null ] || echo "CMD $cmd"
} > "$DIR/Dockerfile"
echo "building $TAG (native arm64) from $SRC"
DOCKER_BUILDKIT=1 docker build -q --platform linux/arm64 --label "elo.arm64.source=$SRC" -t "$TAG" "$DIR"
