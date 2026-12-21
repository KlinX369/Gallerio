FROM node:22-bookworm-slim

WORKDIR /app

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

COPY --chown=node:node backend/ .
RUN mkdir -p /data && chown -R node:node /data

ENV NODE_ENV=production
ENV PORT=5000
ENV UPLOAD_DIR=/data

USER node
EXPOSE 5000

CMD ["node", "server.js"]
