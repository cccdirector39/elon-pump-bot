'use strict';

const { execSync } = require('child_process');
const config = require('./config');
const db = require('./db');

// 各链原生代币地址
const NATIVE_TOKEN = {
  'CT_501': 'So11111111111111111111111111111111111111111',  // SOL
  '56':     '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',  // BNB
};

// 各链原生代币 symbol（用于查价格）
const NATIVE_SYMBOL = {
  'CT_501': 'SOL',
  '56':     'BNB',
};

// 各链原生代币价格兜底值
const NATIVE_PRICE_FALLBACK = {
  'CT_501': 85,
  '56':     600,
};

function baw(args, timeout = 30000) {
  return JSON.parse(execSync(`baw ${args} --json`, { encoding: 'utf8', timeout }));
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function getNativePrice(chainId) {
  const symbol = NATIVE_SYMBOL[chainId] ?? 'SOL';
  const fallback = NATIVE_PRICE_FALLBACK[chainId] ?? 85;
  try {
    const data = baw(`wallet balance --symbol ${symbol}`);
    const token = (data?.data ?? []).find(t => t.symbol === symbol);
    if (token?.price) return parseFloat(token.price);
  } catch { /* ignore */ }
  return fallback;
}

function waitForOrder(orderId) {
  const deadline = Date.now() + config.ORDER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const data = baw(`market-order list --orderId ${orderId}`);
      const order = data?.data?.list?.[0];
      if (order?.status === 'FINISHED') return { success: true };
      if (order?.status === 'FAILED') return { success: false, error: 'order FAILED' };
    } catch (err) {
      console.error(`[trader] 查询订单失败: ${err.message}`);
    }
    sleep(config.ORDER_POLL_INTERVAL_MS);
  }
  return { success: false, error: 'order timeout' };
}

function getTokenBalance(tokenAddress, chainId) {
  try {
    const data = baw(`wallet balance --tokenAddress ${tokenAddress} --binanceChainId ${chainId}`);
    const token = (data?.data ?? []).find(t => t.address === tokenAddress);
    if (token) {
      return {
        quantity: parseFloat(token.balance ?? 0),
        price: parseFloat(token.price ?? 0),
      };
    }
  } catch (err) {
    console.error(`[trader] 获取余额失败: ${err.message}`);
  }
  return null;
}

// ── 买入 ──────────────────────────────────────────────────────────

async function executeSwap(token, dryRun = false) {
  const chainId = token.chainId;
  const nativeToken = NATIVE_TOKEN[chainId] ?? NATIVE_TOKEN['CT_501'];
  const nativePrice = getNativePrice(chainId);
  const fromQty = (config.TRADE_AMOUNT_USD / nativePrice).toFixed(6);

  const cmd = [
    'market-order swap',
    `--fromTokenQty ${fromQty}`,
    `--fromToken ${nativeToken}`,
    `--toToken ${token.address}`,
    `--binanceChainId ${chainId}`,
    '--slippage 15',
    '--mev true',
    '--gasLevel HIGH',
  ].join(' ');

  console.log(`[trader] ${dryRun ? 'DRY-RUN' : 'EXECUTING'}: baw ${cmd} --json`);

  if (dryRun) {
    const entryPrice = token.price > 0 ? token.price : (config.TRADE_AMOUNT_USD / 1_000_000);
    const qty = config.TRADE_AMOUNT_USD / entryPrice;
    db.openPosition({
      tokenAddress: token.address,
      tokenSymbol: token.symbol,
      chainId,
      amountUsd: config.TRADE_AMOUNT_USD,
      entryPrice,
      quantity: qty,
    });
    console.log(`[trader] DRY-RUN 仓位已记录: ${token.symbol} 入场价=$${entryPrice.toFixed(8)} 数量=${qty.toFixed(2)}`);
    return { success: true, dryRun: true };
  }

  let result;
  try {
    result = baw(cmd, 60000);
  } catch (err) {
    return { success: false, error: err.message };
  }

  if (!result.success) {
    return { success: false, error: JSON.stringify(result.error) };
  }

  const orderId = result.data?.orderId;
  console.log(`[trader] 订单已提交 orderId=${orderId}，等待确认...`);

  const confirmed = waitForOrder(orderId);
  if (!confirmed.success) {
    console.error(`[trader] 订单未完成: ${confirmed.error}`);
    return { success: false, error: confirmed.error };
  }

  sleep(2000);
  const balance = getTokenBalance(token.address, chainId);
  const entryPrice = balance?.price ?? token.price ?? 0;
  const quantity = balance?.quantity ?? 0;

  if (quantity > 0) {
    db.openPosition({
      tokenAddress: token.address,
      tokenSymbol: token.symbol,
      chainId,
      amountUsd: config.TRADE_AMOUNT_USD,
      entryPrice,
      quantity,
    });
    console.log(`[trader] ✓ 买入成功: ${token.symbol} 入场价=$${entryPrice.toFixed(8)} 数量=${quantity.toFixed(2)}`);
  } else {
    console.error('[trader] 警告：订单成功但未查到余额，仓位未记录');
  }

  return { success: true, orderId, entryPrice, quantity };
}

// ── 卖出（止盈） ──────────────────────────────────────────────────

function executeSell(tokenAddress, tokenSymbol, sellQuantity, chainId, dryRun = false) {
  const nativeToken = NATIVE_TOKEN[chainId] ?? NATIVE_TOKEN['CT_501'];

  const cmd = [
    'market-order swap',
    `--fromTokenQty ${sellQuantity.toFixed(6)}`,
    `--fromToken ${tokenAddress}`,
    `--toToken ${nativeToken}`,
    `--binanceChainId ${chainId}`,
    '--slippage 20',
    '--mev true',
    '--gasLevel HIGH',
  ].join(' ');

  console.log(`[trader] 止盈卖出 ${dryRun ? 'DRY-RUN' : ''}: baw ${cmd} --json`);

  if (dryRun) return { success: true, dryRun: true };

  try {
    const result = baw(cmd, 60000);
    if (result.success) {
      const orderId = result.data?.orderId;
      waitForOrder(orderId);
      return { success: true, orderId };
    }
    return { success: false, error: JSON.stringify(result.error) };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

// ── 主流程 ────────────────────────────────────────────────────────

async function processSignal(signal, dryRun = false) {
  const { tweetId, tweetText, keywords, token } = signal;

  if (db.countOpenPositions() >= config.MAX_POSITIONS) {
    console.log(`[trader] 跳过 — 已达最大仓位 (${config.MAX_POSITIONS})`);
    return;
  }

  console.log(`[trader] 信号: "${tweetText.slice(0, 60)}..."`);
  console.log(`[trader] 代币: ${token.symbol} | 链=${token.chainId} | 市值=$${token.marketCap.toFixed(0)} | 持仓地址=${token.holders} | 创建于推文后${token.ageSeconds}s`);

  const result = await executeSwap(token, dryRun);

  db.logTrade({
    tweetId,
    tweetText,
    keywords,
    tokenAddress: token.address,
    tokenSymbol: token.symbol,
    chainId: token.chainId,
    amountUsd: config.TRADE_AMOUNT_USD,
    status: result.success ? 'submitted' : 'failed',
    bawOutput: JSON.stringify(result),
  });
}

module.exports = { processSignal, executeSell, getTokenBalance };
