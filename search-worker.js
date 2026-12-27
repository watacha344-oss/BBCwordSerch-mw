// 記事の読み込み、文の区切り、検索を、画面とは別のスレッドで行う(画面やアニメーションを止めないため)。
//
// 画面 → ここ: { type: 'load' } / { type: 'search', id, word } / { type: 'page', id, page }
// ここ → 画面: { type: 'status', text } / { type: 'loaded', count, latest } / { type: 'result', id, ... }

const DATA_CACHE = 'bbc-data';   // service-worker.js と同じ名前
const PAGE_SIZE = 20;            // 1ページに表示する例文数

/* ---------- 文の区切りと検索 ---------- */

// 省略形(Mr. / U.S. / No. など)で終わっていたら、文の終わりではないので次とつなげる
const ABBREVIATION = /(?:^|[\s("'“‘])(?:Mr|Mrs|Ms|Dr|Prof|Sgt|Lt|Col|Gen|Capt|Rev|Hon|St|Jr|Sr|vs|No|Ltd|Inc|Co|(?:[A-Z]\.)*[A-Z])\.$/;

function splitSentences(text) {
  if (!text) return [];
  const cleaned = text.replace(/\s+/g, ' ').trim();
  // 「. ! ?」(と閉じる引用符)のあとが空白で、次が文の始まりらしいところだけで区切る。
  // 3.5 や bbc.com の点では区切らない。後読み (?<=) は iPadOS 16.3 以前で動かないので、
  // いったん改行に置きかえてから分ける。
  const parts = cleaned.replace(/([.!?]["'”’)]*) (?=["'“‘(]*[A-Z0-9£$€])/g, '$1\n').split('\n');
  const sentences = [];
  let buffer = '';
  for (const part of parts) {
    buffer = buffer ? buffer + ' ' + part : part;
    if (!ABBREVIATION.test(buffer)) {
      sentences.push(buffer);
      buffer = '';
    }
  }
  if (buffer) sentences.push(buffer);
  // 本文の最後が途中で切れているときは、その切れはしを出さない
  if (sentences.length > 1 && !/[.!?]["'”’)]*$/.test(sentences[sentences.length - 1])) sentences.pop();
  return sentences.filter(s => s.split(' ').length >= 3);
}

// iPadやiPhoneのキーボードは ' を ’ に変えて入力するので、どちらでも同じ単語として探す
function wordPattern(word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’‘]/g, "['’‘]");
  return '\\b(' + escaped + ')\\b';
}

// 新しい順にならべ、検索に使う形にする
function makeStore(list) {
  const articles = list.map((a) => ({
    text: (a.title + '. ' + a.description + ' ' + (a.body || '')).replace(/&#x27;/g, "'"),
    link: a.link,
    tag: a.tag,
    pubDate: a.pubDate,
    time: Date.parse(a.pubDate),
  })).sort((a, b) => b.time - a.time);
  return { articles, sentences: [], owners: [], ready: false };
}

// 全記事を先に区切っておく。少し進むごとに pause() で手を空け、その間に来た検索に答える。
async function prepare(store, pause) {
  const seen = new Set();
  const sentences = [];
  const owners = [];
  let started = Date.now();
  for (const article of store.articles) {
    for (const s of splitSentences(article.text)) {
      if (seen.has(s)) continue;
      seen.add(s);
      sentences.push(s);
      owners.push(article);
    }
    if (Date.now() - started > 30) {
      if (await pause() === false) return;
      started = Date.now();
    }
  }
  store.sentences = sentences;
  store.owners = owners;
  store.ready = true;
  for (const article of store.articles) article.text = '';  // もう使わないのでメモリを空ける
}

function search(store, word) {
  const re = new RegExp(wordPattern(word), 'i');
  const found = [];
  if (store.ready) {
    for (let i = 0; i < store.sentences.length; i++) {
      if (re.test(store.sentences[i])) found.push({ sentence: store.sentences[i], article: store.owners[i] });
    }
    return found;
  }
  // まだ準備中なら、その単語を含む記事だけを区切って探す
  const seen = new Set();
  for (const article of store.articles) {
    if (!re.test(article.text)) continue;
    for (const s of splitSentences(article.text)) {
      if (re.test(s) && !seen.has(s)) {
        seen.add(s);
        found.push({ sentence: s, article });
      }
    }
  }
  return found;
}

/* ---------- 記事データの読み込み ---------- */

const setStatus = (text) => postMessage({ type: 'status', text });

// 1か月分を読む。版(v)が同じなら端末に保存したものを使い、通信しない。
async function loadMonth(cache, { month, v }) {
  const path = `data/${month}.json`;
  const url = `${path}?v=${v}`;
  const hit = cache && await cache.match(url);
  if (hit) return hit.json();
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    if (cache) {
      const copy = res.clone();
      await cache.delete(path, { ignoreSearch: true });
      await cache.put(url, copy).catch(() => {});  // 空き容量が足りなくても表示は続ける
    }
    return await res.json();
  } catch (e) {
    // 圏外なら、前の版でも保存してあるものを使う
    const old = cache && await cache.match(path, { ignoreSearch: true });
    if (old) return old.json();
    throw e;
  }
}

async function loadIndex(cache) {
  const url = 'data/index.json';
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    if (cache) await cache.put(url, res.clone()).catch(() => {});
    return { index: await res.json() };
  } catch (e) {
    const old = cache && await cache.match(url);
    if (old) return { index: await old.json(), offline: true };
    throw e;
  }
}

let store = null;      // 検索に使う記事。読み込めるまで null
let loadedKey = '';    // 今の store がどの版のデータか
let loading = false;
let waiting = null;    // 読み込みが終わるのを待っている検索
let result = { id: 0, found: [], word: '' };

async function loadData() {
  if (loading) return;
  loading = true;
  setStatus('データを読み込んでいます…');
  try {
    const cache = self.caches ? await caches.open(DATA_CACHE).catch(() => null) : null;
    const { index, offline } = await loadIndex(cache);
    const total = index.months.length;
    const key = JSON.stringify(index.months);
    let missing = 0;
    if (!store || key !== loadedKey) {
      let done = 0;
      const parts = await Promise.allSettled(index.months.map(async (m) => {
        const list = await loadMonth(cache, m);
        setStatus(`データを読み込んでいます… ${++done}/${total}か月分`);
        return list;
      }));
      const loaded = parts.filter((p) => p.status === 'fulfilled');
      if (total && !loaded.length) throw parts[0].reason;
      missing = total - loaded.length;
      const list = loaded.flatMap((p) => p.value);
      store = makeStore(list);
      loadedKey = missing ? '' : key;  // 欠けがあれば、次の再読込でもう一度読む
      const latest = list.reduce((max, a) => Math.max(max, Date.parse(a.fetchedAt) || 0), 0);
      postMessage({ type: 'loaded', count: list.length, latest });
      if (cache) {
        // 一覧からなくなった古い月を端末からも消す
        const keep = new Set(['index.json', ...index.months.map((m) => m.month + '.json')]);
        for (const req of await cache.keys()) {
          if (!keep.has(new URL(req.url).pathname.split('/').pop())) await cache.delete(req);
        }
      }
      const current = store;
      prepare(current, () => new Promise((r) => setTimeout(() => r(store === current), 0)));
    }
    setStatus(missing ? `${missing}か月分を読み込めませんでした。「最新データを再読込」を押してください`
      : offline ? 'オフライン: 保存した記事を表示しています'
      : store.articles.length ? '読み込み完了' : 'まだ記事がありません(初回のActions実行を待ってください)');
  } catch (e) {
    // 再読込に失敗しても、すでに読み込んだ記事はそのまま使えるように残す
    setStatus('データの読み込みに失敗しました: ' + e.message);
  }
  loading = false;
  if (waiting) {
    const next = waiting;
    waiting = null;
    runSearch(next);
  }
}

/* ---------- 画面とのやりとり ---------- */

function sendPage(page) {
  const { id, found, word } = result;
  const totalPages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const current = Math.min(Math.max(1, page), totalPages);
  const start = (current - 1) * PAGE_SIZE;
  const re = new RegExp(wordPattern(word), 'gi');
  postMessage({
    type: 'result', id, word, page: current, totalPages, start, total: found.length,
    // parts は [ふつうの文字, 強調する単語, ふつうの文字, …] の順
    items: found.slice(start, start + PAGE_SIZE).map(({ sentence, article }) =>
      ({ parts: sentence.split(re), tag: article.tag, pubDate: article.pubDate, link: article.link })),
  });
}

function runSearch({ id, word }) {
  if (!store && loading) { waiting = { id, word }; return; }
  if (!store || !store.articles.length) { postMessage({ type: 'result', id, word, noData: true }); return; }
  result = { id, word, found: search(store, word) };
  sendPage(1);
}

self.onmessage = ({ data }) => {
  if (data.type === 'load') loadData();
  else if (data.type === 'search') runSearch(data);
  else if (data.type === 'page' && data.id === result.id) sendPage(data.page);
};
