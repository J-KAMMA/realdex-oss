# RealDEX self-hosted. Build:  docker build -t realdex .
# Run (loopback only on the host):  docker run --rm -p 127.0.0.1:8780:8780 realdex
# Never publish the port on 0.0.0.0 / without the 127.0.0.1 prefix.
FROM node:24.14.0-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@11.25.0
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm build

FROM node:24.14.0-bookworm-slim
WORKDIR /app
RUN npm install --global pnpm@11.25.0
COPY --from=build --chown=node:node /app /app
# Inside a container 127.0.0.1 is unreachable from the host, so the web UI binds all
# container interfaces. This is safe only when the port is published to host loopback.
ENV REALDEX_BIND_ALL=1
USER node
ENV HOME=/home/node
EXPOSE 8780
CMD ["node", "app/cli.mjs", "start"]
