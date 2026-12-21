<div align="center">

# 军棋 · Junqi

**Chinese military chess: a single-file offline game, an online server and a two-player hotseat mode**

[**Русский**](README.md) | [**English**](README.en.md) | [**简体中文**](README.zh-CN.md)

[![Release](https://img.shields.io/github/v/release/mihtus-hue/junqi?color=c9a227&label=release)](https://github.com/mihtus-hue/junqi/releases)
[![License](https://img.shields.io/github/license/mihtus-hue/junqi?color=c9a227)](LICENSE)
[![Node](https://img.shields.io/badge/node-22.5%2B-3c873a)](https://nodejs.org)
[![CI](https://github.com/mihtus-hue/junqi/actions/workflows/tests.yml/badge.svg)](https://github.com/mihtus-hue/junqi/actions/workflows/tests.yml)

[**▶ Play in the browser**](https://mihtus-hue.github.io/junqi/?lang=en) · [Download](../../releases/latest) · [По-русски](README.md)

<img src="preview.png" width="760" alt="Board: your pieces are open, the opponent's are hidden behind shields">

</div>

## What it is

Junqi (军棋) is a Chinese board game: a 5×12 board, 25 pieces per side — from field marshal down to
engineer, plus flag, mines and bombs. In the default Closed mode you never learn the opponent's ranks —
only that a piece is gone.

Three modes in one project:

- **Offline** — a single `junqi.html`, opens with a double click: four computer levels, hidden pieces,
  three game modes (Open, Semi-open, Closed), animations, game review.
- **Two players, one device** — the same file: step-by-step setup, an opaque curtain when the device
  changes hands, and a replay of the opponent's last move.
- **Online** — `server.js` on Node.js with zero dependencies: rooms by code and link, authoritative
  server, reconnect, move timer, rematch, SQLite archive.

The site's home page (`index.html`) is the Game Shelf hub: a Junqi card with single-player, online
and hotseat entries, plus a shelf for future board games.

## Quick start

### Play without installing

Download [junqi.html](../../releases/latest) and open it — no internet needed. Or
[play in the browser](https://mihtus-hue.github.io/junqi/?lang=en) from the Game Shelf home page
(GitHub Pages). Single-player and hotseat work there; online play needs a running `server.js`.

### Run the server

```bash
git clone https://github.com/mihtus-hue/junqi.git /opt/junqi
cd /opt/junqi && node server.js          # check: http://localhost:8080
sudo cp deploy/junqi.service /etc/systemd/system/ && sudo systemctl enable --now junqi
```

Only Node.js 22.5+ is required (for SQLite persistence; the game works without it).
Full guide — [docs/server.en.md](docs/server.en.md): systemd, nginx, HTTPS, Docker, updates, backup.

## Features

| | |
|---|---|
| **Rules** | 5×12 board with 3:2 cells (5:8 ratio), 25 rectangular pieces, camps, HQs, railways, only engineers may turn, rank-based combat |
| **Hidden information** | enemy pieces are shields; Semi-open reveals dead pieces and triggered mines, Closed reveals nothing; `≥N` badges as battle memory |
| **Game mode** | Open, Semi-open (losses revealed) and Closed (default: ranks stay hidden even after clashes) |
| **Commander loss** | reveals that side's flag: the opponent sees the HQ and the flag itself; mutual commander deaths reveal both |
| **Computer** | four levels (up to 6 plies plus quiescence), honest search without peeking, runs in a Web Worker |
| **Hint** | a suggested move from the AI using only your public view — no hidden pieces revealed |
| **Resume** | an unfinished game is saved and restored after a reload |
| **Updates** | the PWA notices a new version and offers to update without losing the game |
| **Setups** | 16 options: 14 schemes plus "varied" and "like last time"; save your own and share codes |
| **Hotseat** | step-by-step setup, opaque curtain, replay of the opponent's move after the hand-off |
| **Online** | rooms by code and link, server-side validation, move timer, reconnect, resign, rematch, SQLite archive, board rotation for blue |
| **Interface** | light theme (light bamboo, paper and wood) and dark theme (matte brass, green felt), A–E / 1–12 coordinates around the board, piece backs in the same material with an embossed shield, game review, animation speed, Russian, English and Chinese |
| **Piece marks** | numbers, symbols or Chinese characters 司令 — independent of the interface language |
| **Invitation** | link and QR code of the room — a friend opens it on a phone and takes blue |
| **Offline** | one file, no installation; over http(s) it is a PWA with manifest and cache |

In an online game blue sees their own pieces at the bottom by default: the board is rotated
180°, while A–E / 1–12 stay global coordinates. The "Red at the bottom" button restores the
fixed view; the choice is stored in the browser. Solo and hotseat orientation is unchanged.

## Rules in brief

- Move one square along a road; diagonal only through a camp. Only three columns (A, C, E) cross the middle.
- Along a railway: any distance in a straight line; only the engineer may turn.
- A piece in a camp cannot be attacked; a piece that entered an HQ never moves again.
- Higher rank takes lower; equal ranks both die; a bomb dies with any piece; only the engineer clears a mine.
- Victory: capture the flag, or the opponent has no moves.
- Losing the commander reveals its flag to the opponent, even in Closed; mutual commander deaths reveal both flags.

Details — [docs/rules.md](docs/rules.md) (Russian).

## The computer opponent

The AI **does not peek**: it gets the same view as a human — its own pieces in full, the
opponent's closed — plus public move history (which piece moved, which one turned on a rail,
hence an engineer). Unknown pieces are reconstructed as plausible worlds (PIMC); each world is
searched with quiescence, a transposition table and progressive deepening, and the move is
chosen with a risk adjustment (CVaR), not only by the mean.

| Level | What it does | Time per move |
|---|---|---|
| beginner | depth 1, one world, 30% deliberate mistakes | up to 60 ms |
| medium | depth 2, three worlds, quiescence 1, 12% mistakes | up to 120 ms |
| hard | up to 3 plies, three worlds, quiescence 1, risk-aware, 3% mistakes | up to 350 ms |
| expert | up to 6 plies, four worlds, quiescence 1, larger budget, no deliberate mistakes | up to 600 ms |

The search runs in a Web Worker, so the interface stays responsive even on expert. Strength is
measured by matches against the frozen 3.6.0 version (`tests/bench/match.mjs`); results are in
Details and the measurement method — [docs/ai.md](docs/ai.md) (Russian).

## Screenshots

Game Shelf home page:

<img src="preview-hub.png" width="760" alt="Home page: a Junqi card with single-player and online buttons and a shelf for future board games">

| Dark theme | Light theme | Online game |
|---|---|---|
| ![Dark theme](preview.png) | ![Light theme](preview-light.png) | ![Online game](preview-online.png) |

On a phone the whole board fits the screen together with the main buttons: its size is derived
from the available height, the panel sits below the board in portrait and beside it in landscape.
Cells stay finger-sized (at least 34 px) and buttons are at least 38 px.

The interface is available in Russian and English — use the EN/RU button or the `?lang=en` link;
the choice is remembered.

<img src="docs/english.png" width="480" alt="English interface">

Simplified Chinese is available too — use the switcher or `?lang=zh-CN`; piece marks can show
numbers, symbols or Chinese characters independently of the interface language.

<img src="docs/zh-desktop.png" width="480" alt="Chinese interface with Chinese piece characters">

## Tests

```bash
node tests/run-all.mjs           # headless suite: build, rules, AI, properties, QR, server, storage
node tests/solo.test.mjs         # 88 checks: solo and hotseat game in a real browser
node tests/browser.test.mjs      # 20 checks: online game in a browser
node tests/hub.test.mjs          # 43 checks: home page and /, /app.html, /junqi.html routes
node tests/hub.browser.test.mjs  # 38 checks: languages, theme, links, mode from URL, mobile layout
node tests/mobile.test.mjs       # 100 checks: board fits at 6 resolutions, touch, notations
node tests/pwa.test.mjs          # 47 checks: network-first, update banner, offline reload, empty HTML recovery
node tests/i18n.test.mjs         # 37 checks: Russian and English UI and game modes
node tests/online-ui.test.mjs    # 118 checks: QR, languages, coordinates, mobile layout and accessibility
node tests/orientation.test.mjs  # 40 checks: blue board rotation, clicks, coordinates, persistence
node tests/theme.test.mjs        # 34 checks: coordinate frame, B5 backs, theme materials, numerals with the thin line
node tests/trail.test.mjs        # 10 checks: last-move trail and clearing on undo
node tests/zh.test.mjs           # 36 checks: Chinese UI, game modes, three notations, mobile layout
node tests/ai-worker.test.mjs    # 21 checks: AI in a Web Worker, level locked, stale tasks cancelled
node tests/save.test.mjs         # 32 checks: saving the game, its mode and flag reveal
node tests/flag.test.mjs         # 15 checks: commander death reveals the flag in the UI
node tests/hint.test.mjs         # 20 checks: hints without revealing hidden pieces
node tests/a11y.test.mjs         # 18 checks: roles, labels, keyboard
node tests/security.test.mjs     # 38 checks: server limits, Origin, HSTS
```

CI runs the headless and browser suites on every push to `main` and on pull requests.

## Files

| File | What it is |
|---|---|
| [engine.js](engine.js) | rules: board, moves with routes, combat, masked views |
| [ai.js](ai.js) | honest AI: evaluation, search, belief sampling, levels |
| [glyphs.js](glyphs.js) | rank insignia and piece pictograms |
| [i18n.js](i18n.js) | Russian, English and Chinese UI helpers |
| [junqi.html](junqi.html) | the offline game in one file (generated by the build) |
| [server.js](server.js) | HTTP static + WebSocket server: rooms, arbitration, timers, reconnect |
| [store.js](store.js) | SQLite persistence for active rooms and the archive |
| [app.html](app.html), [app.js](app.js) | online client: lobby, board, hidden pieces, log, rematch, QR |
| [qr.js](qr.js) | compact QR generator for invitation links |
| [index.html](index.html) | Game Shelf home page: Junqi modes and a shelf for future games |
| [hub.css](hub.css), [hub.js](hub.js) | home page styles, themes, languages and transitions |
| [hub-board-bamboo.png](hub-board-bamboo.png), [hub-board-brass.png](hub-board-brass.png) | board covers for the dark and light themes |
| [docs/](docs/) | server setup, AI internals, rules (Russian) |
| [deploy/](deploy/), [Dockerfile](Dockerfile) | systemd unit, nginx config, container |

## Limitations

- The AI is honest but not a grandmaster: 4 plies, no long-term plans.
- Review shows positions and the log, without automatic blunder analysis.
- Horizontal scaling (several processes on one database) is not supported.
- No spectators, chat or ratings; 四国军棋 (four players) is not implemented.

## License

MIT — see [LICENSE](LICENSE).
