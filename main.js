'use strict';
require('dotenv').config();

/**
 * Elon/CZ Pump Bot
 *
 * 监控账号：elonmusk（pump.fun/Solana）、cz_binance（four.meme/BSC）
 *
 * 运行模式（自动选择）：
 *   1. 设置了 NGROK_AUTHTOKEN + NGROK_DOMAIN → Webhook 实时模式
 *   2. 默认 → WebSocket 实时模式（断线自动重连）
 *
 * Usage:
 *   node main.js            # 实盘
 *   node main.js --dry-run  # 模拟
 */

const config = require('./config');
const db = require('./db');
const { fetchNewTweets } = require('./twitter');
const { analyzeTweet } = require('./analyzer');
const { findPumpTokens } = require('./token_finder');
const { processSignal } = require('./trader');
const { monitorPositions } = require('./monitor');
const { startWebhookServer } = require('./webhook');
const { startWebSocketClient } = require('./websocket');

const DRY_RUN = process.argv.includes('--dry-run');

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

// ── 根据 author 找对应账号配置 ────────────────────────────────────

function getAccount(authorName) {
  const name = (authorName ?? '').toLowerCase();
  return config.ACCOUNTS.find(a => a.username.toLowerCase() === name)
    ?? config.ACCOUNTS[0];
}

// ── 核心：处理单条推文 ────────────────────────────────────────────

async function processTweet(tweet) {
  if (db.hasSeen(tweet.id)) return;
  db.markSeen(tweet.id, tweet.text, tweet.created_at);

  const account = getAccount(tweet.author);
  log(`[@${account.username}] 新推文: "${tweet.text.slice(0, 80)}"`);

  const analysis = analyzeTweet(tweet.text);
  log(`[@${account.username}] 关键词: [${analysis.keywords.join(', ')}]`);
  if (!analysis.relevant) { log('跳过 — 无有效关键词'); return; }

  const tokens = await findPumpTokens(analysis.keywords, tweet.created_at, account);
  log(`[@${account.username}] 找到 ${tokens.length} 个 ${account.platform} 代币（推文后创建，市值<$${config.MAX_MARKET_CAP_USD / 1000}k，持仓地址>${account.minHolders}）`);
  if (!tokens.length) { log('跳过 — 无匹配代币'); return; }

  const token = tokens[0];
  log(`[@${account.username}] 最优代币: ${token.symbol} | 市值=$${token.marketCap.toFixed(0)} | 持仓=${token.holders}${token.topicName ? ' | 话题: '+token.topicName : ''} | 创建于推文后${token.ageSeconds}s`);

  await processSignal({
    tweetId: tweet.id,
    tweetText: tweet.text,
    keywords: analysis.keywords,
    token: { ...token },
  }, DRY_RUN);
}

// ── 轮询（兜底，不应该被用到） ────────────────────────────────────

async function poll(sinceIds) {
  const tweets = await fetchNewTweets(sinceIds);
  if (tweets.length) log(`检测到 ${tweets.length} 条新推文`);
  for (const tweet of tweets) {
    try { await processTweet(tweet); }
    catch (err) { console.error(`[poll] 处理出错: ${err.message}`); }
  }
  // 更新 sinceId
  for (const tweet of tweets) {
    const username = tweet.author;
    if (!sinceIds[username] || BigInt(tweet.id) > BigInt(sinceIds[username])) {
      sinceIds[username] = tweet.id;
    }
  }
}

// ── 主流程 ────────────────────────────────────────────────────────

async function main() {
  log(`=== Pump Bot 启动 (${DRY_RUN ? 'DRY-RUN' : 'LIVE'}) ===`);
  log(`监控账号: ${config.ACCOUNTS.map(a => `@${a.username}→${a.platform}`).join(' | ')}`);
  log(`配置: 每笔=$${config.TRADE_AMOUNT_USD} | 最大仓位=${config.MAX_POSITIONS} | 市值上限=$${config.MAX_MARKET_CAP_USD / 1000}k`);
  log(`止盈: ${config.TAKE_PROFIT_LEVELS.map(l => `+${l.gainPct}%→卖${l.sellPct}%`).join(' | ')}`);

  if (!process.env.TWITTERAPI_IO_KEY) {
    console.error('ERROR: 请在 .env 中设置 TWITTERAPI_IO_KEY'); process.exit(1);
  }

  const onTweet = async (tweet) => {
    try { await processTweet(tweet); }
    catch (err) { console.error(`[main] 处理推文出错: ${err.message}`); }
  };

  // 初始化：拉取历史推文标记已读，避免重启后误买
  const sinceIds = {};
  try {
    const tweets = await fetchNewTweets({});
    for (const t of tweets) {
      db.markSeen(t.id, t.text, t.created_at);
      const u = t.author;
      if (!sinceIds[u] || BigInt(t.id) > BigInt(sinceIds[u])) sinceIds[u] = t.id;
    }
    log(`初始化完成，跳过 ${tweets.length} 条历史推文`);
  } catch (err) {
    log(`初始化警告（不影响运行）: ${err.message}`);
  }

  // 模式选择
  // 1. Webhook 模式（需配置 ngrok）
  const webhookServer = await startWebhookServer(onTweet);
  if (webhookServer) {
    log('✅ Webhook 实时模式已启动');
  } else {
    // 2. WebSocket 实时模式（默认）
    log('⚡ WebSocket 实时模式启动中...');
    startWebSocketClient(onTweet);
  }

  // 持仓监控
  setInterval(async () => {
    try { await monitorPositions(DRY_RUN); }
    catch (err) { console.error('[monitor] 错误:', err.message); }
  }, config.MONITOR_INTERVAL_MS);
}

main().catch(err => {
  console.error('致命错误:', err);
  process.exit(1);
});
