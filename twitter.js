'use strict';

const config = require('./config');

const BASE_URL = 'https://api.twitterapi.io';

function getApiKey() {
  const key = process.env.TWITTERAPI_IO_KEY;
  if (!key) throw new Error('TWITTERAPI_IO_KEY environment variable is required');
  return key;
}

function headers() {
  return { 'x-api-key': getApiKey() };
}

/**
 * 拉取单个用户的最新推文（推文后去重）
 * @param {string}      username
 * @param {string|null} sinceId
 * @returns {Promise<Array<{id,text,created_at,author}>>}
 */
async function fetchNewTweetsForUser(username, sinceId) {
  const url = new URL(`${BASE_URL}/twitter/user/last_tweets`);
  url.searchParams.set('userName', username);
  url.searchParams.set('includeReplies', 'false');

  const res = await fetch(url.toString(), { headers: headers() });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`twitterapi.io error ${res.status}: ${text}`);
  }

  const data = await res.json();
  if (data.status === 'error') throw new Error(`twitterapi.io: ${data.msg}`);

  const tweets = data?.data?.tweets ?? data?.tweets ?? [];
  const results = [];
  for (const t of tweets) {
    const id = t.id ?? t.tweet_id ?? t.rest_id;
    const text = t.text ?? t.full_text ?? '';
    const createdAt = t.created_at ?? t.createdAt ?? new Date().toISOString();
    if (!id) continue;
    if (sinceId && BigInt(id) <= BigInt(sinceId)) continue;
    results.push({ id, text, created_at: createdAt, author: username.toLowerCase() });
  }
  return results;
}

/**
 * 拉取所有监控账号的最新推文
 * @param {Object} sinceIds  { username: lastSeenId, ... }
 * @returns {Promise<Array>}
 */
async function fetchNewTweets(sinceIds = {}) {
  const all = [];
  for (const account of config.ACCOUNTS) {
    try {
      const tweets = await fetchNewTweetsForUser(account.username, sinceIds[account.username] ?? null);
      all.push(...tweets);
    } catch (err) {
      console.error(`[twitter] @${account.username} 拉取失败: ${err.message}`);
    }
  }
  // 按 id 升序（旧到新）
  return all.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
}

module.exports = { fetchNewTweets, fetchNewTweetsForUser };
