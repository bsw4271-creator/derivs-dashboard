// 파생 데이터 수집기: node collect.mjs --out out
//   --assets BTC,NVDA   일부 종목만      --no-hl   하이퍼리퀴드 지갑 읽기 생략
//   --accounts 600      읽을 계정 수          --full    내 PC에서만 볼 때: 옵션 표까지 잠그지 않고 저장(공개 저장소에 올리지 말 것)
//   US_OPTIONS_KEY=문구  미국 주식 옵션을 이 문구로 잠가 저장
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ASSETS, VENUES } from './lib/assets.js';
import { makeClient, currentBoard, assetHistory, okxLiquidations, deribitChain, occSeries } from './lib/sources.js';
import { analyze, hlMap } from './lib/analyze.js';
import { fromDeribit, fromOcc, packOcc, unpackOcc, optionSummary, compactChain } from './lib/options.js';
import { seal, unseal, newSalt } from './lib/seal.js';
import { parseHistory, runStudy } from './lib/study.js';
import { scanHyperliquid } from './lib/hlscan.js';
import { sparkPoints } from './lib/layout.js';
import { buildSignals, signalRow, briefText, historyRow, HISTORY_HEAD, sig } from './lib/signals.js';

const H = 3600000;
const pool = async (items, n, fn) => { const it = items[Symbol.iterator](); await Promise.all(Array.from({ length: n }, async () => { for (const x of it) await fn(x); })); };

