FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm ci --workspace=server --include-workspace-root

COPY server ./server
RUN npm --workspace=server run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup -S sentinel && adduser -S sentinel -G sentinel
COPY package.json package-lock.json ./
COPY server/package.json ./server/
RUN npm ci --workspace=server --omit=dev --include-workspace-root && npm cache clean --force
COPY --from=builder /app/server/dist ./server/dist

USER sentinel
EXPOSE 4000
CMD ["node", "server/dist/server.js"]
