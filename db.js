'use strict';

const Database = require('better-sqlite3');
const config = require('./config');

let db;

function getDb() {
  if (!db) {
    db = new Database(config.DB_PATH);
    db.pragma('journal_mode = WAL');
    initSchema();
  }
  return db;
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS seen_tweets (
      tweet_id   TEXT PRIMARY KEY,
      text       TEXT,
      created_at TEXT,
      processed_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS trades (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      tweet_id     TEXT,
      tweet_text   TEXT,
      keywords     TEXT,
      token_address TEXT,
      token_symbol  TEXT,
      chain_id      TEXT,
      amount_usd    REAL,
      status        TEXT,
      baw_output    TEXT,
      created_at    TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS positions (
      token_address    TEXT PRIMARY KEY,
      token_symbol     TEXT,
      chain_id         TEXT,
      amount_usd       REAL,
      entry_price      REAL,          -- 入场价 USD/token
      current_quantity TEXT,          -- 当前持仓数量（字符串保精度）
      tp_levels_hit    TEXT DEFAULT '[]', -- 已触发的止盈档位 JSON 数组
      opened_at        TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS take_profits (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      token_address TEXT,
      token_symbol  TEXT,
      gain_pct      REAL,
      sell_pct      REAL,
      sell_quantity TEXT,
      order_id      TEXT,
      status        TEXT,
      created_at    TEXT DEFAULT (datetime('now'))
    );
  `);
}

// ── 已见推文 ──────────────────────────────────────────────────────
function hasSeen(tweetId) {
  return !!getDb().prepare('SELECT 1 FROM seen_tweets WHERE tweet_id = ?').get(tweetId);
}

function markSeen(tweetId, text, createdAt) {
  getDb().prepare(
    'INSERT OR IGNORE INTO seen_tweets (tweet_id, text, created_at) VALUES (?, ?, ?)'
  ).run(tweetId, text, createdAt);
}

function getLastSeenId() {
  // 用 CAST 比较数字大小，snowflake ID 越大越新
  const row = getDb().prepare(
    'SELECT tweet_id FROM seen_tweets ORDER BY CAST(tweet_id AS INTEGER) DESC LIMIT 1'
  ).get();
  return row ? row.tweet_id : null;
}

// ── 仓位管理 ──────────────────────────────────────────────────────
function countOpenPositions() {
  return getDb().prepare('SELECT COUNT(*) as cnt FROM positions').get().cnt;
}

function openPosition({ tokenAddress, tokenSymbol, chainId, amountUsd, entryPrice, quantity }) {
  getDb().prepare(`
    INSERT OR REPLACE INTO positions
      (token_address, token_symbol, chain_id, amount_usd, entry_price, current_quantity, tp_levels_hit)
    VALUES (?, ?, ?, ?, ?, ?, '[]')
  `).run(tokenAddress, tokenSymbol, chainId, amountUsd, entryPrice, String(quantity));
}

function getOpenPositions() {
  return getDb().prepare('SELECT * FROM positions').all().map(p => ({
    ...p,
    tp_levels_hit: JSON.parse(p.tp_levels_hit || '[]'),
    current_quantity: parseFloat(p.current_quantity),
    entry_price: parseFloat(p.entry_price),
  }));
}

function updateQuantity(tokenAddress, newQuantity) {
  getDb().prepare(
    'UPDATE positions SET current_quantity = ? WHERE token_address = ?'
  ).run(String(newQuantity), tokenAddress);
}

function markTpLevel(tokenAddress, gainPct) {
  const row = getDb().prepare('SELECT tp_levels_hit FROM positions WHERE token_address = ?').get(tokenAddress);
  if (!row) return;
  const levels = JSON.parse(row.tp_levels_hit || '[]');
  if (!levels.includes(gainPct)) {
    levels.push(gainPct);
    getDb().prepare('UPDATE positions SET tp_levels_hit = ? WHERE token_address = ?')
      .run(JSON.stringify(levels), tokenAddress);
  }
}

function closePosition(tokenAddress) {
  getDb().prepare('DELETE FROM positions WHERE token_address = ?').run(tokenAddress);
}

// ── 交易记录 ──────────────────────────────────────────────────────
function logTrade({ tweetId, tweetText, keywords, tokenAddress, tokenSymbol, chainId, amountUsd, status, bawOutput }) {
  getDb().prepare(`
    INSERT INTO trades (tweet_id, tweet_text, keywords, token_address, token_symbol, chain_id, amount_usd, status, baw_output)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(tweetId, tweetText, JSON.stringify(keywords), tokenAddress, tokenSymbol, chainId, amountUsd, status, bawOutput);
}

function logTakeProfit({ tokenAddress, tokenSymbol, gainPct, sellPct, sellQuantity, orderId, status }) {
  getDb().prepare(`
    INSERT INTO take_profits (token_address, token_symbol, gain_pct, sell_pct, sell_quantity, order_id, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(tokenAddress, tokenSymbol, gainPct, sellPct, String(sellQuantity), orderId, status);
}

module.exports = {
  hasSeen, markSeen, getLastSeenId,
  countOpenPositions, openPosition, getOpenPositions,
  updateQuantity, markTpLevel, closePosition,
  logTrade, logTakeProfit,
};
