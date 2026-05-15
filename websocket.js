'use strict';

/**
 * WebSocket 实时模式：通过 twitterapi.io WebSocket 接收推文推送
 *
 * 注意：需要订阅 twitterapi.io streaming 产品（$29/月起）
 *   https://twitterapi.io/twitter-stream
 *
 * 连接地址: wss://ws.twitterapi.io/twitter/tweet/websocket
 * 认证: x-api-key header
 * 每个 API key 只允许一个活跃连接（1008 = Already Connected）
 */

const WebSocket = require('ws');
const config = require('./config');

const WS_URL = 'wss://ws.twitterapi.io/twitter/tweet/websocket';
const MONITOR_URL = 'https://api.twitterapi.io/oapi/x_user_stream/add_user_to_monitor_tweet';

const RECONNECT_DELAY_MS = 5_000;
const RECONNECT_DELAY_1008_MS = 90_000;  // Already Connected
const RECONNECT_DELAY_403_MS  = 60_000;  // 403 冷却，服务端有短暂封锁期

function log(msg) {
  console.log(`[${new Date().toISOString()}] [websocket] ${msg}`);
}

async function registerMonitor(apiKey) {
  for (const account of config.ACCOUNTS) {
    try {
      const res = await fetch(MONITOR_URL, {
        method: 'POST',
        headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ x_user_name: account.username }),
      });
      const data = await res.json();
      log(`监控注册 @${account.username}: ${data.status ?? JSON.stringify(data)}`);
    } catch (err) {
      log(`监控注册 @${account.username} 失败（非致命）: ${err.message}`);
    }
  }
}

const MONITORED_USERNAMES = new Set(config.ACCOUNTS.map(a => a.username.toLowerCase()));

function handleTweetObj(tweet, onTweet) {
  if (!tweet) return;
  const id = tweet.id ?? tweet.tweet_id;
  const text = tweet.text ?? tweet.full_text ?? '';
  const createdAt = tweet.created_at ?? tweet.createdAt ?? new Date().toISOString();
  const authorName = (tweet.author?.userName ?? tweet.author?.username ?? '').toLowerCase();
  if (!id || !text) return;
  // 只处理监控列表中的账号
  if (authorName && !MONITORED_USERNAMES.has(authorName)) return;
  // 跳过回复
  if (text.trimStart().startsWith('@')) return;
  onTweet({ id, text, created_at: createdAt, author: authorName });
}

/**
 * 启动 WebSocket 实时模式
 * @param {Function} onTweet
 * @returns {{ close: Function, isConnected: Function }}
 */
function startWebSocketClient(onTweet) {
  const apiKey = process.env.TWITTERAPI_IO_KEY;
  if (!apiKey) return null;

  let stopped = false;
  let connected = false;
  let reconnectTimer = null;
  let wsInstance = null;

  function connect() {
    if (stopped) return;
    const ws = new WebSocket(WS_URL, { headers: { 'x-api-key': apiKey } });
    wsInstance = ws;

    ws.on('open', async () => {
      log('连接已建立，注册用户监控...');
      connected = true;
      await registerMonitor(apiKey);
    });

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      switch (msg.event_type) {
        case 'connected': log('✅ 已就绪（延迟 < 1s）'); break;
        case 'ping': break;
        case 'fast_tweet': handleTweetObj(msg.tweet, onTweet); break;
        case 'tweet':
          for (const t of (msg.tweets ?? [])) handleTweetObj(t, onTweet);
          break;
      }
    });

    ws.on('close', (code) => {
      connected = false;
      wsInstance = null;
      if (stopped) return;
      let delay = RECONNECT_DELAY_MS;
      if (code === 1008) delay = RECONNECT_DELAY_1008_MS;
      log(`连接断开 (code=${code})，${delay / 1000}s 后重连...`);
      reconnectTimer = setTimeout(connect, delay);
    });

    ws.on('unexpected-response', (req, res) => {
      // 403 时增加冷却时间再重连
      const status = res.statusCode;
      connected = false;
      wsInstance = null;
      if (stopped) return;
      const delay = status === 403 ? RECONNECT_DELAY_403_MS : RECONNECT_DELAY_MS;
      log(`连接被拒绝 (HTTP ${status})，${delay / 1000}s 后重连...`);
      reconnectTimer = setTimeout(connect, delay);
    });

    ws.on('error', (err) => {
      // 忽略伴随 unexpected-response 产生的次生 error 事件
    });
  }

  connect();

  return {
    isConnected: () => connected,
    close() {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsInstance) wsInstance.close();
    },
  };
}

module.exports = { startWebSocketClient };
