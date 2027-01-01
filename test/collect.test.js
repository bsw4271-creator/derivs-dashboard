import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collect } from '../collect.mjs';
import { ASSETS } from '../lib/assets.js';
import { currentBoard, assetHistory, align, makeClient } from '../lib/sources.js';
import { HISTORY_HEAD } from '../lib/signals.js';
import { seal, unseal } from '../lib/seal.js';
import { makeReplay } from './replay.js';
import { fakeHist, occText } from './helpers.js';

const IDS = ['BTC', 'HYPE', 'NVDA', 'SPY', 'SKHYNIX'], assets = ASSETS.filter((a) => IDS.includes(a.id)), now = Date.now(), hist = fakeHist(IDS, now), hour = Math.floor(now / 3600000);
const d = (n) => new Date(now + n * 864e5).toISOString().slice(0, 10).split('-').map(Number);
const occ = Object.fromEntries(['NVDA', 'SPY'].map((s) => { const px = hist[s].bars.at(-1)[4]; return [s, occText(s, [3, 10, 30].flatMap((n) => [0.9, 0.95, 1, 1.05, 1.1].map((k) => [s, ...d(n), Math.round(px * k), 100 * n, 80 * n])))]; }));
const px = hist.BTC.bars.at(-1)[4], M = 'JAN,FEB,MAR,APR,MAY,JUN,JUL,AUG,SEP,OCT,NOV,DEC'.split(',');
const opt = { BTC: [3, 10].flatMap((n) => [0.9, 1, 1.1].flatMap((k) => ['C', 'P'].map((s) => { const [y, m, dd] = d(n); return { instrument_name: `BTC-${dd}${M[m - 1]}${y - 2000}-${Math.round((px * k) / 1000) * 1000}-${s}`, open_interest: 10, mark_iv: 60, mark_price: 0.02, underlying_price: px, volume_usd: 5 }; }))) };
const hlPos = { BTC: [[2, px * 0.8], [-3, px * 1.2]], 'xyz:NVDA': [[10, hist.NVDA.bars.at(-1)[4] * 0.7]], 'xyz:SP500': [[1, hist.SPY.bars.at(-1)[4] * 10 * 0.9]] };
const okxLiq = { BTC: { h: { [hour - 1]: [50000, 20000], [hour - 2]: [10000, 0] } } };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'derivs-')), J = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const mk = (o = {}) => makeReplay({ hist, opt, occ, hlPos, okxLiq, ...o }), quiet = { accounts: 20, perSecond: 2000, log() {}, assets, now };

