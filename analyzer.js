'use strict';

/**
 * 从推文中提取有意义的词作为搜索词，用于匹配 meme 新币/异动币。
 * 不预设关键词库，而是动态提取推文内容。
 */

// 过滤掉这些无意义的常用词
const STOP_WORDS = new Set([
  'a','an','the','and','or','but','in','on','at','to','for','of','with',
  'by','from','is','are','was','were','be','been','being','have','has',
  'had','do','does','did','will','would','could','should','may','might',
  'it','its','this','that','these','those','i','you','he','she','we','they',
  'my','your','his','her','our','their','me','him','us','them',
  'what','which','who','when','where','how','why','so','if','then','than',
  'just','very','also','not','no','yes','all','more','get','got','can',
  'about','up','out','go','going','going','come','know','think','see',
  'one','two','three','new','good','great','big','like','make','need',
  'as','into','over','after','before','now','than','too','only',
  'rt', 'via', 'amp', 'gt', 'lt', // Twitter 特殊词
]);

/**
 * 从推文文本中提取搜索关键词
 * @param {string} text
 * @returns {string[]} 候选搜索词列表（小写，去重，过滤停用词）
 */
function extractKeywords(text) {
  const words = new Set();

  // 1. 提取 $CASHTAG（代币符号，优先级最高）
  const cashtags = text.match(/\$([A-Z]{2,10})/g) ?? [];
  for (const tag of cashtags) {
    words.add(tag.slice(1).toLowerCase()); // 去掉 $
  }

  // 2. 提取 #hashtag
  const hashtags = text.match(/#([A-Za-z][A-Za-z0-9]{1,20})/g) ?? [];
  for (const tag of hashtags) {
    words.add(tag.slice(1).toLowerCase());
  }

  // 3. 提取大写单词/缩写（通常是专有名词、品牌、meme 名）
  const upperWords = text.match(/\b[A-Z]{2,12}\b/g) ?? [];
  for (const w of upperWords) {
    const lower = w.toLowerCase();
    if (!STOP_WORDS.has(lower)) words.add(lower);
  }

  // 4. 提取所有普通单词，过滤停用词和短词
  const allWords = text.toLowerCase().match(/\b[a-z][a-z0-9]{2,15}\b/g) ?? [];
  for (const w of allWords) {
    if (!STOP_WORDS.has(w)) words.add(w);
  }

  // 过滤掉纯数字
  return [...words].filter(w => !/^\d+$/.test(w));
}

/**
 * 分析推文，返回提取的搜索关键词
 * @param {string} tweetText
 * @returns {{ relevant: boolean, confidence: number, keywords: string[], reason: string }}
 */
function analyzeTweet(tweetText) {
  const keywords = extractKeywords(tweetText);

  // 只要提取到词就认为相关，让 token_finder 去判断有没有对应的币
  const relevant = keywords.length > 0;
  const confidence = relevant ? 0.8 : 0;

  return {
    relevant,
    confidence,
    keywords: keywords.slice(0, 10), // 最多取 10 个搜索词
    reason: relevant ? `提取到 ${keywords.length} 个词` : '空推文',
  };
}

module.exports = { analyzeTweet };
