'use strict';

const config = require('./config');

const HEADERS = { 'Content-Type': 'application/json', 'Accept-Encoding': 'identity' };

function parseTweetTime(createdAt) {
  if (!createdAt) return 0;
  const ms = Date.parse(createdAt);
  return isNaN(ms) ? 0 : ms;
}

// ── pump.fun（Solana）：Meme Rush Pulse API ───────────────────────

async function getPumpFunTokens(account, keywords, tweetTimeMs) {
  const results = new Map();

  for (const rankType of [10, 20]) {
    const body = {
      chainId: account.chainId,
      rankType,
      limit: 100,
      keywords: keywords.slice(0, 5),
      liquidityMin: String(account.minLiquidityUsd),
      marketCapMax: String(config.MAX_MARKET_CAP_USD),
      excludeDevWashTrading: 1,
      holdersMin: account.minHolders,
    };

    try {
      const res = await fetch(config.MEME_RUSH_TOKEN_URL, {
        method: 'POST', headers: HEADERS, body: JSON.stringify(body),
      });
      if (!res.ok) continue;

      const data = await res.json();
      const tokens = data?.data?.tokens ?? (Array.isArray(data?.data) ? data.data : []);

      for (const t of tokens) {
        const addr = t.contractAddress;
        if (!addr || results.has(addr)) continue;
        if (tweetTimeMs > 0 && t.createTime < tweetTimeMs) continue;
        if ((t.holders ?? 0) < account.minHolders) continue;

        const marketCap = parseFloat(t.marketCap ?? 0);
        const liquidity = parseFloat(t.liquidity ?? 0);
        if (marketCap > config.MAX_MARKET_CAP_USD) continue;
        if (liquidity < account.minLiquidityUsd) continue;

        results.set(addr, {
          address: addr,
          symbol: t.symbol ?? 'UNKNOWN',
          chainId: account.chainId,
          marketCap,
          liquidity,
          holders: t.holders ?? 0,
          price: parseFloat(t.price ?? 0),
          stage: rankType === 10 ? 'new' : 'finalizing',
          createTime: t.createTime,
          ageSeconds: tweetTimeMs > 0 ? Math.round((t.createTime - tweetTimeMs) / 1000) : null,
        });
      }
    } catch (err) {
      console.error(`[token_finder] pump.fun error (rankType=${rankType}):`, err.message);
    }
  }

  return Array.from(results.values()).sort((a, b) => b.liquidity - a.liquidity);
}

// ── four.meme（BSC）：Topic Rush API ─────────────────────────────

async function getFourMemeTokens(account, keywords, tweetTimeMs) {
  const results = new Map();

  // rankType: 10=Latest, 20=Rising, 30=Viral
  // bonding curve 阶段竞争太激烈，重点覆盖已迁移到 DEX 的代币
  // 每个 rankType 都搜关键词话题 + 兜底最新话题
  const rankTypes = [10, 20, 30];
  const keywordSearches = keywords.slice(0, 3);

  for (const rankType of rankTypes) {
    const searchList = [...keywordSearches.map(k => ({ keyword: k })), { keyword: '' }];

    for (const { keyword } of searchList) {
      const params = new URLSearchParams({
        chainId: account.chainId,
        rankType,
        sort: rankType === 30 ? 30 : 10,  // Viral 按 viral time，其他按 create time
        asc: false,
      });
      if (keyword) params.set('keywords', keyword);

      try {
        const res = await fetch(`${config.MEME_RUSH_TOPIC_URL}?${params}`, {
          headers: { 'Accept-Encoding': 'identity' },
        });
        if (!res.ok) continue;

        const data = await res.json();
        const topics = Array.isArray(data?.data) ? data.data : [];

        for (const topic of topics) {
          const topicName = (topic.name?.topicNameEn ?? '').toLowerCase();

          for (const t of (topic.tokenList ?? [])) {
            if (t.protocol !== 2001) continue;
            if (results.has(t.contractAddress)) continue;
            if (tweetTimeMs > 0 && t.createTime < tweetTimeMs) continue;

            const marketCap = parseFloat(t.marketCap ?? 0);
            const holders = t.holders ?? 0;
            if (marketCap > config.MAX_MARKET_CAP_USD) continue;
            if (holders < account.minHolders) continue;

            // 关键词匹配：token symbol 或话题名包含任一关键词
            const symbolLower = (t.symbol ?? '').toLowerCase();
            const matched = !keyword || keywords.some(k =>
              symbolLower.includes(k) || topicName.includes(k)
            );
            if (!matched) continue;

            const liquidity = parseFloat(t.liquidity ?? 0);
            if (liquidity < account.minLiquidityUsd) continue;

            results.set(t.contractAddress, {
              address: t.contractAddress,
              symbol: t.symbol ?? 'UNKNOWN',
              chainId: account.chainId,
              marketCap,
              liquidity,
              holders,
              price: 0,
              stage: t.migrateStatus === 1 ? 'migrated' : (t.internal === 1 ? 'bonding' : 'dex'),
              createTime: t.createTime,
              ageSeconds: tweetTimeMs > 0 ? Math.round((t.createTime - tweetTimeMs) / 1000) : null,
              topicName: topic.name?.topicNameEn,
            });
        }
      }
      } catch (err) {
        console.error(`[token_finder] four.meme error (rankType=${rankType} keyword=${keyword}):`, err.message);
      }
    }
  }

  return Array.from(results.values()).sort((a, b) => b.liquidity - a.liquidity);
}

// ── 主入口 ────────────────────────────────────────────────────────

/**
 * @param {string[]} keywords
 * @param {string}   tweetCreatedAt
 * @param {object}   account  config.ACCOUNTS 中的一项
 */
async function findPumpTokens(keywords, tweetCreatedAt, account) {
  if (!keywords.length) return [];
  const tweetTimeMs = parseTweetTime(tweetCreatedAt);

  // 兼容旧调用（无 account 参数）
  if (!account) account = config.ACCOUNTS[0];

  if (account.platform === 'four.meme') {
    return getFourMemeTokens(account, keywords, tweetTimeMs);
  }
  return getPumpFunTokens(account, keywords, tweetTimeMs);
}

module.exports = { findPumpTokens };
