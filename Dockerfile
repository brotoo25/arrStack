FROM node:22-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build
RUN npm prune --omit=dev

FROM node:22-alpine

RUN apk add --no-cache docker-cli docker-cli-compose

ENV NODE_ENV=production \
    ARRSTACK_API_PORT=4174 \
    ARRSTACK_ROOT=/app \
    ARRSTACK_STATE_ROOT=/workspace \
    ARRSTACK_HOST_ROOT=/workspace

WORKDIR /app

COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/docker ./docker

EXPOSE 4174

CMD ["sh", "-c", "export ARRSTACK_UID=${ARRSTACK_UID:-$(stat -c %u /workspace 2>/dev/null || echo 1000)}; export ARRSTACK_GID=${ARRSTACK_GID:-$(stat -c %g /workspace 2>/dev/null || echo 1000)}; exec node dist/server/index.js"]
