'use strict';

/**
 * Webhook 模式：接收 twitterapi.io 推送的推文事件
 *
 * 配置步骤（一次性）：
 * 1. 注册 ngrok 免费账号 → https://dashboard.ngrok.com
 * 2. 获取 Authtoken 和一个免费静态域名
 * 3. 在 .env 中设置 NGROK_AUTHTOKEN 和 NGROK_DOMAIN
 * 4. 启动机器人后，将打印的 webhook URL 填入 twitterapi.io 后台
 *    → https://app.twitterapi.io (Settings → Webhook URL)
 * 5. 之后每次重启无需重新配置（静态域名不变）
 */

const express = require('express');
const ngrok = require('@ngrok/ngrok');

const TWITTERAPI_BASE = 'https://api.twitterapi.io';
const WEBHOOK_PATH = '/webhook';
const PORT = 3721;

/**
 * 创建/更新 twitterapi.io 过滤规则（from:elonmusk，0.05s 检测间隔）
 */
async function registerFilterRule(apiKey) {
  const headers = { 'x-api-key': apiKey, 'Content-Type': 'application/json' };

  // 先检查是否已有同名规则
  const listRes = await fetch(`${TWITTERAPI_BASE}/oapi/tweet_filter/get_rules`, { headers });
  const listData = await listRes.json();
  const existing = (listData.rules ?? []).find(r => r.tag === 'elonmusk-realtime' && !r.is_delete);

  if (existing) {
    console.log(`[webhook] 过滤规则已存在 rule_id=${existing.rule_id}，激活中...`);
    await fetch(`${TWITTERAPI_BASE}/oapi/tweet_filter/update_rule`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rule_id: existing.rule_id, tag: 'elonmusk-realtime', value: 'from:elonmusk', interval_seconds: 0.05, is_effect: 1 }),
    });
    return existing.rule_id;
  }

  // 创建新规则
  const res = await fetch(`${TWITTERAPI_BASE}/oapi/tweet_filter/add_rule`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ tag: 'elonmusk-realtime', value: 'from:elonmusk', interval_seconds: 0.05 }),
  });
  const data = await res.json();
  console.log(`[webhook] 过滤规则已创建 rule_id=${data.rule_id}`);
  return data.rule_id;
}

/**
 * 启动 webhook 服务器
 * @param {Function} onTweet  收到新推文时的回调 (tweet) => void
 * @returns {Promise<{url: string, close: Function}>}
 */
async function startWebhookServer(onTweet) {
  const apiKey = process.env.TWITTERAPI_IO_KEY;
  const ngrokToken = process.env.NGROK_AUTHTOKEN;
  const ngrokDomain = process.env.NGROK_DOMAIN;

  if (!ngrokToken || !ngrokDomain) {
    return null; // 未配置 ngrok，回退到轮询模式
  }

  const app = express();
  app.use(express.json());

  // 接收推文 webhook
  app.post(WEBHOOK_PATH, (req, res) => {
    res.sendStatus(200); // 立即响应，避免 twitterapi.io 超时重试

    const payload = req.body;
    // twitterapi.io webhook payload 格式: { tweets: [...] } 或单条推文对象
    const tweets = payload.tweets ?? (payload.id ? [payload] : []);

    for (const t of tweets) {
      const tweet = {
        id: t.id ?? t.tweet_id,
        text: t.text ?? t.full_text ?? '',
        created_at: t.createdAt ?? t.created_at ?? new Date().toISOString(),
      };
      if (tweet.id && tweet.text) {
        console.log(`[webhook] 收到推文 ${tweet.id}: "${tweet.text.slice(0, 60)}"`);
        onTweet(tweet);
      }
    }
  });

  // 健康检查
  app.get('/health', (_, res) => res.json({ status: 'ok' }));

  // 启动本地服务器
  await new Promise(resolve => app.listen(PORT, resolve));

  // 启动 ngrok 隧道
  const listener = await ngrok.connect({
    addr: PORT,
    authtoken: ngrokToken,
    domain: ngrokDomain,
  });

  const publicUrl = listener.url();
  const webhookUrl = `${publicUrl}${WEBHOOK_PATH}`;

  console.log('\n' + '='.repeat(60));
  console.log(`[webhook] 公网地址: ${webhookUrl}`);
  console.log(`[webhook] 请确认已在 twitterapi.io 后台设置此 Webhook URL`);
  console.log('='.repeat(60) + '\n');

  // 注册过滤规则
  try {
    await registerFilterRule(apiKey);
    console.log('[webhook] 实时监控已启动，检测间隔 50ms');
  } catch (err) {
    console.error('[webhook] 注册过滤规则失败:', err.message);
    console.error('[webhook] 请手动在 twitterapi.io 后台创建规则: from:elonmusk');
  }

  return {
    url: webhookUrl,
    close: () => ngrok.disconnect(),
  };
}

module.exports = { startWebhookServer };
