# Установка и эксплуатация сервера

Сервер — один процесс Node.js без внешних зависимостей. Ему нужен только Node.js 22.5+
(для сохранения партий в SQLite; на более старом Node игра работает, но архив отключается),
исходящий доступ не требуется.

## Требования

- Linux (проверялось на Debian/Ubuntu), root или sudo.
- Node.js **22.5+** — `node -v`.
- Открытые снаружи порты **80** и **443**, если ставите домен и HTTPS.
- Сам сервер слушает `127.0.0.1:8080`; наружу его выставлять не нужно.

## 1. Код на сервере

```bash
sudo apt update && sudo apt install -y git
sudo useradd --system --home /opt/junqi --shell /usr/sbin/nologin junqi
sudo git clone https://github.com/mihtus-hue/junqi.git /opt/junqi
sudo chown -R junqi:junqi /opt/junqi
```

Без git — скачайте архив `junqi-*.tar.gz` из [релизов](https://github.com/mihtus-hue/junqi/releases)
или одной командой:

```bash
curl -L https://github.com/mihtus-hue/junqi/archive/refs/heads/main.tar.gz | sudo tar xz -C /opt
sudo mv /opt/junqi-main /opt/junqi
sudo chown -R junqi:junqi /opt/junqi
```

`npm install` не нужен: зависимостей нет.

## 2. Проверка вручную

```bash
cd /opt/junqi && PORT=8080 node server.js
# в другом окне
curl -I http://127.0.0.1:8080/
curl -s http://127.0.0.1:8080/healthz
```

В `healthz` должно быть `"persisted": true` — значит, база подключилась.

## 3. Служба systemd

```bash
sudo cp deploy/junqi.service /etc/systemd/system/junqi.service
sudo systemctl daemon-reload
sudo systemctl enable --now junqi
sudo systemctl status junqi          # журнал: journalctl -u junqi -f
```

Юнит уже содержит `User=junqi`, `WorkingDirectory=/opt/junqi`, `StateDirectory=junqi`
и `DB_FILE=/var/lib/junqi/junqi.db`. Если Node ставился через nvm, поправьте `ExecStart`
на путь из `which node`.

## 4. Домен, nginx и HTTPS

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/junqi
sudo ln -s /etc/nginx/sites-available/junqi /etc/nginx/sites-enabled/junqi
sudo nano /etc/nginx/sites-available/junqi     # заменить junqi.example.com на свой домен
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d ваш.домен
```

Заголовки `Upgrade`/`Connection` в конфиге обязательны, иначе WebSocket не поднимется, а
`proxy_read_timeout` держит партию, пока игрок сидит в сокете. Клиент сам переключится на
`wss://`, если страница открыта по HTTPS.

После включения прокси добавьте в юнит `Environment=TRUST_PROXY=1` (или передайте переменную
при запуске) — иначе лимиты по IP будут считать всех клиентов одним адресом nginx.
Тогда же сервер начнёт отдавать HSTS для https-запросов. Сохраняйте
`proxy_set_header Host $host`: по нему проверяется Origin WebSocket-соединения.

## 5. Docker

```bash
docker build -t junqi .
docker run -d --name junqi --restart=always \
  -p 127.0.0.1:8080:8080 -v junqi-data:/data junqi
```

База живёт в томе `/data` и переживает пересоздание контейнера. Порт наружу не публикуйте:
поставьте nginx перед контейнером так же, как в шаге 4.

## 6. Обновление

```bash
cd /opt/junqi
sudo git pull
sudo systemctl restart junqi
```

Активные партии переживают перезапуск: состояние и токены игроков сохраняются в SQLite.
По `SIGTERM` игроки получают уведомление «сервер перезапускается», поэтому партии не рвутся молча.

## 7. Проверка после установки

1. Откройте сайт по домену — откроется главная «Игротеки»; нажмите «Сетевая игра».
2. Создайте комнату, скопируйте ссылку `?room=…`.
3. Откройте ссылку с телефона: вы садитесь за синих, партия начинается.
4. Сделайте пару ходов, перезагрузите страницу — вы возвращаетесь в ту же партию.
5. `curl -s https://ваш.домен/healthz` — `ok: true`, `persisted: true`.

## Переменные окружения

| Переменная | По умолчанию | Что делает |
|---|---|---|
| `PORT` | `8080` | порт HTTP/WebSocket |
| `MOVE_MS` | `60000` | лимит времени на ход |
| `GRACE_MS` | `60000` | сколько ждать вернувшегося игрока |
| `DB_FILE` | `junqi.db` | файл SQLite; `:memory:` отключает запись на диск |
| `TRUST_PROXY` | — | `1` — доверять `X-Forwarded-For` (обязательно за nginx) |
| `ALLOWED_ORIGINS` | — | дополнительные разрешённые Origin через запятую (свой хост разрешён всегда) |

## Наблюдение и API

- `GET /healthz` — версия, протокол, комнаты, игроки, соединения, uptime, `persisted`.
- `GET /api/games?limit=20` — последние партии из архива.
- `GET /api/games/КОД` — партия с журналом и финальной позицией (`503`, если база отключена).

Лимиты по IP: 10 новых комнат в час, 24 одновременных соединения, 20 неудачных попыток
подобрать код комнаты в минуту и 120 запросов к архиву в минуту. Кадры WebSocket ограничены
64 КБ, обязаны быть маскированными, а соединения с чужим `Origin` отклоняются.

## Резервное копирование

```bash
sudo systemctl stop junqi
sudo cp /var/lib/junqi/junqi.db /var/backups/junqi-$(date +%F).db
sudo systemctl start junqi
```

Файл базы в режиме WAL; для горячей копии без остановки используйте `sqlite3 junqi.db ".backup …"`.

## Если что-то не работает

- **WebSocket не поднимается** — в nginx нет `proxy_set_header Upgrade/Connection` или не
  совпадает версия протокола; клиент покажет просьбу обновить страницу. Если nginx меняет
  `Host`, проверка Origin отклонит соединение: оставьте `proxy_set_header Host $host` или
  добавьте источник в `ALLOWED_ORIGINS`.
- **`persisted: false`** — Node старше 22.5 или каталог базы недоступен пользователю `junqi`.
- **Все клиенты с одного IP** — не включён `TRUST_PROXY=1`.
- **Партия не находится после рестарта** — проверьте, что `DB_FILE` тот же, что был при записи.
