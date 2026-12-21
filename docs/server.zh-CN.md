# 服务器的安装与维护

服务器是一个 Node.js 进程，没有任何外部依赖。只需要 Node.js 22.5+
（SQLite 存档需要它；更老的 Node 仍可运行游戏，但存档会被关闭），不需要访问外网。

## 环境要求

- Linux（在 Debian/Ubuntu 上验证过），root 或 sudo。
- Node.js **22.5+** — `node -v`。
- 如果使用域名和 HTTPS，需要对外开放 **80** 和 **443** 端口。
- 服务器本身监听 `127.0.0.1:8080`，不需要直接暴露到公网。

## 1. 获取代码

```bash
sudo apt update && sudo apt install -y git
sudo useradd --system --home /opt/junqi --shell /usr/sbin/nologin junqi
sudo git clone https://github.com/mihtus-hue/junqi.git /opt/junqi
sudo chown -R junqi:junqi /opt/junqi
```

没有 git 时，可从 [releases](https://github.com/mihtus-hue/junqi/releases) 下载
`junqi-*.tar.gz`，或执行：

```bash
curl -L https://github.com/mihtus-hue/junqi/archive/refs/heads/main.tar.gz | sudo tar xz -C /opt
sudo mv /opt/junqi-main /opt/junqi
sudo chown -R junqi:junqi /opt/junqi
```

不需要 `npm install`：没有任何依赖。

## 2. 手动检查

```bash
cd /opt/junqi && PORT=8080 node server.js
# 另开一个终端
curl -I http://127.0.0.1:8080/
curl -s http://127.0.0.1:8080/healthz
```

`healthz` 里应有 `"persisted": true`，说明数据库已连接。

## 3. systemd 服务

```bash
sudo cp deploy/junqi.service /etc/systemd/system/junqi.service
sudo systemctl daemon-reload
sudo systemctl enable --now junqi
sudo systemctl status junqi          # 日志：journalctl -u junqi -f
```

该 unit 已包含 `User=junqi`、`WorkingDirectory=/opt/junqi`、`StateDirectory=junqi`
和 `DB_FILE=/var/lib/junqi/junqi.db`。如果 Node 是通过 nvm 安装的，请把 `ExecStart`
改成 `which node` 显示的路径。

## 4. 域名、nginx 和 HTTPS

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/junqi
sudo ln -s /etc/nginx/sites-available/junqi /etc/nginx/sites-enabled/junqi
sudo nano /etc/nginx/sites-available/junqi     # 把 junqi.example.com 换成你的域名
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d 你的域名
```

配置里的 `Upgrade`/`Connection` 头是必须的，否则 WebSocket 无法建立；
`proxy_read_timeout` 保证玩家在连接中时对局不被中断。页面通过 HTTPS 打开时，
客户端会自动切换到 `wss://`。

启用代理后，请在 unit 中加入 `Environment=TRUST_PROXY=1`（或启动时传入该变量）。
否则按 IP 的限制会把所有客户端都当成 nginx 的地址，HTTPS 下也不会发送 HSTS。
同时保留 `proxy_set_header Host $host`，这样 WebSocket 的 Origin 校验才会接受你的域名。

## 5. Docker

```bash
docker build -t junqi .
docker run -d --name junqi --restart=always \
  -p 127.0.0.1:8080:8080 -v junqi-data:/data junqi
```

数据库保存在 `/data` 卷中，容器重建后仍然存在。不要把端口直接发布到公网：
按第 4 步在容器前放 nginx。

## 6. 更新

```bash
cd /opt/junqi
sudo git pull
sudo systemctl restart junqi
```

正在进行的对局可以跨重启：状态和玩家令牌保存在 SQLite 中。收到 `SIGTERM` 时，
玩家会收到“服务器正在重启”的提示，对局不会静默断开。

## 7. 安装后检查

1. 通过域名打开网站，应出现「桌游馆」主页；点击「联网对局」。
2. 创建房间，复制 `?room=…` 链接。
3. 用手机打开链接：你执蓝方，对局开始。
4. 走几步后刷新页面，应回到同一局。
5. `curl -s https://你的域名/healthz` — `ok: true`、`persisted: true`。

## 环境变量

| 变量 | 默认值 | 作用 |
|---|---|---|
| `PORT` | `8080` | HTTP/WebSocket 端口 |
| `MOVE_MS` | `60000` | 每步时间限制 |
| `GRACE_MS` | `60000` | 断线后等待重连的时间 |
| `DB_FILE` | `junqi.db` | SQLite 文件；`:memory:` 关闭磁盘存储 |
| `TRUST_PROXY` | — | `1` — 信任 `X-Forwarded-For`/`X-Forwarded-Proto`（放在 nginx 后面时必须） |
| `ALLOWED_ORIGINS` | — | 允许的额外 WebSocket Origin，逗号分隔（同主机始终允许） |

## 监控与 API

- `GET /healthz` — 版本、协议、房间、玩家、连接数、运行时间、`persisted`。
- `GET /api/games?limit=20` — 存档中的最近对局（`limit` 限制在 1–100）。
- `GET /api/games/代码` — 单局日志和最终局面（存档关闭时返回 `503`）。

按 IP 的限制：每小时 10 个新房间、24 个同时连接、每分钟 20 次失败的房间码尝试、
每分钟 120 次存档 API 请求。WebSocket 帧上限 64 KB，必须掩码；来自其他 `Origin`
的连接会被拒绝。

## 备份

```bash
sudo systemctl stop junqi
sudo cp /var/lib/junqi/junqi.db /var/backups/junqi-$(date +%F).db
sudo systemctl start junqi
```

数据库使用 WAL；需要不停机热备份时可用 `sqlite3 junqi.db ".backup …"`。

## 常见问题

- **WebSocket 连不上** — nginx 缺少 `proxy_set_header Upgrade/Connection`，或协议版本不一致；
  客户端会提示刷新页面。如果 nginx 改写了 `Host`，Origin 校验会拒绝连接：保留
  `proxy_set_header Host $host`，或把来源加入 `ALLOWED_ORIGINS`。
- **`persisted: false`** — Node 低于 22.5，或 `junqi` 用户无法写入数据库目录。
- **所有客户端都是同一个 IP** — 没有设置 `TRUST_PROXY=1`。
- **重启后找不到对局** — 检查 `DB_FILE` 是否指向同一个文件。
