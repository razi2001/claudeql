# The server and the web app. No build step and no packages to install. Built from the root: docker build -f docker/Dockerfile .
FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY web ./web
COPY plugin ./plugin
# The live demo is this image too, started with `node demo/server.mjs` (docs/live-demo.md).
COPY demo ./demo
COPY scripts/demo-data.mjs ./scripts/demo-data.mjs

# The database is the only thing the server writes. A new volume on /data belongs to node, as this folder does.
RUN mkdir /data && chown node:node /data

# CLAUDEQL_PLUGIN_SOURCE: where Claude Code gets the plugin. Without it, the setup steps name a folder inside the container.
ENV NODE_ENV=production \
    PORT=4330 \
    CLAUDEQL_HOST=0.0.0.0 \
    CLAUDEQL_DB=/data/claudeql.db \
    CLAUDEQL_PLUGIN_SOURCE=razi2001/claudeql
EXPOSE 4330
USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/auth/state`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "server/index.mjs"]
