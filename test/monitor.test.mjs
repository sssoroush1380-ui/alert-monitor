import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strip, parseChannel, parseNews, chunk, fingerprint } from '../monitor.mjs';

test('strip decodes entities', () => {
  assert.equal(strip('a&amp;b &#1575; &#x627; <b>x</b><br/>y'), 'a&b ا ا x y');
});

test('parseChannel', () => {
  const html = `<div class="tgme_widget_message_wrap"><div data-post="Chan/12">
    <div class="tgme_widget_message_text js-message_text">Explosion in <b>Tehran</b></div>
    <time datetime="2026-11-06T10:00:00+00:00"></time></div></div>`;
  const [p] = parseChannel(html);
  assert.equal(p.id, 'Chan/12');
  assert.equal(p.text, 'Explosion in Tehran');
  assert.equal(p.ts, Date.parse('2026-11-06T10:00:00Z'));
});

test('parseNews strips publisher suffix', () => {
  const xml = `<rss><channel><item><title>Israel strikes Iran - Reuters</title>
    <link>https://x/1</link><pubDate>Fri, 06 Nov 2026 10:00:00 GMT</pubDate>
    <source url="https://reuters.com">Reuters</source></item></channel></rss>`;
  const [it] = parseNews(xml);
  assert.equal(it.title, 'Israel strikes Iran');
  assert.equal(it.publisher, 'Reuters');
});

test('chunk splits long messages', () => {
  const parts = chunk('a\n'.repeat(5000), 4000);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4000));
});

test('fingerprint ignores punctuation and spacing differences', () => {
  assert.equal(fingerprint('پیام‌های دریافتی: صدای انفجار!'), fingerprint('پیام های دریافتی  صدای انفجار'));
});
