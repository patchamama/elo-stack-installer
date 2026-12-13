#!/bin/sh
# The ELO images exist only for linux/amd64 (emulated on arm64 machines).
[ "$(uname -m)" = aarch64 ] && export DOCKER_DEFAULT_PLATFORM=linux/amd64
node /app/installer/docker/forward.js &
exec node /app/installer/server.js
