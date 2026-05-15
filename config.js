'use strict';

const path = require('path');
const os = require('os');

// 每个监控账号的配置
const ACCOUNTS = [
  {
    username: 'elonmusk',
    platform: 'pump.fun',
    chainId: 'CT_501',   // Solana
    minLiquidityUsd: 5000,
    minHolders: 10,
  },
  {
    username: 'cz_binance',
    platform: 'four.meme',
    chainId: '56',       // BSC
    minLiquidityUsd: 1000,
    minHolders: 3,
  },
];

module.exports = {
  ACCOUNTS,

  // 兼容旧代码（单账号引用）
  TWITTER_USERNAME: ACCOUNTS[0].username,
  CHAIN_ID: ACCOUNTS[0].chainId,

  // Trade parameters
  TRADE_AMOUNT_USD: 10,
  MAX_POSITIONS: 5,
  MAX_MARKET_CAP_USD: 100_000,

  // 订单确认
  ORDER_POLL_INTERVAL_MS: 3_000,
  ORDER_TIMEOUT_MS: 90_000,

  // 监控间隔
  MONITOR_INTERVAL_MS: 30_000,
  POLL_INTERVAL_MS: 60 * 1000,

  // 阶梯止盈
  TAKE_PROFIT_LEVELS: [
    { gainPct: 100,  sellPct: 20 },
    { gainPct: 200,  sellPct: 15 },
    { gainPct: 400,  sellPct: 25 },
    { gainPct: 700,  sellPct: 30 },
    { gainPct: 1200, sellPct: 40 },
  ],

  // Paths
  AGENTCASH_WALLET: path.join(os.homedir(), '.agentcash', 'wallet.json'),
  DB_PATH: path.join(__dirname, 'bot.db'),

  // APIs
  MEME_RUSH_TOPIC_URL: 'https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/market/token/social-rush/rank/list',
  MEME_RUSH_TOKEN_URL: 'https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/market/token/pulse/rank/list',

  CLAUDE_MODEL: 'claude-haiku-4-5-20251001',
};
