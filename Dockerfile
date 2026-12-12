# 军棋 · Цзюньци — сервер без внешних зависимостей.
# Сборка: docker build -t junqi .
# Запуск: docker run -d --name junqi --restart=always -p 8080:8080 junqi
FROM node:22-alpine

WORKDIR /app

# npm install не нужен: зависимостей нет, копируем только файлы, которые раздаёт сервер.
COPY package.json server.js engine.js app.html app.js glyphs.js styles.css ./

ENV PORT=8080
ENV NODE_ENV=production
EXPOSE 8080

# процесс не работает под root
USER node

CMD ["node", "server.js"]
