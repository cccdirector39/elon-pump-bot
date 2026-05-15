---
name: elon-pump-bot
description: "Monitor @elonmusk and @cz_binance tweets and auto-buy related meme tokens on pump.fun (Solana) and four.meme (BSC). Triggers: 'start elon pump bot', 'stop the bot', 'check bot status', 'view bot logs', 'show open positions', 'configure bot', 'set trade amount', 'set take-profit', 'setup elon pump', 'meme bot'. Do NOT use for general DEX swaps or market data."
license: MIT
metadata:
  author: cccdirector39
  version: "1.0.0"
  homepage: "https://github.com/cccdirector39/elon-pump-bot"
---

# Elon Pump Bot

Monitor @elonmusk (pump.fun / Solana) and @cz_binance (four.meme / BSC) tweets, auto-buy related meme tokens, and manage positions with tiered take-profit.

## Prerequisites

- Node.js 18+
- `twitterapi.io` API key (WebSocket real-time mode)
- A funded wallet accessible via `baw` CLI (for on-chain trades)
- (Optional) ngrok account for Webhook mode

## Setup

```bash
# 1. Clone
git clone https://github.com/cccdirector39/elon-pump-bot.git
cd elon-pump-bot

# 2. Install dependencies
npm install

# 3. Configure environment
cp .env.example .env
# Edit .env and fill in your API keys

# 4. Start
npm start            # live trading
npm run dry-run      # simulation (no real trades)
```

## Environment Variables (`.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `TWITTERAPI_IO_KEY` | Yes | twitterapi.io API key — get one at https://twitterapi.io |
| `NGROK_AUTHTOKEN` | No | ngrok auth token for Webhook mode |
| `NGROK_DOMAIN` | No | ngrok static domain for Webhook mode |

## Configuration (`config.js`)

Key parameters the user can adjust:

| Parameter | Default | Description |
|-----------|---------|-------------|
| `TRADE_AMOUNT_USD` | `10` | USD amount per trade |
| `MAX_POSITIONS` | `5` | Maximum concurrent open positions |
| `MAX_MARKET_CAP_USD` | `100000` | Skip tokens with market cap above this |
| `ACCOUNTS[].minHolders` | `10` (SOL) / `3` (BSC) | Minimum holder count filter |
| `TAKE_PROFIT_LEVELS` | 5-tier | Tiered sell schedule |

### Default Take-Profit Schedule

| Gain | Sell |
|------|------|
| +100% | 20% of position |
| +200% | 15% of position |
| +400% | 25% of position |
| +700% | 30% of position |
| +1200% | 40% of position |

## Operation Modes (auto-selected)

1. **Webhook mode** (recommended) — requires `NGROK_AUTHTOKEN` + `NGROK_DOMAIN`. Real-time tweet delivery via HTTP POST. Zero polling.
2. **WebSocket mode** (default) — connects to twitterapi.io WebSocket. Real-time `fast_tweet` events. Auto-reconnects after 60s cooldown on disconnect.

## Monitored Accounts

| Twitter Account | Platform | Chain |
|----------------|----------|-------|
| @elonmusk | pump.fun | Solana |
| @cz_binance | four.meme | BSC |

To add more accounts, append an entry to the `ACCOUNTS` array in `config.js`:

```js
{
  username: 'username_here',
  platform: 'pump.fun',      // or 'four.meme'
  chainId: 'CT_501',         // Solana: 'CT_501' | BSC: '56'
  minLiquidityUsd: 5000,
  minHolders: 10,
}
```

## Agent Instructions

When the user asks to manage this bot, use Bash commands below. Always check status before starting.

### Check status

```bash
# Is the bot running?
pgrep -f "node main.js" && echo "RUNNING" || echo "STOPPED"
```

### Start the bot

```bash
cd ~/elon-pump-bot && npm start > bot.log 2>&1 &
echo "Bot started (PID $!)"
```

### Start in dry-run (simulation)

```bash
cd ~/elon-pump-bot && npm run dry-run > bot.log 2>&1 &
echo "Bot started in dry-run mode (PID $!)"
```

### Stop the bot

```bash
pkill -f "node main.js" && echo "Bot stopped" || echo "Bot was not running"
```

### View recent logs

```bash
tail -50 ~/elon-pump-bot/bot.log
```

### View open positions (SQLite)

```bash
node -e "
const db = require('better-sqlite3')('$HOME/elon-pump-bot/bot.db');
const rows = db.prepare('SELECT * FROM positions WHERE status=\"open\" ORDER BY buy_time DESC').all();
console.table(rows);
db.close();
" 2>/dev/null || sqlite3 ~/elon-pump-bot/bot.db "SELECT * FROM positions WHERE status='open';"
```

### View trade history

```bash
sqlite3 ~/elon-pump-bot/bot.db "SELECT symbol, buy_price, sell_price, pnl_usd, status FROM positions ORDER BY buy_time DESC LIMIT 20;"
```

### Edit trade amount

When the user asks to change `TRADE_AMOUNT_USD`, edit `config.js`:

```bash
# Example: set to $25
sed -i '' 's/TRADE_AMOUNT_USD: [0-9]*/TRADE_AMOUNT_USD: 25/' ~/elon-pump-bot/config.js
```

Restart the bot for changes to take effect.

## Notes

- **bot.db** stores all seen tweet IDs and positions — do not delete while the bot is running.
- On restart, the bot marks all recent tweets as seen to avoid duplicate buys.
- BSC (four.meme) tokens in the bonding curve phase have `liquidity=0` — the bot filters by `marketCap` and `holders` instead.
- twitterapi.io `user monitor` registration returns an error (not a subscribed feature), but `fast_tweet` events are delivered normally — this is non-fatal.