test('OI를 한쪽 기준으로 맞춘다(거래소가 두 배로 줘도 원래 값)', async () => {
  const { venues, errors } = await currentBoard(mk(), assets);
  assert.deepEqual(errors, {});
  for (const [v, m] of Object.entries(venues)) for (const id of IDS) assert.ok(Math.abs(m[id].oi / hist[id].venues[v].oi - 1) < 1e-6, `${v} ${id}`);
  assert.ok(Math.abs(venues.hyperliquid.BTC.f8 - 0.004) < 1e-9 && Math.abs(venues.gate.BTC.f8 - 0.012) < 1e-9);
});
test('이력: 정각 값이 바로 앞 봉의 끝 값으로 붙는다', async () => {
  const h = await assetHistory(mk(), assets[0], { hours: 720 });
  assert.equal(h.bars.length, 720); assert.ok(Math.abs(h.oi.binance.at(-2) / hist.BTC.oi.binance.at(-2) - 1) < 1e-9 && Math.abs(h.oi.gate.at(-1) / hist.BTC.oi.gate.at(-1) - 1) < 1e-9);
  assert.equal(align([[1], [2], [3]], new Map([[3, 5]])), null); assert.deepEqual(align([[1], [2], [3]], new Map([[1, 5], [3, 6]])), [5, 5, 6]);
});
test('처음부터 끝까지: 봇 파일이 모두 만들어진다', async () => {
  const dir = tmp(), s = await collect({ c: mk(), out: dir, ...quiet });
  assert.deepEqual(Object.keys(s.assets).sort(), [...IDS].sort());
  const b = J(dir, 'signals/BTC.json');
  assert.equal(b.schema, 'derivs-dashboard/signals@1'); assert.equal(b.coverage.length, 6); assert.ok(b.liqEst.within[5].longUsd >= 0 && b.options.source === 'Deribit' && b.options.week.atmIv === 60);
  assert.equal(b.hlWhales.below[0].distPct, -20); assert.equal(b.liqEst.calibratedBy, 'gate30d+okx');
  assert.equal(J(dir, 'signals/SKHYNIX.json').options, null);
  assert.ok(Math.abs(J(dir, 'signals/SPY.json').hlWhales.below[0].distPct + 10) < 0.01); // 지수 → ETF 단위 환산
  const sp = JSON.parse(fs.readFileSync(path.join(dir, 'spark.json'), 'utf8')); assert.deepEqual(Object.keys(sp.assets).sort(), [...IDS].sort()); for (const v of Object.values(sp.assets)) assert.ok(v.length > 2 && v.length <= 43 && v.every((x) => x > 0));
  const brief = fs.readFileSync(path.join(dir, 'brief.txt'), 'utf8'); assert.equal(brief.trim().split('\n').length, 2 + IDS.length); assert.ok(brief.length < 2000);
  assert.ok(!JSON.stringify(s).includes('0x'), '지갑 주소가 새면 안 된다'); assert.ok(!/NaN|Infinity|undefined/.test(JSON.stringify(s) + brief));
});
test('바이낸스·바이비트가 막힌 서버에서도 돌아가고, 빠진 곳을 밝힌다', async () => {
  const dir = tmp(), s = await collect({ c: mk({ blocked: ['binance', 'bybit'] }), out: dir, ...quiet });
  assert.equal(s.sources.binance, 'blocked'); assert.deepEqual(s.assets.BTC.coverage, ['gate', 'okx', 'bitget', 'hyperliquid']); assert.ok(s.assets.BTC.liqEst.below.length > 0);
  assert.equal(J(dir, 'asset/BTC.json').candleVenue, 'gate');
  // 바이낸스가 빠진 OI 증감으로는 흐름을 말하지 않는다
  assert.ok(Object.values(s.assets).every((a) => a.regime === null && !a.oiChgVenues.includes('binance')));
  const brief = fs.readFileSync(path.join(dir, 'brief.txt'), 'utf8').split('\n'); assert.match(brief[0], /증감과 흐름은 싣지 않음/); assert.ok(!brief[1].includes('흐름')); assert.equal(brief[2].split(' | ').length, brief[1].split(' | ').length);
  const all = tmp(), f = await collect({ c: mk(), out: all, ...quiet }); assert.ok(f.assets.BTC.regime); const b2 = fs.readFileSync(path.join(all, 'brief.txt'), 'utf8').split('\n'); assert.ok(b2[1].includes('흐름')); assert.equal(b2[2].split(' | ').length, b2[1].split(' | ').length);
});
test('두 번째 실행: 기록은 쌓이고, OKX 청산은 이어 붙는다', async () => {
  const dir = tmp(); await collect({ c: mk(), out: dir, ...quiet });
  const c = mk({ okxLiq: { BTC: { h: { [hour]: [7, 0], [hour - 1]: [50000, 20000] } } } }); await collect({ c, out: dir, ...quiet, now: now + 60000 });
  const file = fs.readdirSync(path.join(dir, 'history'))[0], lines = fs.readFileSync(path.join(dir, 'history', file), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1 + 2 * IDS.length); assert.ok(lines.every((l) => l.split(',').length === HISTORY_HEAD.split(',').length));
  assert.deepEqual(J(dir, 'liq-okx.json').BTC.find((x) => x[0] === hour), [hour, 7, 0]);
});
// 미국 주식 옵션(OCC)은 재배포할 수 없는 자료라 공개로 나가는 파일에 한 글자도 섞이면 안 된다
const every = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile());
test('암호문구가 없으면 OCC를 읽지 않고, 남아 있던 파일도 지운다', async () => {
  const dir = tmp(), c = mk(); fs.mkdirSync(path.join(dir, 'us')); fs.writeFileSync(path.join(dir, 'us/NVDA.json'), '{}');
  const s = await collect({ c, out: dir, ...quiet });
  assert.equal(c.calls.occ, undefined); assert.equal(s.sources.occ, 'off'); assert.equal(s.assets.NVDA.options, null); assert.equal(s.assets.BTC.options.source, 'Deribit');
  assert.deepEqual(every(dir).filter((f) => /^(us|options)/.test(f)), []);
});
test('암호문구가 있으면 잠긴 파일로만 저장하고, 공개 파일에는 흔적이 없다', async () => {
  const dir = tmp(), c = mk(), pass = ' 새 문구 1234 ', s = await collect({ c, out: dir, ...quiet, pass });
  assert.equal(s.sources.occ, 'ok'); assert.equal(c.calls.occ, 2); assert.equal(s.assets.NVDA.options, null); assert.equal(J(dir, 'signals/SPY.json').options, null);
  assert.deepEqual(every(dir).filter((f) => f.startsWith('us')).sort(), ['us/NVDA.json', 'us/SPY.json', 'us/history.json', 'us/summary.json']);
  for (const f of every(dir)) { const t = fs.readFileSync(path.join(dir, f), 'utf8'); if (f.startsWith('us')) assert.deepEqual(Object.keys(JSON.parse(t)), ['sealed', 'salt', 'iv', 'ct'], f); else assert.ok(!t.includes('"OCC"') && !t.includes('계약'), f); }
  const sum = await unseal('새 문구 1234', J(dir, 'us/summary.json')); assert.deepEqual(Object.keys(sum.assets).sort(), ['NVDA', 'SPY']); assert.equal(sum.assets.NVDA.pcOi, 0.8);
  assert.equal((await unseal(pass, J(dir, 'us/NVDA.json'))).rows.length, 3); await assert.rejects(unseal('틀린 문구', J(dir, 'us/NVDA.json')));
  // 6시간 안에는 다시 받지 않고, 지나면 다시 받고, 문구를 바꾸면 바로 다시 받는다
  const c2 = mk(); await collect({ c: c2, out: dir, ...quiet, pass, now: now + 3600e3 }); assert.equal(c2.calls.occ, undefined);
  const c3 = mk(); await collect({ c: c3, out: dir, ...quiet, pass: '바꾼 문구', now: now + 7200e3 }); assert.equal(c3.calls.occ, 2);
  const c4 = mk(); await collect({ c: c4, out: dir, ...quiet, pass: '바꾼 문구', now: now + 9 * 3600e3 }); assert.equal(c4.calls.occ, 2);
  const h = await unseal('바꾼 문구', J(dir, 'us/history.json')), days = new Set([now + 7200e3, now + 9 * 3600e3].map((t) => new Date(t).toISOString().slice(0, 10))); assert.equal(h.NVDA.length, days.size); assert.equal(h.NVDA[0].length, 7);
});
test('full: 내 PC에서는 잠그지 않고 모두 저장한다', async () => {
  const dir = tmp(), s = await collect({ c: mk(), out: dir, ...quiet, full: true });
  assert.equal(s.assets.NVDA.options.source, 'OCC'); assert.equal(J(dir, 'us/NVDA.json').rows.length, 3); assert.equal(J(dir, 'options/BTC.json').chain.length, 2);
});
test('잠그고 열기', async () => {
  const data = { 한글: [1, 2.5, null], big: 'x'.repeat(50000) }, box = await seal('문구', data);
  assert.deepEqual(await unseal('문구', box), data); assert.ok(JSON.stringify(box).length < 2000); assert.notEqual((await seal('문구', data)).ct, box.ct);
});
test('기록 항목이 늘어도 지난 줄을 지우지 않고, 하루 한 번 시험 결과를 남긴다', async () => {
  const dir = tmp(), month = `history/${new Date(now).toISOString().slice(0, 7)}.csv`; fs.mkdirSync(path.join(dir, 'history'));
  fs.writeFileSync(path.join(dir, month), 't,id,price\n2026-12-01T00:00Z,BTC,100\n');
  await collect({ c: mk(), out: dir, ...quiet, hl: true, perSecond: 1000 });
  const l = fs.readFileSync(path.join(dir, month), 'utf8').trim().split('\n'); assert.equal(l[0], HISTORY_HEAD); assert.equal(l[1], '2026-12-01T00:00Z,BTC,100'); assert.ok(l.length > 2);
  const cols = HISTORY_HEAD.split(','), btc = l.slice(2).map((x) => x.split(',')).find((x) => x[1] === 'BTC'); assert.equal(btc.length, cols.length);
  for (const k of ['putWall45d', 'callWall45d']) assert.ok(+btc[cols.indexOf(k)] > 0, k);
  const st = J(dir, 'study.json'); assert.deepEqual(Object.keys(st.sources), ['est', 'whales', 'walls', 'maxPain']);
  await collect({ c: mk(), out: dir, ...quiet, now: now + 3600e3 }); assert.equal(J(dir, 'study.json').asOf, st.asOf);
  await collect({ c: mk(), out: dir, ...quiet, now: now + 21 * 3600e3 }); assert.notEqual(J(dir, 'study.json').asOf, st.asOf);
});
test('옵션·지갑 읽기가 모두 실패해도 나머지는 저장한다', async () => {
  const dir = tmp(), s = await collect({ c: mk({ blocked: ['deribit', 'occ'], hlPos: {} }), out: dir, ...quiet, pass: 'x' });
  assert.equal(s.assets.BTC.options, null); assert.equal(s.sources.deribit, 'blocked'); assert.equal(s.sources.occ, '실패'); assert.ok(s.assets.BTC.oiUsd > 0);
});
test('모든 거래소가 막히면 실패로 끝난다', async () => { await assert.rejects(collect({ c: mk({ blocked: ['binance', 'bybit', 'okx', 'gate', 'bitget', 'hyperliquid'] }), out: tmp(), ...quiet }), /모든 종목/); });
test('잠깐의 오류는 다시 시도하고, 막힌 곳은 바로 포기한다', async () => {
  const run = async (codes) => { let n = 0; const c = makeClient({ retries: 2, wait: 1, fetchFn: async () => { const s = codes[Math.min(n++, codes.length - 1)]; return new Response('{"a":1}', { status: s }); } }); try { return [(await c.json('https://x.test')).a, n]; } catch (e) { return [e.kind, n]; } };
  assert.deepEqual(await run([503, 429, 200]), [1, 3]); assert.deepEqual(await run([500]), ['server', 3]); assert.deepEqual(await run([451]), ['blocked', 1]); assert.deepEqual(await run([404]), ['http', 1]);
});
