import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { newsMatch, tgMatch } from '../rules.mjs';

const real = JSON.parse(fs.readFileSync(new URL('./fixtures/real-examples.json', import.meta.url)));

test('real channel posts about attacks on Iran are flagged', () => {
  for (const p of real.tgPositive) assert.ok(tgMatch(p.text), `${p.id}: ${p.text.slice(0, 80)}`);
});

test('real channel posts that are talk, or Iran attacking others, are ignored', () => {
  for (const p of real.tgNegative) assert.equal(tgMatch(p.text), null, `${p.id}: ${p.text.slice(0, 80)}`);
});

test('real headlines about attacks on Iran are flagged', () => {
  for (const t of real.newsPositive) assert.ok(newsMatch(t), t);
});

test('real headlines that are talk, analysis, or Iran attacking others are ignored', () => {
  for (const t of real.newsNegative) assert.equal(newsMatch(t), null, t);
});

test('reports the place', () => {
  assert.equal(newsMatch('Israel strikes Iran').place, 'iran');
  assert.equal(newsMatch('Explosions heard in Isfahan').place, 'isfahan');
  assert.equal(tgMatch('پیام‌های دریافتی: همین الان صدای انفجار در اصفهان').place, 'اصفهان');
  assert.equal(tgMatch('پیام‌های دریافتی: همین الان صدای انفجار در اصفهان').kind, 'eyewitness');
});

test('direction matters', () => {
  assert.ok(newsMatch('US launches airstrikes on Iranian nuclear site at Natanz'));
  assert.equal(newsMatch('Iran launches missiles at Israel'), null);
  assert.equal(newsMatch('Iran tells us it will respond to attack'), null);
  assert.equal(newsMatch('Israel strikes Gaza'), null);
});

test('Persian names do not match inside other words', () => {
  // "قم" inside "رقم", "لار" inside "دلار"
  assert.equal(tgMatch('انفجار رقم دلار در بازار'), null);
});

test('Arabic letter variants are normalised', () => {
  assert.ok(tgMatch('صداي انفجار در تهران')); // Arabic yeh
});

test('earthquakes and gas explosions are ignored', () => {
  assert.equal(tgMatch('صدای انفجار و زمین لرزه در تهران'), null);
  assert.equal(tgMatch('انفجار گاز در ساختمانی در کرمان'), null);
});
