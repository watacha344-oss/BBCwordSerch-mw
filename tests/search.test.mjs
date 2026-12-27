// 実行: node tests/search.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// ブラウザ用のファイルなので、中の関数だけを取り出して試す
const src = readFileSync(new URL('../search-worker.js', import.meta.url), 'utf-8');
const { splitSentences: split, makeStore, prepare, search } =
  new Function('self', src + '; return { splitSentences, makeStore, prepare, search };')({});

const same = (...sentences) => assert.deepEqual(split(sentences.join(' ')), sentences);
same('It cost £3.5m today.', 'Prices rose 0.2% in May.');
same('Read more on bbc.com or the app.', 'Email us at a.b@bbc.co.uk now.');
same('Mr. Smith met Dr. Jones there.', 'The U.S. Senate voted on it.', 'It ended at 5 p.m. on Friday.');
same('"We won the game."', '"What a great day!" he said loudly.', 'Then they left home.');
assert.deepEqual(split('The first one is complete. This one was cut off in the'), ['The first one is complete.']);
assert.deepEqual(split('No full stop at all'), ['No full stop at all']);

// 準備の前と後で、同じ結果が同じ順番で出る。’ と ' は区別せず、同じ文は1回だけ出る
const art = (n, body) => ({ title: 'Title ' + n, description: 'Some description here.', body, link: 'l' + n, tag: 'UK', pubDate: `2026-12-0${n}` });
const store = makeStore([
  art(1, 'I don&#x27;t know why. The same line here.'),
  art(2, 'They don’t like it. The same line here. I dont care at all.'),
]);
const run = (w) => search(store, w).map((r) => r.article.link + ' ' + r.sentence);
const words = ["don't", 'don’t', 'same line', 'DONT', 'zzz'];
const before = words.map(run);
assert.deepEqual(before[0], ['l2 They don’t like it.', "l1 I don't know why."]);
assert.deepEqual(before[1], before[0]);
assert.deepEqual(before[2], ['l2 The same line here.']);
assert.deepEqual(before[3], ['l2 I dont care at all.']);
assert.deepEqual(before[4], []);
await prepare(store, async () => true);
assert.ok(store.ready);
assert.deepEqual(words.map(run), before);
console.log('すべてのテストに通りました');
