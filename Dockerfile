# 军棋 · Цзюньци — сервер без внешних зависимостей.
# Сборка: docker build -t junqi .
# Запуск: docker run -d --name junqi --restart=always -p 8080:8080 -v junqi-data:/data junqi
FROM node:24-alpine

WORKDIR /app

# npm install не нужен: зависимостей нет, копируем только файлы, которые раздаёт сервер.
COPY package.json server.js store.js engine.js app.html app.js glyphs.js i18n.js qr.js styles.css ./
COPY index.html junqi.html hub.css hub.js manifest.webmanifest sw.js ./
COPY hub-board-bamboo.png hub-board-brass.png preview.png preview-light.png ./
COPY icons ./icons/

# база партий живёт в томе, чтобы пережить пересоздание контейнера
RUN mkdir -p /data && chown node:node /data
VOLUME /data

ENV PORT=8080
ENV NODE_ENV=production
ENV DB_FILE=/data/junqi.db
EXPOSE 8080

# процесс не работает под root
USER node

CMD ["node", "server.js"]
