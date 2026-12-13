# Backend of the explorer, and on its own (tools/explorer.yml) also its web server.
FROM node:22-alpine
WORKDIR /app
RUN npm install --no-audit --no-fund --omit=dev pg@8 mssql@11
COPY api.js db.js ./
COPY search.html db.html samples.js view.js ./web/
RUN mkdir /data && chown node /data
USER node
CMD ["node", "api.js"]
