'use strict';

const config = require('./config');
const db = require('./db');
const { executeSell, getTokenBalance } = require('./trader');

function log(msg) {
  console.log(`[${new Date().toISOString()}] [monitor] ${msg}`);
}

function checkPosition(position, dryRun = false) {
  const { token_address, token_symbol, chain_id, entry_price, current_quantity, tp_levels_hit } = position;

  if (current_quantity <= 0 || entry_price <= 0) return;

  // 用 position 自身的 chain_id，支持 Solana 和 BSC
  const balance = getTokenBalance(token_address, chain_id);
  if (!balance || balance.price <= 0) return;

  const currentPrice = balance.price;
  const gainPct = ((currentPrice - entry_price) / entry_price) * 100;

  log(`${token_symbol}(${chain_id}): 入场=$${entry_price.toFixed(8)} 现价=$${currentPrice.toFixed(8)} 涨幅=${gainPct.toFixed(1)}% 持仓=${balance.quantity.toFixed(2)}`);

  if (Math.abs(balance.quantity - current_quantity) / (current_quantity || 1) > 0.01) {
    db.updateQuantity(token_address, balance.quantity);
  }
  const actualQty = balance.quantity;

  for (const level of config.TAKE_PROFIT_LEVELS) {
    if (tp_levels_hit.includes(level.gainPct)) continue;
    if (gainPct < level.gainPct) continue;

    const sellQty = actualQty * (level.sellPct / 100);
    log(`🎯 触发止盈 +${level.gainPct}%: 卖出 ${level.sellPct}% = ${sellQty.toFixed(4)} ${token_symbol}`);

    // 传入 chain_id，executeSell 用正确的链
    const result = executeSell(token_address, token_symbol, sellQty, chain_id, dryRun);

    db.logTakeProfit({
      tokenAddress: token_address,
      tokenSymbol: token_symbol,
      gainPct,
      sellPct: level.sellPct,
      sellQuantity: sellQty,
      orderId: result.orderId ?? '',
      status: result.success ? 'submitted' : 'failed',
    });

    if (result.success) {
      db.markTpLevel(token_address, level.gainPct);
      const remaining = actualQty - sellQty;
      db.updateQuantity(token_address, remaining);
      log(`✓ 止盈卖出成功，剩余持仓: ${remaining.toFixed(4)} ${token_symbol}`);
    } else {
      log(`✗ 止盈卖出失败: ${result.error}`);
    }
    break;
  }

  const updated = getTokenBalance(token_address, chain_id);
  if (updated && updated.quantity < 1) {
    log(`${token_symbol} 仓位已清空，关闭持仓记录`);
    db.closePosition(token_address);
  }
}

async function monitorPositions(dryRun = false) {
  const positions = db.getOpenPositions();
  if (!positions.length) return;

  log(`检查 ${positions.length} 个持仓...`);
  for (const pos of positions) {
    try {
      checkPosition(pos, dryRun);
    } catch (err) {
      log(`检查仓位出错 ${pos.token_symbol}: ${err.message}`);
    }
  }
}

module.exports = { monitorPositions };
