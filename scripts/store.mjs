// 記事データの読み書き。data/ の中を、取得した月(UTC)ごとのファイルに分けて保存する。
//   data/index.json    … どの月があるか。版(v)は中身のハッシュで、アプリはこれが変わった月だけ取り直す
//   data/YYYY-MM.json  … その月に取得した記事
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LEGACY = 'articles.json'; // 分割する前の1つにまとまったファイル
const MONTH_FILE = /^\d{4}-\d{2}\.json$/;

export const splitText = (t) => (t || '').split(/(?<=[.!?])\s+/).filter(Boolean);

// すでに保存した文(定型文や、別の記事との重複)を本文から除く。
// 説明文が句点で終わらないとき、アプリは本文の最初の文とつなげて1文として扱うので、最初の文は残す。
export function dedupeBody(article, seen) {
  const keepFirst = !/[.!?]$/.test((article.description || '').trim());
  const kept = splitText(article.body).filter((s, i) => {
    const isNew = !seen.has(s);
    seen.add(s);
    return isNew || (i === 0 && keepFirst);
  });
  return { ...article, body: kept.join(' ') };
}

const monthOf = (a) => a.fetchedAt.slice(0, 7);

export function load(dir) {
  mkdirSync(dir, { recursive: true });
  const months = {};
  for (const f of readdirSync(dir).filter((n) => MONTH_FILE.test(n)).sort()) {
    // 壊れたファイルを空とみなして上書きしないよう、読めないときはエラーで止める
    months[f.slice(0, 7)] = JSON.parse(readFileSync(join(dir, f), 'utf-8'));
  }
  const seen = new Set();
  const links = new Set();
  for (const a of Object.values(months).flat()) {
    links.add(a.link);
    for (const s of splitText(a.body)) seen.add(s);
  }
  const store = { dir, months, seen, links };

  const legacy = join(dir, LEGACY);
  if (existsSync(legacy)) for (const a of JSON.parse(readFileSync(legacy, 'utf-8'))) add(store, a);
  return store;
}

export function add(store, article) {
  if (store.links.has(article.link)) return false;
  store.links.add(article.link);
  (store.months[monthOf(article)] ??= []).push(dedupeBody(article, store.seen));
  return true;
}

export function save(store, minArticles) {
  const { dir, months } = store;
  // 古い月は、消しても minArticles 件以上残るときだけ、月ごとまとめて消す
  let total = Object.values(months).flat().length;
  for (const m of Object.keys(months).sort()) {
    if (total - months[m].length < minArticles) break;
    total -= months[m].length;
    delete months[m];
    rmSync(join(dir, `${m}.json`), { force: true });
  }

  const index = { months: [] };
  for (const m of Object.keys(months).sort().reverse()) {
    const text = JSON.stringify(months[m]);
    writeFileSync(join(dir, `${m}.json`), text);
    index.months.push({ month: m, count: months[m].length, v: createHash('sha256').update(text).digest('hex').slice(0, 12) });
  }
  writeFileSync(join(dir, 'index.json'), JSON.stringify(index, null, 1) + '\n');
  rmSync(join(dir, LEGACY), { force: true });
  return total;
}
