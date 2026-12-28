// 実行: node tests/security.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isBbcUrl, parseRss, stripHtml } from '../scripts/fetch-articles.mjs';

// 記号に置きかえて書かれたタグが、タグとして生き返らない
assert.equal(stripHtml('a &lt;img src=x onerror=alert(1)&gt; b'), 'a b');
assert.equal(stripHtml('<![CDATA[Tom &amp; <b>Jerry</b>]]>'), 'Tom & Jerry');

// 取りに行くのは BBC だけ
for (const u of ['https://www.bbc.co.uk/news/articles/a', 'https://www.bbc.com/news/a']) assert.ok(isBbcUrl(u), u);
for (const u of ['javascript:alert(1)', 'data:text/html,x', 'http://169.254.169.254/', 'https://bbc.co.uk.evil.com/', 'https://evilbbc.com/', '']) assert.ok(!isBbcUrl(u), u);
assert.equal(parseRss('<item><title>T</title><link>https://www.bbc.co.uk/x</link></item>', 'UK')[0].link, 'https://www.bbc.co.uk/x');

// 画面のリンクは http / https だけ
const csp = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")).headers.flatMap((h) => h.headers).find((h) => h.key === "Content-Security-Policy").value;
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const meta = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
assert.equal(meta + "; frame-ancestors 'none'", csp, "index.html と vercel.json の CSP がずれている");
const connect = csp.match(/connect-src ([^;]+)/)[1];
// Service Worker が取りに行くフォントは connect-src で許可しないと、2回目の表示から消える
for (const host of ["https://fonts.googleapis.com", "https://fonts.gstatic.com"]) assert.ok(connect.includes(host), host);

globalThis.location = { href: 'https://example.com/' };
const safeHttpUrl = new Function(html.match(/function safeHttpUrl[\s\S]*?\n\}/)[0] + '; return safeHttpUrl;')();
assert.equal(safeHttpUrl('javascript:alert(1)'), null);
assert.equal(safeHttpUrl('https://www.bbc.co.uk/x'), 'https://www.bbc.co.uk/x');

console.log('すべてのテストに通りました');
