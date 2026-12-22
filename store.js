// 军棋 · Цзюньци — хранилище партий в SQLite.
// Использует встроенный модуль node:sqlite (Node 22.5+), поэтому внешних зависимостей нет.
//
// Хранится два вида данных:
//   1) активные комнаты — чтобы перезапуск сервера не убивал идущие партии;
//   2) архив завершённых партий — журнал и финальная позиция для разбора.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// node:sqlite появился в Node 22.5 и не требует внешних пакетов.
// Загружаем его мягко: на старом Node сервер поднимется без сохранения партий.
const require = createRequire(import.meta.url);
let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch { DatabaseSync = null; }

export const sqliteAvailable = () => !!DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS rooms (
  code       TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  status     TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'hidden',
  state      TEXT,
  revealed   TEXT NOT NULL,
  log        TEXT NOT NULL,
  seq        INTEGER NOT NULL DEFAULT 0,
  winner     TEXT,
  reason     TEXT,
  rematch    TEXT NOT NULL,
  last_move  TEXT,
  deadline   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS players (
  room  TEXT NOT NULL,
  side  TEXT NOT NULL,
  token TEXT NOT NULL,
  name  TEXT NOT NULL,
  PRIMARY KEY (room, side)
);

CREATE INDEX IF NOT EXISTS players_token ON players(token);

CREATE TABLE IF NOT EXISTS games (
  code        TEXT PRIMARY KEY,
  finished_at INTEGER NOT NULL,
  winner      TEXT NOT NULL,
  reason      TEXT NOT NULL,
  red_name    TEXT,
  blue_name   TEXT,
  moves       INTEGER NOT NULL,
  log         TEXT NOT NULL,
  state       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS games_finished ON games(finished_at DESC);
`;

const json = v => (v === null || v === undefined ? null : JSON.stringify(v));
const parse = (text, fallback) => {
  if (!text) return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
};

export function openStore(file) {
  if (!DatabaseSync) throw new Error('node:sqlite недоступен — нужен Node.js 22.5 или новее');
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA);
  // Старые активные комнаты играли в «Полуоткрытую»; после миграции они
  // сохраняют этот режим, а новые комнаты получают выбранный при создании
  // (по умолчанию — «Закрытая»).
  const roomColumns = db.prepare('PRAGMA table_info(rooms)').all();
  if (!roomColumns.some(c => c.name === 'visibility')) {
    db.exec("ALTER TABLE rooms ADD COLUMN visibility TEXT NOT NULL DEFAULT 'hidden'");
  }

  const tx = fn => {
    db.exec('BEGIN');
    try { fn(); db.exec('COMMIT'); } catch (err) { try { db.exec('ROLLBACK'); } catch { /* уже откатили */ } throw err; }
  };

  const upsertRoom = db.prepare(`
    INSERT INTO rooms (code, created_at, updated_at, status, visibility, state, revealed, log, seq, winner, reason, rematch, last_move, deadline)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET
      updated_at = excluded.updated_at,
      status = excluded.status,
      visibility = excluded.visibility,
      state = excluded.state,
      revealed = excluded.revealed,
      log = excluded.log,
      seq = excluded.seq,
      winner = excluded.winner,
      reason = excluded.reason,
      rematch = excluded.rematch,
      last_move = excluded.last_move,
      deadline = excluded.deadline
  `);
  const deletePlayers = db.prepare('DELETE FROM players WHERE room = ?');
  const insertPlayer = db.prepare('INSERT INTO players (room, side, token, name) VALUES (?, ?, ?, ?)');
  const deleteRoomRow = db.prepare('DELETE FROM rooms WHERE code = ?');
  const deleteRoomPlayers = db.prepare('DELETE FROM players WHERE room = ?');
  const selectRooms = db.prepare('SELECT * FROM rooms WHERE updated_at >= ? AND status != ? ORDER BY updated_at DESC');
  const selectPlayers = db.prepare('SELECT side, token, name FROM players WHERE room = ?');
  const upsertGame = db.prepare(`
    INSERT INTO games (code, finished_at, winner, reason, red_name, blue_name, moves, log, state)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET
      finished_at = excluded.finished_at,
      winner = excluded.winner,
      reason = excluded.reason,
      moves = excluded.moves,
      log = excluded.log,
      state = excluded.state
  `);
  const selectGames = db.prepare(`
    SELECT code, finished_at, winner, reason, red_name, blue_name, moves
    FROM games ORDER BY finished_at DESC LIMIT ?
  `);
  const selectGame = db.prepare('SELECT * FROM games WHERE code = ?');

  return {
    // Сохраняет комнату целиком: состояние, вскрытые фигуры, журнал, игроков.
    saveRoom(room) {
      if (!room) return;
      tx(() => {
        upsertRoom.run(
          room.code,
          room.createdAt,
          Date.now(),
          room.status,
          room.visibility || 'referee',
          json(room.state),
          json([...room.revealed]),
          json(room.log),
          room.seq,
          room.winner,
          room.reason,
          json(room.rematch),
          json(room.lastMove),
          room.deadline || 0,
        );
        deletePlayers.run(room.code);
        for (const side of ['red', 'blue']) {
          const p = room.players[side];
          if (p) insertPlayer.run(room.code, side, p.token, p.name);
        }
      });
    },

    deleteRoom(code) {
      tx(() => {
        deleteRoomRow.run(code);
        deleteRoomPlayers.run(code);
      });
    },

    // Возвращает комнаты, изменённые после cutoff (по умолчанию — за последние 7 суток).
    loadRooms(cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000) {
      const rows = selectRooms.all(cutoff, 'over');
      return rows.map(row => ({
        code: row.code,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        status: row.status,
        visibility: row.visibility || 'hidden',
        state: parse(row.state, null),
        revealed: parse(row.revealed, []),
        log: parse(row.log, []),
        seq: row.seq,
        winner: row.winner,
        reason: row.reason,
        rematch: parse(row.rematch, { red: false, blue: false }),
        lastMove: parse(row.last_move, null),
        deadline: row.deadline,
        players: selectPlayers.all(row.code).map(p => ({ side: p.side, token: p.token, name: p.name })),
      }));
    },

    archiveGame(game) {
      if (!game) return;
      upsertGame.run(
        game.code,
        game.finishedAt,
        game.winner,
        game.reason,
        game.redName || null,
        game.blueName || null,
        game.moves,
        json(game.log),
        json(game.state),
      );
    },

    listGames(limit = 20) {
      return selectGames.all(Math.max(1, Math.min(100, limit))).map(r => ({
        code: r.code,
        finishedAt: r.finished_at,
        winner: r.winner,
        reason: r.reason,
        red: r.red_name,
        blue: r.blue_name,
        moves: r.moves,
      }));
    },

    getGame(code) {
      const r = selectGame.get(code);
      if (!r) return null;
      return {
        code: r.code,
        finishedAt: r.finished_at,
        winner: r.winner,
        reason: r.reason,
        red: r.red_name,
        blue: r.blue_name,
        moves: r.moves,
        log: parse(r.log, []),
        state: parse(r.state, null),
      };
    },

    close() {
      try { db.close(); } catch { /* уже закрыта */ }
    },
  };
}
