// Fetches many BBC RSS feeds, then fetches each NEW article's full page
// to extract the article body (not just the short RSS summary), and merges
// everything into data/YYYY-MM.json (see store.mjs; deduped by link and sentence).
// Run with: node scripts/fetch-articles.mjs   (from the repo root)

import { pathToFileURL } from 'node:url';
import { add, load, save } from './store.mjs';

const FEEDS = [
  { url: 'https://feeds.bbci.co.uk/news/rss.xml', tag: 'Top Stories' },
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', tag: 'World' },
  { url: 'https://feeds.bbci.co.uk/news/uk/rss.xml', tag: 'UK' },
  { url: 'https://feeds.bbci.co.uk/news/politics/rss.xml', tag: 'Politics' },
  { url: 'https://feeds.bbci.co.uk/news/business/rss.xml', tag: 'Business' },
  { url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', tag: 'Technology' },
  { url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', tag: 'Science' },
  { url: 'https://feeds.bbci.co.uk/news/health/rss.xml', tag: 'Health' },
  { url: 'https://feeds.bbci.co.uk/news/education/rss.xml', tag: 'Education' },
  { url: 'https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml', tag: 'Entertainment' },
];

const DATA_DIR = 'data';
const MIN_ARTICLES = 15000;    // oldest months are dropped only while at least this many remain
const MAX_NEW_PER_RUN = 200;   // safety cap so one run can't fetch forever
const BODY_CHAR_LIMIT = 6000;  // per-article cap so the JSON file stays reasonable
const REQUEST_DELAY_MS = 250;  // be polite to BBC's servers between article fetches
const UA = 'Mozilla/5.0 (compatible; WordSearchBot/1.0)';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function stripHtml(str) {
  // エンティティを先に復号し、そのあとでタグを除去する。順序が逆だと
  // `&lt;img onerror=...&gt;` が復号後に生タグへ戻り、保存データに残ってしまう。
  return (str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// 取得対象は BBC のドメインに限定する（CI 内の SSRF と、javascript:/data:
// など不正スキームのリンク保存を防ぐ）。
export function isBbcUrl(u) {
  try {
    const x = new URL(u);
    return (x.protocol === 'http:' || x.protocol === 'https:') && /(^|\.)bbc\.(co\.uk|com)$/i.test(x.hostname);
  } catch (e) {
    return false;
  }
}

function extractTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? stripHtml(m[1]) : '';
}

export function parseRss(xml, tagName) {
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  return items.map((block) => ({
    title: extractTag(block, 'title'),
    description: extractTag(block, 'description'),
    link: extractTag(block, 'link'),
    pubDate: extractTag(block, 'pubDate'),
    tag: tagName,
  }));
}

async function fetchText(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFeed(feed) {
  const xml = await fetchText(feed.url);
  return parseRss(xml, feed.tag);
}

// Pull the readable body text out of a BBC article page. BBC doesn't need a
// CORS proxy here because this runs server-side (GitHub Actions), not in a
// browser, so a plain fetch works.
async function fetchArticleBody(link) {
  const html = await fetchText(link);
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const paragraphs = (cleaned.match(/<p\b[^>]*>([\s\S]*?)<\/p>/gi) || [])
    .map((p) => stripHtml(p))
    .filter((p) => p.split(' ').length >= 5); // drop short nav/caption fragments
  let body = paragraphs.join(' ');
  if (body.length > BODY_CHAR_LIMIT) body = body.slice(0, BODY_CHAR_LIMIT);
  return body;
}

async function main() {
  const store = load(DATA_DIR);

  // 1) Pull all feeds and collect items not already stored (dedup across feeds too)
  const candidateMap = new Map(); // link -> item
  for (const feed of FEEDS) {
    try {
      const items = await fetchFeed(feed);
      for (const item of items) {
        if (item.link && isBbcUrl(item.link) && item.title && !store.links.has(item.link) && !candidateMap.has(item.link)) {
          candidateMap.set(item.link, item);
        }
      }
      console.log(`${feed.tag}: fetched ${items.length} item(s) from feed`);
    } catch (e) {
      console.error(`${feed.tag}: feed failed - ${e.message}`);
    }
  }

  const candidates = Array.from(candidateMap.values()).slice(0, MAX_NEW_PER_RUN);
  console.log(`New candidates this run: ${candidates.length}`);

  // 2) Fetch full body text for each new article
  let addedCount = 0;
  for (const item of candidates) {
    let body = '';
    try {
      body = await fetchArticleBody(item.link);
    } catch (e) {
      console.error(`Body fetch failed for ${item.link}: ${e.message}`);
    }
    add(store, {
      title: item.title,
      description: item.description,
      body,
      link: item.link,
      pubDate: item.pubDate,
      tag: item.tag,
      fetchedAt: new Date().toISOString(),
    });
    addedCount++;
    await sleep(REQUEST_DELAY_MS);
  }

  const total = save(store, MIN_ARTICLES);
  console.log(`Done. ${addedCount} new article(s) added (with full body). Total stored: ${total}`);
}

// テストから読みこんだときは取得を始めない
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('Fatal error:', e);
    process.exit(1);
  });
}
