// 実行: node tests/store.test.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { add, dedupeBody, load, save } from '../scripts/store.mjs';

const art = (n, month, body, description = 'Desc.') =>
  ({ title: 'T' + n, description, body, link: 'l' + n, pubDate: '', tag: 'UK', fetchedAt: `${month}-10T00:00:00.000Z` });
const dir = mkdtempSync(join(tmpdir(), 'bbc-'));
const read = (f) => JSON.parse(readFileSync(join(dir, f), 'utf-8'));

// 小数や略語、句点のない末尾を壊さず、重複した文だけを除く
const seen = new Set(['Boilerplate text here.']);
assert.equal(dedupeBody(art(0, '2026-01', 'It cost £3.5m at bbc.com today. Boilerplate text here. No full stop'), seen).body,
  'It cost £3.5m at bbc.com today. No full stop');
// 説明文が句点で終わらないときは、つながって見える最初の文を残す
assert.equal(dedupeBody(art(0, '2026-01', 'Boilerplate text here. New one.', 'No stop'), seen).body, 'Boilerplate text here. New one.');

// 分割前のファイルから移し、元のファイルを消す
writeFileSync(join(dir, 'articles.json'), JSON.stringify([art(1, '2026-02', 'Same line. B.'), art(2, '2026-01', 'Same line. A.')]));
let s = load(dir);
assert.equal(save(s, 100), 2);
assert.ok(!existsSync(join(dir, 'articles.json')));
assert.deepEqual(read('index.json').months.map((m) => m.month), ['2026-02', '2026-01']);
assert.equal(read('2026-01.json')[0].body, 'A.');

// 新しい記事を足しても、前の月の版は変わらない。同じ記事は二度入らない
const before = read('index.json').months;
s = load(dir);
assert.equal(add(s, art(1, '2026-02', 'x')), false);
assert.equal(add(s, art(3, '2026-02', 'Same line. C.')), true);
save(s, 100);
const after = read('index.json').months;
assert.equal(after[1].v, before[1].v);
assert.notEqual(after[0].v, before[0].v);

// 古い月は、下限の件数を割らないときだけ消える
save(load(dir), 3);
assert.ok(existsSync(join(dir, '2026-01.json')));
assert.equal(save(load(dir), 2), 2);
assert.ok(!existsSync(join(dir, '2026-01.json')));

console.log('すべてのテストに通りました');
