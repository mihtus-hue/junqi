# Server installation and operation

The server is a single Node.js process with no external dependencies. It needs Node.js 22.5+
(SQLite archives require it; older Node runs the game but disables the archive) and no outbound
network access.

## Requirements

- Linux (tested on Debian/Ubuntu), root or sudo.
- Node.js **22.5+** — `node -v`.
- Ports **80** and **443** open if you use a domain and HTTPS.
- The server itself listens on `127.0.0.1:8080`; it does not need to be exposed directly.

## 1. Get the code

```bash
sudo apt update && sudo apt install -y git
sudo useradd --system --home /opt/junqi --shell /usr/sbin/nologin junqi
sudo git clone https://github.com/mihtus-hue/junqi.git /opt/junqi
sudo chown -R junqi:junqi /opt/junqi
```

Without git, download `junqi-*.tar.gz` from the [releases](https://github.com/mihtus-hue/junqi/releases)
or use:

```bash
curl -L https://github.com/mihtus-hue/junqi/archive/refs/heads/main.tar.gz | sudo tar xz -C /opt
sudo mv /opt/junqi-main /opt/junqi
sudo chown -R junqi:junqi /opt/junqi
```

No `npm install` is needed: there are no dependencies.

## 2. Manual check

```bash
cd /opt/junqi && PORT=8080 node server.js
# in another terminal
curl -I http://127.0.0.1:8080/
curl -s http://127.0.0.1:8080/healthz
```

`healthz` should contain `"persisted": true`, meaning the database is connected.

## 3. systemd service

```bash
sudo cp deploy/junqi.service /etc/systemd/system/junqi.service
sudo systemctl daemon-reload
sudo systemctl enable --now junqi
sudo systemctl status junqi          # logs: journalctl -u junqi -f
```

The unit already sets `User=junqi`, `WorkingDirectory=/opt/junqi`, `StateDirectory=junqi` and
`DB_FILE=/var/lib/junqi/junqi.db`. If Node was installed with nvm, change `ExecStart` to the path
printed by `which node`.

## 4. Domain, nginx and HTTPS

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/junqi
sudo ln -s /etc/nginx/sites-available/junqi /etc/nginx/sites-enabled/junqi
sudo nano /etc/nginx/sites-available/junqi     # replace junqi.example.com with your domain
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d your.domain
```

The `Upgrade`/`Connection` headers in the config are mandatory, otherwise the WebSocket will not
come up; `proxy_read_timeout` keeps the game alive while the player stays in the socket. The
client switches to `wss://` by itself when the page is opened over HTTPS.

After enabling the proxy, add `Environment=TRUST_PROXY=1` to the unit (or pass the variable when
starting). Otherwise IP limits will treat every client as the nginx address, and HSTS will not be
emitted for HTTPS requests. Also keep `proxy_set_header Host $host` so the WebSocket Origin check
accepts your own domain.

## 5. Docker

```bash
docker build -t junqi .
docker run -d --name junqi --restart=always \
  -p 127.0.0.1:8080:8080 -v junqi-data:/data junqi
```

The database lives in the `/data` volume and survives container recreation. Do not publish the
port directly: put nginx in front as in step 4.

## 6. Updates

```bash
cd /opt/junqi
sudo git pull
sudo systemctl restart junqi
```

Active games survive a restart: state and player tokens are stored in SQLite. On `SIGTERM`
players receive a "server is restarting" notice, so games are not dropped silently.

## 7. Post-install checklist

1. Open the site by domain — the home page should load; click “Online game”.
2. Create a room and copy the `?room=…` link.
3. Open the link on a phone: you take blue and the game starts.
4. Make a couple of moves, reload the page — you return to the same game.
5. `curl -s https://your.domain/healthz` — `ok: true`, `persisted: true`.

## Environment variables

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `8080` | HTTP/WebSocket port |
| `MOVE_MS` | `60000` | move time limit |
| `GRACE_MS` | `60000` | how long to wait for a disconnected player |
| `DB_FILE` | `junqi.db` | SQLite file; `:memory:` disables disk storage |
| `TRUST_PROXY` | — | `1` — trust `X-Forwarded-For`/`X-Forwarded-Proto` (required behind nginx) |
| `ALLOWED_ORIGINS` | — | comma-separated extra origins allowed for WebSocket (same host is always allowed) |

## Monitoring and API

- `GET /healthz` — version, protocol, rooms, players, connections, uptime, `persisted`.
- `GET /api/games?limit=20` — latest archived games (`limit` is clamped to 1–100).
- `GET /api/games/CODE` — one game with its log and final position (`503` when the archive is off).

IP limits: 10 new rooms per hour, 24 simultaneous connections, 20 failed room-code attempts per
minute, and 120 archive API requests per minute per address. WebSocket frames are limited to
64 KB, must be masked, and connections from a foreign `Origin` are rejected.

## Backups

```bash
sudo systemctl stop junqi
sudo cp /var/lib/junqi/junqi.db /var/backups/junqi-$(date +%F).db
sudo systemctl start junqi
```

The database uses WAL; for a hot copy without stopping the service use
`sqlite3 junqi.db ".backup …"`.

## Troubleshooting

- **WebSocket does not connect** — nginx is missing `proxy_set_header Upgrade/Connection`, or
  the protocol versions differ; the client will ask to refresh the page. If nginx rewrites
  `Host`, the Origin check rejects the connection: keep `proxy_set_header Host $host`, or add the
  origin to `ALLOWED_ORIGINS`.
- **`persisted: false`** — Node is older than 22.5 or the database directory is not writable by
  the `junqi` user.
- **All clients share one IP** — `TRUST_PROXY=1` is not set.
- **A game is not found after a restart** — check that `DB_FILE` points to the same file.
