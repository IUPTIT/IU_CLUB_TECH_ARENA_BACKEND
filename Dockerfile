# Ảnh chạy API RIPT Tech Arena. Chỉ cài thư viện chạy thật, không cài thư viện test.
FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src

# Ảnh minh chứng và bản sao lưu nằm ở /data, gắn volume để không mất khi tạo lại container.
RUN mkdir -p /data/uploads /data/backups && chown -R node:node /data /app
USER node

ENV PORT=4000 UPLOAD_DIR=/data/uploads BACKUP_DIR=/data/backups
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
