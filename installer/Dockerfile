# The ELO installer as a container. It drives the Docker engine of the host through the mounted socket; the project folder
# is mounted at /app, this image only holds the tools. Start it with: docker compose -f installer/compose.yml up -d
FROM docker:27-cli AS docker-cli
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends apache2-utils ca-certificates curl iproute2 openssl procps \
  && rm -rf /var/lib/apt/lists/*
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins
ENV NODE_PATH=/opt/deps/node_modules PLAYWRIGHT_BROWSERS_PATH=/opt/browsers ELO_ACCESS_HOST=host.docker.internal
WORKDIR /opt/deps
COPY package.json package-lock.json ./
# Chromium: used to accept the ELO EULA and for the browser tests.
RUN npm ci --omit=dev && npx playwright install --with-deps chromium
COPY docker/systemctl docker/sysctl /usr/local/bin/
COPY docker/entrypoint.sh /usr/local/bin/elo-installer
RUN chmod 755 /usr/local/bin/systemctl /usr/local/bin/sysctl /usr/local/bin/elo-installer
WORKDIR /app/installer
EXPOSE 3200
CMD ["elo-installer"]