export async function collect({ c, out, assets = ASSETS, hl = true, accounts = 600, perSecond = 7, pass = '', full = false, now = Date.now(), log = console.log }) {
  const write = async (f, x) => { const p = path.join(out, f); await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, typeof x === 'string' ? x : JSON.stringify(x)); };
  const read = async (f) => { try { return JSON.parse(await fs.readFile(path.join(out, f), 'utf8')); } catch { return null; } };
  const status = {};

  // 1) 지금 시점 OI·펀딩
  const board = await currentBoard(c, assets);
  for (const [v] of VENUES) status[v] = board.errors[v] ?? (Object.keys(board.venues[v] ?? {}).length ? 'ok' : 'empty');
  log('거래소 상태', JSON.stringify(status));
  const open = (v) => status[v] === 'ok';
  const candleOrder = ['binance', 'gate', 'hyperliquid'].filter(open), oi = ['binance', 'bybit', 'okx', 'gate'].filter(open);

  // 2) 시간봉 + OI 이력 → 청산 구간 추정
  // OKX 실제 청산은 최근 24시간만 주므로 시간별로 쌓아 둔다(45일)
  const done = new Map(), failed = {}, liqStore = (await read('liq-okx.json')) ?? {}, oldestHour = Math.floor(now / H) - 45 * 24;
  await pool(assets, 3, async (a) => {
    try {
      const hist = await assetHistory(c, a, { hours: 720, oi, candleOrder });
      if (open('okx')) await okxLiquidations(c, a, { maxPages: 25 }).then((r) => {
        if (!r) return;
        const keep = (liqStore[a.id] ?? []).filter(([t]) => t < r.from && t >= oldestHour), nowH = Math.floor(now / H);
        for (let t = r.from; t <= nowH; t++) keep.push([t, ...(r.hours.get(t) ?? [0, 0])]);
        liqStore[a.id] = keep;
      }).catch((e) => { hist.errors.okxLiq = e.kind || 'error'; });
      const lq = new Map((liqStore[a.id] ?? []).map(([t, l, s]) => [t, [l, s]]));
      if (lq.size) hist.liqOkx = hist.bars.map((b) => lq.get(b[0]) ?? null);
      const venues = Object.fromEntries(Object.entries(board.venues).map(([v, m]) => [v, m[a.id]]).filter(([, x]) => x));
      done.set(a.id, { hist, venues, ...analyze(a, hist, venues) });
    } catch (e) { failed[a.id] = e.message; }
  });
  log(`종목 ${done.size}/${assets.length}`, Object.keys(failed).length ? JSON.stringify(failed) : '');
  if (!done.size) throw new Error('모든 종목 수집 실패');

  // 3) 코인 옵션: 데리비트. 행사가별 표는 화면이 데리비트에서 바로 읽으므로 여기서는 요약만 남긴다(full이면 표도 저장)
  const options = new Map(), chains = new Map(), spot = (id) => done.get(id)?.summary.price, iso = new Date(now).toISOString();
  await pool([...new Set(assets.filter((a) => a.deribit).map((a) => (a.deribit.includes('_') ? 'USDC' : a.deribit)))], 1, async (cur) => {
    try { chains.set(cur, await deribitChain(c, cur === 'USDC' ? 'X_USDC' : cur)); status.deribit ??= 'ok'; } catch (e) { status.deribit = e.kind || 'error'; }
  });
  for (const a of assets.filter((x) => x.deribit && spot(x.id))) {
    const list = chains.get(a.deribit.includes('_') ? 'USDC' : a.deribit);
    if (!list) continue;
    const ex = fromDeribit(list, a.deribit), s = optionSummary(ex, spot(a.id), now, 'Deribit', iso);
    if (!s) continue;
    options.set(a.id, s);
    if (full) await write(`options/${a.id}.json`, { id: a.id, source: 'Deribit', unit: a.id, asOf: iso, spot: spot(a.id), summary: s, chain: compactChain(ex, spot(a.id), now) });
  }

  // 미국 주식 옵션: OCC. 재배포할 수 없는 자료라 암호문구(pass)가 있으면 us/에 잠가서만 저장하고, 없으면 아예 읽지 않는다.
  // full은 내 PC에서만 볼 때 쓴다(잠그지 않음). OI는 하루 한 번 바뀌므로 6시간마다 새로 받는다.
  let usHistory = {};
  if (pass || full) {
    const salt = newSalt(), lock = !full, sum = {}, bad = [];
    const put = async (f, x) => write(f, lock ? await seal(pass, x, salt) : x);
    const get = async (f) => { const x = await read(f); try { return x?.sealed ? await unseal(pass, x) : x; } catch { return null; } }; // 문구를 바꿨으면 새로 받는다
    const history = usHistory = (await get('us/history.json')) ?? {};
    await pool(assets.filter((a) => a.occ && spot(a.id)), 2, async (a) => {
      const f = `us/${a.id}.json`; let d = await get(f), fresh = false;
      if (!d || now - Date.parse(d.asOf) >= 6 * H) {
        try { const rows = packOcc(fromOcc(await occSeries(c, a.occ), a.occ)); if (rows.length) { d = { id: a.id, asOf: iso, rows }; fresh = true; await put(f, d); } } catch { bad.push(a.id); }
      }
      const s = d && optionSummary(unpackOcc(d.rows), spot(a.id), now, 'OCC', d.asOf);
      if (!s) return;
      sum[a.id] = s;
      if (!lock) options.set(a.id, s);
      if (fresh) history[a.id] = [...(history[a.id] ?? []).filter((x) => x[0].slice(0, 10) !== iso.slice(0, 10)), [`${iso.slice(0, 16)}Z`, sig(spot(a.id), 6), s.pcOi, s.week.expiry, s.week.maxPain, s.callWall45d, s.putWall45d]];
    });
    await put('us/summary.json', { t: now, assets: sum });
    await put('us/history.json', history);
    status.occ = !bad.length ? 'ok' : Object.keys(sum).length ? `일부 실패 (${bad.join(', ')})` : '실패';
  } else { status.occ = 'off'; await fs.rm(path.join(out, 'us'), { recursive: true, force: true }); }
  log('옵션', options.size, status.deribit, status.occ);

  // 4) 하이퍼리퀴드 상위 계정의 실제 청산가
  const hlOut = {};
  if (hl && open('hyperliquid')) {
    try {
      const scan = await scanHyperliquid(c, assets.filter((a) => a.hl).map((a) => a.hl), { accounts, perSecond, log });
      for (const a of assets) {
        const v = board.venues.hyperliquid?.[a.id];
        if (!v || !scan.pos[a.hl]?.length || !spot(a.id)) continue;
        const m = hlMap(scan.pos[a.hl], v.px, v.oi), k = a.hlScale ? spot(a.id) / v.px : 1, fix = (l) => l.map((x) => ({ ...x, price: x.price * k }));
        hlOut[a.id] = { ...m, bins: m.bins.map((b) => [sig(b[0] * k), b[1], b[2], b[3]]), below: fix(m.below), above: fix(m.above), nearBelow: m.nearBelow && fix([m.nearBelow])[0], nearAbove: m.nearAbove && fix([m.nearAbove])[0], asOf: new Date(scan.t).toISOString() };
      }
      status.hlScan = `ok (${scan.accounts}개 계정, 실패 ${scan.fail})`;
    } catch (e) { status.hlScan = e.kind || e.message; }
  }
  if (!Object.keys(hlOut).length) Object.assign(hlOut, (await read('hl.json'))?.assets ?? {});

  // 5) 저장
  const rows = assets.filter((a) => done.has(a.id)).map((a) => signalRow(a, done.get(a.id).summary, { venues: done.get(a.id).venues, hl: hlOut[a.id], options: options.get(a.id) }));
  const signals = buildSignals({ t: now, rows, sources: status });
  await write('signals.json', signals);
  await write('brief.txt', briefText(signals));
  await write('hl.json', { t: now, assets: hlOut });
  await write('status.json', { t: now, status, failed });
  await write('liq-okx.json', liqStore);
  for (const r of rows) await write(`signals/${r.id}.json`, { schema: signals.schema, generatedAt: signals.generatedAt, notice: signals.notice, ...r });
  for (const [id, d] of done) await write(`asset/${id}.json`, slimHistory(d.hist, d.venues, now));
  // 전체 표의 7일 추세선. 화면만 쓰는 작은 파일이다.
  await write('spark.json', { t: now, stepHours: 4, assets: Object.fromEntries([...done].map(([id, d]) => [id, sparkPoints(d.hist.bars).map((x) => sig(x))])) });
  const month = `history/${new Date(now).toISOString().slice(0, 7)}.csv`, file = path.join(out, month);
  const old = (await fs.readFile(file, 'utf8').catch(() => '')).replace(/^.*\n/, ''); // 첫 줄(항목 이름)은 늘 지금 것으로 쓴다
  await write(month, HISTORY_HEAD + '\n' + old + rows.map((r) => historyRow(now, r)).join('\n') + '\n');

  // 6) 하루 한 번, 쌓인 기록이 가격을 맞혔는지 잰다. 실패해도 수집에는 영향을 주지 않는다.
  try {
    if (!(now - Date.parse((await read('study.json'))?.asOf) < 20 * H)) {
      const dir = path.join(out, 'history'), files = (await fs.readdir(dir)).sort().slice(-2), recs = (await Promise.all(files.map((f) => fs.readFile(path.join(dir, f), 'utf8')))).flatMap(parseHistory);
      await write('study.json', runStudy({ rows: recs, us: usHistory, bars: Object.fromEntries([...done].map(([id, d]) => [id, d.hist.bars])), now }));
    }
  } catch (e) { log('시험을 건너뜀:', e.message); }
  return signals;
}

export function slimHistory(h, venues, t) {
  const s = (x) => (x == null ? null : +(+x).toPrecision(7));
  return { v: 1, id: h.id, t, candleVenue: h.candleVenue, bars: h.bars.map((b) => [b[0], ...b.slice(1).map(s)]), oi: Object.fromEntries(Object.entries(h.oi).map(([k, a]) => [k, a.map(s)])), liq: h.liq, liqOkx: h.liqOkx, venues, errors: h.errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
  const only = arg('assets')?.split(',');
  const c = makeClient({ timeout: 20000, retries: 2, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; derivs-dashboard/1.0; personal use)' } });
  const s = await collect({ c, out: arg('out', 'out'), assets: only ? ASSETS.filter((a) => only.includes(a.id)) : ASSETS, hl: !process.argv.includes('--no-hl'), accounts: +arg('accounts', 600), pass: (process.env.US_OPTIONS_KEY ?? '').trim(), full: process.argv.includes('--full') });
  console.log(`완료: ${Object.keys(s.assets).length}개 종목 · ${JSON.stringify(s.sources)}`);
}
