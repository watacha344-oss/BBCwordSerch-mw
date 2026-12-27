// 実行: node tests/split.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf-8');
const src = html.slice(html.indexOf('const ABBREVIATION'), html.indexOf('function escapeHtml'));
const split = new Function(src + '; return splitSentences;')();

const same = (...sentences) => assert.deepEqual(split(sentences.join(' ')), sentences);
same('It cost £3.5m today.', 'Prices rose 0.2% in May.');
same('Read more on bbc.com or the app.', 'Email us at a.b@bbc.co.uk now.');
same('Mr. Smith met Dr. Jones there.', 'The U.S. Senate voted on it.', 'It ended at 5 p.m. on Friday.');
same('"We won the game."', '"What a great day!" he said loudly.', 'Then they left home.');
assert.deepEqual(split("I don&#x27;t know why. She&#x27;s here now."), ["I don't know why.", "She's here now."]);
assert.deepEqual(split('The first one is complete. This one was cut off in the'), ['The first one is complete.']);
assert.deepEqual(split('No full stop at all'), ['No full stop at all']);

// iPadの ’ でも、ふつうの ' でも同じ文が見つかる
const patternSrc = html.slice(html.indexOf('function wordPattern'), html.indexOf('function highlightWord'));
const wordPattern = new Function(patternSrc + '; return wordPattern;')();
for (const typed of ["don't", 'don’t']) {
  const re = new RegExp(wordPattern(typed), 'i');
  assert.ok(re.test("I don't know.") && re.test('I don’t know.') && !re.test('I dont know.'));
}
console.log('すべてのテストに通りました');
