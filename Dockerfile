FROM node:22-alpine AS build

WORKDIR /app
RUN npm install --global npm@11.19.0
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm run build:server && npm prune --omit=dev --ignore-scripts

FROM node:22-alpine AS runtime

ENV NODE_ENV=production
ENV PORT=3004
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json /app/package.json
COPY --from=build --chown=node:node /app/node_modules /app/node_modules
COPY --from=build --chown=node:node /app/dist /app/dist
COPY --from=build --chown=node:node /app/server.js /app/server.js
COPY --from=build --chown=node:node /app/migrations /app/migrations

USER node
EXPOSE 3004
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3004/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
