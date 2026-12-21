<div align="center">

# 军棋 · Junqi

**中国军棋：单文件离线对局、联网服务器与双人同屏模式**

[**Русский**](README.md) | [**English**](README.en.md) | **简体中文**

[![Release](https://img.shields.io/github/v/release/mihtus-hue/junqi?color=c9a227&label=release)](https://github.com/mihtus-hue/junqi/releases)
[![License](https://img.shields.io/github/license/mihtus-hue/junqi?color=c9a227)](LICENSE)
[![Node](https://img.shields.io/badge/node-22.5%2B-3c873a)](https://nodejs.org)
[![CI](https://github.com/mihtus-hue/junqi/actions/workflows/tests.yml/badge.svg)](https://github.com/mihtus-hue/junqi/actions/workflows/tests.yml)

[**▶ 在浏览器中对局**](https://mihtus-hue.github.io/junqi/?lang=zh-CN) · [下载](../../releases/latest) · [规则](#规则)

<img src="preview.png" width="760" alt="棋盘：己方棋子可见，对手棋子为暗牌">

</div>

## 这是什么

军棋（陆战棋）：5×12 棋盘，每方 25 枚棋子——从司令到工兵，还有军旗、地雷和炸弹。
在棋子阵亡或地雷被触发之前，你看不到对手的兵种。

一个项目，三种模式：

- **单机**——单个 `junqi.html`，双击即玩：四档电脑难度、三种显示模式（明棋、暗棋（阵亡亮子）、暗棋）、动画、复盘。
- **双人同屏**——同一文件：分步布阵、交接设备时的不透明遮挡、对手走棋回放。
- **联网**——`server.js`（Node.js，零依赖）：房间号与链接、服务器仲裁、断线重连、走棋计时、再来一局、SQLite 存档。

网站主页是「桌游馆」大厅（`index.html`）：军棋卡片提供单机、联网与双人同屏入口，
下方还留有放置后续桌游的架子。

## 快速开始

### 免安装对局

下载 [junqi.html](../../releases/latest)，双击打开即可离线游玩；也可以
直接在浏览器中[从桌游馆主页进入对局](https://mihtus-hue.github.io/junqi/?lang=zh-CN)（GitHub Pages）。
单机与双人同屏在那里即可游玩；联网对局需要运行 `server.js`。

### 启动服务器

```bash
git clone https://github.com/mihtus-hue/junqi.git /opt/junqi
cd /opt/junqi && node server.js          # 检查：http://localhost:8080
sudo cp deploy/junqi.service /etc/systemd/system/ && sudo systemctl enable --now junqi
```

只依赖 Node.js 22.5+（用于 SQLite 存档；没有也能玩）。完整安装说明见
[docs/server.zh-CN.md](docs/server.zh-CN.md)：systemd、nginx、HTTPS、Docker、更新与备份。

## 安装到服务器

服务器已就绪时，按四步走；完整说明见 [docs/server.zh-CN.md](docs/server.zh-CN.md)。

| 步骤 | 命令 |
|---|---|
| **1. 代码** | `sudo apt install -y git` → `sudo git clone https://github.com/mihtus-hue/junqi.git /opt/junqi` → `sudo useradd --system --home /opt/junqi --shell /usr/sbin/nologin junqi` → `sudo chown -R junqi:junqi /opt/junqi` |
| **2. 验证** | `cd /opt/junqi && PORT=8080 node server.js`，另开窗口 `curl -I http://127.0.0.1:8080/` |
| **3. 服务** | `sudo cp deploy/junqi.service /etc/systemd/system/` → `sudo systemctl daemon-reload` → `sudo systemctl enable --now junqi` → `journalctl -u junqi -f` |
| **4. 域名与 HTTPS** | `deploy/nginx.conf` 放到 `sites-available/junqi`，修改 `server_name`，`nginx -t && systemctl reload nginx`，`sudo certbot --nginx -d 你的域名` |
| **5. 验证** | 打开域名，`curl -s https://你的域名/healthz`，创建房间并用手机打开 `?room=…` 链接 |

对外只需开放 **80/443**：服务器监听 `127.0.0.1:8080`，由 nginx 反向代理。
Docker：`docker build -t junqi . && docker run -d --name junqi --restart=always -p 127.0.0.1:8080:8080 -v junqi-data:/data junqi`。

## 功能

| | |
|---|---|
| **规则** | 5×12 棋盘（格子 3:2，整盘 5:8）、25 枚长方形棋子、营地、大本营、铁路，只有工兵能转弯，按等级吃子 |
| **隐藏信息** | 对手棋子为盾牌；「暗棋（阵亡亮子）」会揭示阵亡棋子与触发的地雷，「暗棋」则不揭示；`≥N` 标记记录战斗推断 |
| **游戏模式** | 明棋、暗棋（阵亡亮子）（会揭示损失）与暗棋（默认：交战后也不公开身份） |
| **司令阵亡** | 公开该方军旗：对手看到大本营和军旗本身；双方司令同时阵亡则两面军旗都公开 |
| **电脑** | 四档难度（最多 6 个半步外加 quiescence），诚实搜索（不偷看），在 Web Worker 中计算 |
| **提示** | AI 只根据公开局面给出走法建议，不泄露对手棋子身份 |
| **续玩** | 未完成的对局会保存，刷新后自动恢复 |
| **更新** | PWA 发现新版本会提示更新，不丢失当前对局 |
| **阵型** | 16 种：14 种固定阵型，加「多样布阵」和「沿用上局」；可保存自己的阵型并交换代码 |
| **双人同屏** | 分步布阵、不透明遮挡、交接后回放对手的走法 |
| **联网** | 房间号与链接、服务器校验、走棋计时、断线重连、认输、再来一局、SQLite 存档、蓝方棋盘旋转 |
| **界面** | 浅色主题（浅色竹、纸与木）和深色主题（哑光黄铜、绿色毛毡）、棋盘四周 A–E / 1–12 坐标、与棋子同材质的压印盾牌背面、复盘、动画速度、俄语/英语/简体中文 |
| **棋子显示** | 数字、图形、汉字三种，独立于界面语言切换 |
| **邀请** | 房间链接与二维码——朋友用手机扫码即可执蓝方 |
| **离线** | 单文件免安装；通过 http(s) 访问时为 PWA，可安装到主屏幕并离线运行 |

联网对局中，蓝方默认看到自己的棋子在下方：棋盘旋转 180°，A–E / 1–12 仍是全局坐标。
「红方在下方」按钮恢复固定视角；选择保存在浏览器中。单机与同屏模式不旋转。

## 规则

- **棋盘 5×12**：每方 25 枚棋子、5 个营地（圆圈）和 2 个大本营（后排两角）。
- **走法**：沿公路一格；斜走只能通过营地。穿过中路只有三条通道——**A、C、E** 列。
- **铁路**：四条横线与两条边列，另加中段短线。可直线走任意距离，不能转弯或跨越；
  只有**工兵**能在铁路上转弯。
- **营地**保护其中的棋子；进入**大本营**的棋子不能再移动。
- **战斗**：大吃小，同级同归于尽；炸弹与任何棋子同归于尽；只有工兵能排雷（炸弹与地雷同时消失）。
- **胜利**：夺得军旗，或对手无棋可走。
- **司令阵亡**：向对手公开本方军旗，暗棋模式也不例外；双方司令同时阵亡则两面军旗都公开。

兵种与图标见 [docs/rules.md](docs/rules.md)（俄文）。

## 截图

「桌游馆」主页：

<img src="preview-hub.png" width="760" alt="主页：军棋卡片、单机与联网按钮，以及留给后续桌游的架子">

| 深色主题 | 浅色主题 | 联网对局 |
|---|---|---|
| ![深色主题](preview.png) | ![浅色主题](preview-light.png) | ![联网对局](preview-online.png) |

中文界面与汉字棋子显示：

<img src="docs/zh-desktop.png" width="520" alt="中文界面与汉字棋子">

在手机上，棋盘连同主要按钮一起完整显示在屏幕内：尺寸按可用高度计算，竖屏时面板在棋盘下方，
横屏时在侧边。棋子仍适合手指操作（不小于 34 像素），按钮不小于 38 像素；汉字显示同样适配：

<img src="docs/zh-mobile.png" width="280" alt="手机上的中文界面">

## 阵型

「随机布阵」「大本营布雷」「侧重侧翼」「固守」「双拳出击」「铁路枢纽」「诱敌深入」
「炸弹屏障」「营地防御」「空城计」「主动出击」「工兵网络」「对称布阵」「藏旗」，
外加「多样布阵」和「沿用上局」。电脑也会随机选择阵型，对局不会千篇一律。

自己的阵型可保存在浏览器（最多 8 个），交换代码形如 `ZQ1R6787549437653821a89a2ba60`，
对方点「应用」即可复现。

## 电脑对手

电脑**不会偷看**：它拿到的局面与人类相同——己方棋子完整，对手棋子为暗牌。
此外它只知道公开信息：哪枚棋子走过、哪枚在铁路上转过弯（那一定是工兵）。
未知棋子会被补成若干合理局面（PIMC），每个局面用 quiescence、置换表和逐层加深搜索，
选步时还考虑风险（CVaR），而不只看平均值。

| 难度 | 说明 | 每步时间 |
|---|---|---|
| 新手 | 深度 1，一个局面，30% 故意犯错 | 最多 60 毫秒 |
| 中级 | 深度 2，三个局面，quiescence 1，12% 失误 | 最多 120 毫秒 |
| 高级 | 最多 3 个半步，三个局面，quiescence 1，考虑风险，3% 失误 | 最多 350 毫秒 |
| 专家 | 最多 6 个半步，四个局面，quiescence 1，更长预算，无故意失误 | 最多 600 毫秒 |

搜索在 Web Worker 中运行，专家难度也不会卡住界面。棋力用与 3.6.0 版本的自动对局衡量
（`tests/bench/match.mjs`）。方法与结果详见 [docs/ai.md](docs/ai.md)（俄文）。

## 双人同屏

1. 在对手列表中选择「双人同屏」。布阵分步进行：红方布阵（对手棋子为暗牌）→ 遮挡 →
   蓝方布阵 → 遮挡 → 开局。
2. 每步之后出现**不透明遮挡**，游戏画面完全隐藏。点击「完成」后才重新绘制棋盘，
   并直接以该走棋方的视角显示。请**先**把设备交给对方，再由对方点击。
3. 点击「完成」后会**回放对手的走法**：棋子沿路线移动（棋子为暗牌时显示背面），棋盘下方显示
   坐标说明，回放期间禁止操作。

## 联网对局

```bash
node server.js
```

1. 打开 `http://localhost:8080`，点击**「联网对局」**（或直接打开 `http://localhost:8080/app.html`），
   输入名字，点击**「创建房间」**。
2. 复制形如 `http://.../?room=AB12CD` 的链接，或直接展示**二维码**——朋友用手机打开即执蓝方。

服务器是仲裁者：真实状态只存在于服务器，浏览器只发送走棋意图。发给客户端的消息中
根本不含对手的兵种。断线后对局等待 60 秒，页面会凭 `localStorage` 中的令牌自动重连；
未返回则判对手获胜。每步限时 60 秒。支持认输与换边再来一局。

<details>
<summary>服务器运维</summary>

- **`GET /healthz`**——版本、协议、房间数、玩家数、连接数、uptime、`persisted`。
- **心跳**每 25 秒；静默 60 秒的连接会被关闭。
- **协议版本**通过 `hello` 校验：不匹配时客户端提示刷新页面。
- **按 IP 限制**：每小时 10 个新房间、最多 24 个连接；在反向代理后请设 `TRUST_PROXY=1`。
- **压缩与缓存**：gzip、`ETag`、`304 Not Modified`。
- **安全响应头**：CSP、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、
  `Permissions-Policy`。
- **优雅停止**：收到 `SIGTERM`/`SIGINT` 时通知玩家后关闭套接字。
- **环境变量**：`PORT`、`MOVE_MS`、`GRACE_MS`、`DB_FILE`、`TRUST_PROXY`。
- **存档 API**：`GET /api/games?limit=20`、`GET /api/games/代码`。

</details>

<details>
<summary>对局存档（SQLite）</summary>

服务器使用内置的 `node:sqlite` 保存对局，无需外部数据库。需要 Node.js 22.5+；
更低版本仍可对局，但不保存（日志中会有提示）。

- **数据库文件**：`DB_FILE`，默认是 `server.js` 旁的 `junqi.db`；`:memory:` 关闭写盘。
- **进行中的对局可跨重启恢复**：局面、已揭示棋子、记录、步数与玩家令牌都会恢复；
  双方离线时走棋计时暂停。
- **已结束对局存档**：胜方、原因、名字、步数、记录与最终局面。
- systemd 单元已配置 `StateDirectory=junqi` 与 `DB_FILE=/var/lib/junqi/junqi.db`；
  Docker 中数据库位于 `/data` 卷。

</details>

## 测试

```bash
node tests/run-all.mjs           # 无头套件：构建、规则、AI、属性、QR、服务器、存储
node tests/solo.test.mjs         # 88 项：单机与同屏（真实浏览器）
node tests/browser.test.mjs      # 20 项：联网对局（真实浏览器）
node tests/hub.test.mjs          # 43 项：主页与 /、/app.html、/junqi.html 路由
node tests/hub.browser.test.mjs  # 38 项：语言、主题、链接、按链接选模式、手机布局
node tests/online-ui.test.mjs    # 118 项：二维码、语言、坐标、手机布局与可访问性
node tests/orientation.test.mjs  # 40 项：蓝方棋盘旋转、点击、坐标与保存
node tests/theme.test.mjs        # 34 项：坐标框、B5 背面、主题材质、带细线的数字
node tests/trail.test.mjs        # 10 项：最后一步路径与悔棋清除
node tests/mobile.test.mjs       # 100 项：6 种分辨率下棋盘完整显示、触摸、棋子显示
node tests/pwa.test.mjs          # 47 项：network-first、更新提示、离线刷新、空 HTML 与恢复
node tests/i18n.test.mjs         # 37 项：俄语与英语界面及游戏模式
node tests/zh.test.mjs           # 36 项：简体中文、游戏模式、三种棋子显示、手机适配
node tests/ai-worker.test.mjs    # 21 项：Web Worker 中的电脑、难度锁定、取消过期任务
node tests/save.test.mjs         # 32 项：对局、模式与军旗公开的保存与恢复
node tests/flag.test.mjs         # 15 项：司令阵亡后界面公开军旗
node tests/hint.test.mjs         # 20 项：不泄露对手棋子身份的提示
node tests/a11y.test.mjs         # 18 项：角色、标签、键盘
node tests/security.test.mjs     # 38 项：服务器限流、Origin、HSTS
```

CI 在每次推送和 PR 时运行无头套件与浏览器套件；徽章在页面顶部。

## 文件

| 文件 | 说明 |
|---|---|
| [engine.js](engine.js) | 规则：棋盘、带路线的走法、战斗、暗牌视角 |
| [ai.js](ai.js) | 诚实的 AI：评估、搜索、信念采样、难度 |
| [glyphs.js](glyphs.js) | 军衔标记与棋子图示（数字/图形/汉字） |
| [i18n.js](i18n.js) | 俄语、英语、简体中文界面 |
| [junqi.html](junqi.html) | 单文件单机游戏（由构建脚本生成） |
| [server.js](server.js) | HTTP 静态服务 + WebSocket：房间、仲裁、计时、重连 |
| [store.js](store.js) | SQLite 存档：进行中房间与历史 |
| [app.html](app.html)、[app.js](app.js) | 联网客户端：大厅、棋盘、暗牌、记录、再来一局、二维码 |
| [qr.js](qr.js) | 轻量二维码生成器（邀请链接） |
| [index.html](index.html) | 「桌游馆」主页：军棋的各模式入口与后续游戏展位 |
| [hub.css](hub.css)、[hub.js](hub.js) | 主页样式、主题、语言与跳转 |
| [hub-board-bamboo.png](hub-board-bamboo.png)、[hub-board-brass.png](hub-board-brass.png) | 深色与浅色主题的棋盘封面 |
| [docs/](docs/) | 服务器安装、AI 原理、规则（俄文） |
| [deploy/](deploy/)、[Dockerfile](Dockerfile) | systemd 单元、nginx 配置、容器 |

## 限制

- AI 诚实但并非大师：只看 4 个半步，没有长远计划。
- 复盘只展示局面与记录，不做自动「失误」分析。
- 不支持多进程共享同一数据库的水平扩展。
- 没有观战、聊天与等级分；四国军棋未实现。

## 许可证

MIT——见 [LICENSE](LICENSE)。
