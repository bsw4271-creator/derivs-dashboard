import { MODE, DATA } from './config.js';
import { ASSETS, GROUPS, VENUES, byId } from './lib/assets.js';
import { makeClient, currentBoard, assetHistory, okxLiquidations, alignLiq, deribitChain } from './lib/sources.js';
import { analyze, REGIME_TEXT, modelBars, oiChange } from './lib/analyze.js';
import { fromDeribit, unpackOcc, optionSummary, compactChain } from './lib/options.js';
import { unseal } from './lib/seal.js';
import { signalRow, FIELDS } from './lib/signals.js';
import { h, fill, fmtK, fmtPx, fmtUsd, fmtPct, fmtQty, tone, time, full } from './format.js';
import { heatmap, liqBars, split, marketMap, spark, timeChart, whaleChart, smile, rampCss, redrawAll } from './charts.js';

const $ = (id) => document.getElementById(id);
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('derivs.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('derivs.' + k, JSON.stringify(v)); } catch { /* 저장이 막힌 환경 */ } } };
const client = makeClient({ timeout: 12000, retries: 1, wait: 700 });
const TABS = ['liq', 'oi', 'options', 'board', 'bots'];
const st = { id: byId[store.get('id')] ? store.get('id') : 'BTC', hours: store.get('hours', 168), tab: 'liq', live: MODE === 'live', board: null, boardAt: 0, hist: new Map(), opt: new Map(), done: new Map(), flow: new Map(), signals: null, hl: null, expiry: null, allStrikes: false, sort: ['oiUsd', -1], group: store.get('group', 'all'), spark: null, busy: 0 };
const small = matchMedia('(max-width: 600px)');
const exp = (d) => d.slice(5).split('-').map(Number).join('/'); // 만기일은 시차로 바꾸지 않고 현지 날짜 그대로
const color = Object.fromEntries(VENUES.map(([v], i) => [v, `var(--v${i + 1})`])), vname = Object.fromEntries(VENUES);

// ── 읽기 ─────────────────────────────────────────
const saved = async (f) => { const r = await fetch(DATA + f, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${f} ${r.status}`); return r.json(); };
const quiet = (p) => p.catch(() => null);
const hot = (f) => Math.abs(f ?? 0) >= 0.03; // 8시간 펀딩이 흔한 기본값(0.01%)의 세 배 이상

async function loadBoard() {
  if (st.live) {
    const b = await currentBoard(client, ASSETS);
    if (Object.keys(b.venues).length) { st.board = b; st.boardAt = Date.now(); return; }
    st.live = false; // 거래소에 하나도 닿지 않으면 저장 자료로
  }
  const s = st.signals ?? (await saved('signals.json'));
  st.board = { venues: {}, errors: {}, saved: s }; st.boardAt = Date.parse(s.generatedAt);
}
const venuesOf = (id) => Object.fromEntries(Object.entries(st.board?.venues ?? {}).map(([v, m]) => [v, m[id]]).filter(([, x]) => x));

async function loadAsset(id) {
  const a = byId[id];
  if (!st.live) {
    if (!st.hist.has(id)) st.hist.set(id, await saved(`asset/${id}.json`));
    return;
  }
  const [hist, old] = await Promise.all([assetHistory(client, a, { hours: 720 }), st.hist.get(id)?.liqOkx ? null : quiet(saved(`asset/${id}.json`))]);
  const prev = st.hist.get(id)?.okxMap ?? new Map((old?.bars ?? []).map((b, i) => [b[0], old.liqOkx?.[i]]).filter(([, v]) => v));
  hist.okxMap = prev; hist.liqOkx = prev.size ? hist.bars.map((b) => prev.get(b[0]) ?? null) : null;
  st.hist.set(id, hist);
  // OKX 실제 청산은 여러 번 나눠 읽어야 해서 화면을 먼저 그린 뒤 보탠다
  okxLiquidations(client, a, { maxPages: 10 }).then((r) => {
    if (!r || st.hist.get(id) !== hist) return;
    const now = alignLiq(hist.bars, r);
    hist.bars.forEach((b, i) => { if (now[i]) prev.set(b[0], now[i]); });
    hist.liqOkx = hist.bars.map((b) => prev.get(b[0]) ?? null);
    st.done.delete(id); if (st.id === id) render();
  }).catch(() => {});
}
async function loadOptions(id, spot) {
  const a = byId[id];
  if (!a.deribit && !a.occ) return st.opt.set(id, null);
  try {
    const t = st.live ? Date.now() : st.boardAt, make = (ex, source, unit, asOf, more) => { const s = optionSummary(ex, spot, t, source, asOf); return s && { source, unit, asOf, spot, summary: s, chain: compactChain(ex, spot, t), ...more }; };
    if (a.occ) { const d = await openUs(`us/${id}.json`); return st.opt.set(id, d.locked ? d : make(unpackOcc(d.rows), 'OCC', '계약', d.asOf, { asOfText: d.asOfText })); }
    st.opt.set(id, st.live ? make(fromDeribit(await deribitChain(client, a.deribit), a.deribit), 'Deribit', id, new Date(t).toISOString()) : await saved(`options/${id}.json`));
  } catch { st.opt.set(id, { error: true }); }
}
// 미국 주식 옵션 파일은 잠겨 있다. 이 기기에 적어 둔 암호문구로 연다.
const usKey = () => st.usKey ?? store.get('usKey');
async function openUs(f) {
  const d = await saved(f), pass = usKey();
  if (!d.sealed) return d;
  if (!pass) return { locked: 'need' };
  try { return await unseal(pass, d); } catch { return { locked: 'wrong' }; }
}
async function loadUsSummary() {
  if (!st.live || !st.signals || !usKey()) return;
  const d = await quiet(openUs('us/summary.json'));
  for (const [id, s] of Object.entries(d?.assets ?? {})) if (st.signals.assets[id]) st.signals.assets[id].options = s;
}

// ── 계산 ─────────────────────────────────────────
function result(id) {
  const hist = st.hist.get(id); if (!hist) return null;
  const keep = id === st.id ? st.hours : 0, old = st.done.get(id);
  if (old && old.keep >= keep) return old;
  const venues = st.live ? venuesOf(id) : hist.venues ?? {}, r = { keep, venues, ...analyze(byId[id], hist, venues, { keep }) };
  st.done.set(id, r); return r;
}
const rowOf = (id) => { const r = result(id); return r ? signalRow(byId[id], r.summary, { venues: r.venues, hl: st.hl?.[id], options: optOf(id) }) : st.signals?.assets[id] ?? null; };

// ── 머리글 ────────────────────────────────────────
function boardPrice(id) {
  const v = venuesOf(id), a = byId[id], m = v.binance ?? v.bybit ?? v.gate ?? v.okx ?? (a.hlScale ? null : v.hyperliquid), s = st.signals?.assets[id];
  return m ? { px: m.px, chg: m.chg } : s ? { px: s.price, chg: s.chg24hPct } : null;
}
function drawPickers() {
  const cur = byId[st.id];
  fill($('groups'), GROUPS.map(([g, name]) => h('button', { 'aria-pressed': g === cur.group, on: { click: () => pick(ASSETS.find((a) => a.group === g).id) } }, name)));
  fill($('assets'), ASSETS.filter((a) => a.group === cur.group).map((a) => { const p = boardPrice(a.id); return h('button', { 'aria-pressed': a.id === st.id, on: { click: () => pick(a.id) } }, a.name, p?.chg != null && h('span', { class: a.id === st.id ? null : tone(p.chg) }, fmtPct(p.chg))); }));
  $('assets').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const optOf = (id) => st.opt.get(id)?.summary ?? st.signals?.assets[id]?.options ?? null;
function headline(a, s) {
  const e = s.liqEst, o = a.occ && optOf(a.id);
  // 미국 주식은 선물 청산보다 옵션 쏠림이 본시장에 더 의미가 있어 앞에 세운다
  if (o?.callWall45d && o?.putWall45d) return `옵션은 콜 ${fmtK(o.callWall45d)}, 풋 ${fmtK(o.putWall45d)}에 가장 많이 몰려 있습니다`; if (!e) return `${a.name} OI 이력이 없어 청산 구간을 계산하지 못했습니다`;
  if (e.skill != null && e.skill < 0.15) return '이 종목은 청산 지도의 신뢰도가 낮습니다. 옵션과 미결제약정을 먼저 보세요';
  const b = e.nearBelow, u = e.nearAbove;
  if (!b || !u) return `가까운 5% 안에 두꺼운 청산 구간이 없습니다`;
  if (b.usd > u.usd * 1.25) return `아래 ${fmtPx(b.price)}에 롱 청산이 더 두껍게 쌓여 있습니다`;
  if (u.usd > b.usd * 1.25) return `위 ${fmtPx(u.price)}에 숏 청산이 더 두껍게 쌓여 있습니다`;
  return `아래 ${fmtPx(b.price)}, 위 ${fmtPx(u.price)}의 청산 규모가 비슷합니다`;
}
function drawLead() {
  const a = byId[st.id], r = result(st.id), s = r?.summary, p = boardPrice(st.id);
  fill($('px'), h('span', null, a.name), h('strong', { class: 'num' }, fmtPx(s?.price ?? p?.px)), h('span', { class: `num ${tone(s?.chg24hPct ?? p?.chg)}` }, fmtPct(s?.chg24hPct ?? p?.chg), h('span', { class: 'dim' }, ' 24시간')));
  if (!s) return;
  $('headline').textContent = headline(a, s);
  const e = s.liqEst, near = e?.nearBelow && e?.nearAbove ? `5% 안에서 가장 두꺼운 곳은 아래 ${fmtPct(e.nearBelow.distPct)}(약 ${fmtUsd(e.nearBelow.usd)}), 위 ${fmtPct(e.nearAbove.distPct)}(약 ${fmtUsd(e.nearAbove.usd)})입니다.` : '';
  $('sub').textContent = `${REGIME_TEXT[s.regime] ?? ''} ${near}`.trim();
  const l = s.liq24h, w = st.hl?.[st.id], wb = w?.below?.[0], wa = w?.above?.[0];
  const fact = (t, v, sub, cls) => h('div', null, h('dt', null, t), h('dd', { class: cls }, v, h('small', null, sub)));
  fill($('facts'),
    fact('미결제약정', fmtUsd(s.oiUsd), `24시간 ${fmtPct(s.oiChg24hPct)}, 4시간 ${fmtPct(s.oiChg4hPct)}`),
    fact('펀딩비 (8시간)', s.funding8hPct == null ? '–' : fmtPct(s.funding8hPct, 3), `${s.funding8hPct > 0 ? '롱이 숏에게 냄' : s.funding8hPct < 0 ? '숏이 롱에게 냄' : '거의 0'}${hot(s.funding8hPct) ? ', 평소보다 큼' : ''}`, hot(s.funding8hPct) ? 'warn' : null),
    fact('실제 청산 (24시간)', l ? fmtUsd(l.longUsd + l.shortUsd) : '–', l ? `롱 ${fmtUsd(l.longUsd)}, 숏 ${fmtUsd(l.shortUsd)}` : ''),
    fact('큰손 청산가 (실측)', w ? (wb ? `아래 ${fmtPct(wb.distPct)}` : wa ? `위 ${fmtPct(wa.distPct)}` : '–') : '–', w ? [wb && fmtUsd(wb.usd), wa && (wb ? `위 ${fmtPct(wa.distPct)} ${fmtUsd(wa.usd)}` : fmtUsd(wa.usd))].filter(Boolean).join(', ') : '하이퍼리퀴드 수집 전'));
}

// ── 탭 1: 청산 ─────────────────────────────────────
function drawLiq() {
  const a = byId[st.id], r = result(st.id); if (!r) return;
  $('range').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.h === st.hours));
  if (!r.model) { fill($('heat'), h('p', { class: 'empty' }, 'OI 이력을 받지 못해 히트맵을 그릴 수 없습니다.')); return; }
  const s = r.summary, e = s.liqEst, cols = r.model.cols.slice(-st.hours), marks = [e.nearAbove, e.nearBelow].filter(Boolean);
  heatmap($('heat'), { bars: r.bars, model: { grid: r.model.grid, cols }, factor: r.factor, price: s.price, marks, label: `${a.name} 청산 히트맵. ${headline(a, s)}` });
  fill($('heat-legend'), h('li', null, '옅음', h('i', { class: 'ramp', style: `background:${rampCss()}` }), '두꺼움'), h('li', null, h('i', { style: 'background:var(--up-fill)' }), '지금 위쪽: 숏 청산'), h('li', null, h('i', { style: 'background:var(--down-fill)' }), '지금 아래쪽: 롱 청산'));
  const liq = r.bars.slice(-st.hours).map((b) => ({ t: b.t, l: b.liq?.[0] ?? 0, s: b.liq?.[1] ?? 0 })), L = liq.reduce((z, x) => z + x.l, 0), S = liq.reduce((z, x) => z + x.s, 0);
  $('liq-range').textContent = `게이트, 최근 ${st.hours / 24}일`;
  fill($('liq-sum'), h('div', { class: 'sides' }, h('div', null, h('span', null, '롱 청산'), h('strong', { class: 'down' }, fmtUsd(L))), h('div', null, h('span', null, '숏 청산'), h('strong', { class: 'up' }, fmtUsd(S)))), L + S > 0 && split(L, S));
  $('liqbars').hidden = !(L + S); $('liq-note').hidden = !(L + S && liqBars($('liqbars'), liq));
  const both = (list, near) => (near && !list.some((x) => Math.abs(x.price / near.price - 1) < 0.006) ? [...list, near] : list).slice().sort((x, y) => y.price - x.price);
  const row = (x, side) => h('tr', null, h('td', null, h('span', { class: side > 0 ? 'up' : 'down' }, side > 0 ? '위' : '아래'), ` ${fmtPx(x.price)}`), h('td', null, fmtPct(x.distPct)), h('td', null, fmtUsd(x.usd)));
  fill($('clusters'), h('thead', null, h('tr', null, h('th', null, '가격'), h('th', null, '거리'), h('th', null, '예상 청산'))), h('tbody', null, both(e.above, e.nearAbove).map((x) => row(x, 1)), h('tr', { class: 'now' }, h('td', null, `지금 ${fmtPx(s.price)}`), h('td'), h('td')), both(e.below, e.nearBelow).map((x) => row(x, -1))));
  fill($('within'), h('thead', null, h('tr', null, h('th', null, '폭'), h('th', null, '내리면 롱 청산'), h('th', null, '오르면 숏 청산'))), h('tbody', null, Object.entries(e.within).map(([p, v]) => h('tr', null, h('td', null, `${p}%`), h('td', null, fmtUsd(v.longUsd)), h('td', null, fmtUsd(v.shortUsd))))));
  const grade = e.skill == null ? '확인 불가' : e.skill >= 0.3 ? '쓸 만함' : e.skill >= 0.15 ? '약함' : '참고만';
  fill($('skill'), h('strong', null, '가격이 어느 쪽으로 갈지는 알려 주지 않습니다.'), ` 3주 시험(2026-12)에서 방향을 맞히는 힘이 확인되지 않았습니다. 청산이 어디서 얼마나 나올지 어림잡는 용도입니다. 모델 신뢰도 ${e.skill ?? '–'} (${grade})는 최근 30일 실제 청산 규모를 얼마나 맞혔는지를 −1~1로 나타낸 값입니다. 금액은 자릿수만 보세요.`, a.group !== 'crypto' && ' 주식·지수·원자재 선물의 청산은 규모가 작아 본시장 가격을 밀 힘은 거의 없습니다.');
  const w = st.hl?.[st.id];
  if (w?.bins?.length) { whaleChart($('whales'), w.bins, s.price); $('whales-note').textContent = `잔고가 큰 계정부터 읽어 롱의 ${w.coverLongPct}%, 숏의 ${w.coverShortPct}%를 담았습니다. ${full(Date.parse(w.asOf))} 기준. 증거금을 더 넣거나 다른 포지션이 바뀌면 청산가도 움직입니다.`; }
  else { fill($('whales'), h('p', { class: 'empty' }, st.hl ? '이 종목은 읽은 계정 중에 청산가가 잡힌 포지션이 없습니다.' : '수집기가 한 번 돌고 나면 여기에 실제 청산가가 나옵니다.')); $('whales-note').textContent = ''; }
}

// ── 탭 2: OI ───────────────────────────────────────
function drawOi() {
  const a = byId[st.id], r = result(st.id), hist = st.hist.get(st.id); if (!r) return;
  const n = Math.max(st.hours, 72), t = hist.bars.slice(-n).map((b) => b[0]), names = VENUES.map(([v]) => v).filter((v) => hist.oi[v]);
  timeChart($('oi-price'), { t, series: [{ name: '가격', v: hist.bars.slice(-n).map((b) => b[4]) }], height: 150, fmt: fmtPx, label: `${a.name} 가격` });
  fill($('oi-title'), '미결제약정 합계 ', h('span', { class: 'dim' }, `${a.group === 'crypto' ? st.id : '수량'} 기준`));
  if (r.bars) timeChart($('oi-total'), { t, series: [{ name: '합계', v: r.bars.slice(-n).map((b) => b.oi) }], height: 180, fmt: fmtQty, label: `${a.name} 미결제약정 합계` });
  timeChart($('oi-each'), { t, series: names.map((v) => { const x = hist.oi[v].slice(-n); return { name: vname[v], color: color[v], v: x.map((q) => (q / x[0]) * 100) }; }), height: 190, fmt: (v) => v.toFixed(0), label: `${a.name} 거래소별 미결제약정 변화` });
  fill($('oi-legend'), names.map((v) => h('li', null, h('i', { style: `background:${color[v]}` }), vname[v])));
  const list = VENUES.map(([v, name]) => [v, name, r.venues[v]]).filter(([, , x]) => x?.usd > 0).sort((x, y) => y[2].usd - x[2].usd), top = list[0]?.[2].usd || 1, all = list.reduce((z, x) => z + x[2].usd, 0);
  fill($('venues'), list.map(([v, name, x]) => h('div', { class: 'bar' }, h('span', null, name), h('i', { style: `width:${Math.max(1, (x.usd / top) * 100)}%;background:${color[v]}` }), h('span', { class: 'num' }, fmtUsd(x.usd), h('br'), h('small', null, `${Math.round((x.usd / all) * 100)}%, 펀딩 ${x.f8 == null ? '–' : fmtPct(x.f8, 3)}`)))));
  const miss = Object.keys(st.board?.errors ?? {}); if (miss.length) $('venues').append(h('p', { class: 'note' }, `지금 읽지 못한 곳: ${miss.map((v) => vname[v]).join(', ')}`));
}

// ── 탭 3: 옵션 ──────────────────────────────────────
function drawOptions() {
  const a = byId[st.id], o = st.opt.get(st.id), box = $('opt');
  if (o === undefined) return fill(box, h('p', { class: 'empty' }, '옵션 자료를 읽는 중입니다.'));
  if (!o) return fill(box, h('p', { class: 'empty' }, a.group === 'kr' ? '한국 개별주 옵션은 무료로 공개된 실시간 출처가 없어 아직 넣지 않았습니다.' : '이 종목은 무료로 읽을 수 있는 옵션 자료가 없습니다.'));
  if (o.locked) return drawLock(box, o.locked);
  if (o.error) return fill(box, h('p', { class: 'empty' }, !a.occ ? '데리비트에서 옵션 자료를 받지 못했습니다. 잠시 뒤 다시 읽어 주세요.' : MODE === 'snapshot' ? '이 미리보기에는 엔비디아와 S&P500(SPY) 옵션만 담았습니다.' : (st.signals?.sources.occ ?? 'off') !== 'off' ? '수집기가 이 종목의 옵션을 아직 받지 못했습니다. 다음 수집 때 다시 받습니다.' : '미국 주식 옵션이 아직 꺼져 있습니다. GitHub 저장소의 Settings → Secrets and variables → Actions에 US_OPTIONS_KEY라는 이름으로 새로 지은 암호문구를 넣으면 다음 수집부터 나옵니다.'));
  const s = o.summary, spot = result(st.id)?.summary.price ?? o.spot, e = o.chain.find((x) => x.expiry === st.expiry) ?? o.chain.find((x) => x.expiry === s.week.expiry) ?? o.chain[0], crypto = o.source === 'Deribit';
  const fact = (t, v, sub) => h('div', null, h('dt', null, t), h('dd', null, v, h('small', null, sub)));
  const near = e.rows.filter((r) => Math.abs(r[0] / spot - 1) <= 0.12), big = new Set([...near].sort((x, y) => y[1] + y[2] - x[1] - x[2]).slice(0, 30)), thin = !st.allStrikes && near.length > 36; // SPY처럼 행사가가 촘촘하면 OI가 많은 30개만
  const rows = (st.allStrikes || near.length < 7 ? e.rows : thin ? near.filter((r) => big.has(r) || r[0] === e.sum.maxPain) : near).slice().sort((x, y) => y[0] - x[0]), top = Math.max(1, ...rows.map((r) => Math.max(r[1], r[2])));
  const cells = [h('span', { class: 'c hd' }, `콜 (${o.unit})`), h('span', { class: 'k hd' }, '행사가'), h('span', { class: 'p hd' }, `풋 (${o.unit})`)];
  let passed = false;
  for (const r of rows) {
    if (!passed && r[0] < spot) { passed = true; cells.push(h('div', { class: 'spot' }, `지금 ${fmtPx(spot)}`)); }
    const mark = r[0] === e.sum.maxPain;
    cells.push(h('span', { class: 'c' }, fmtQty(r[1]), h('i', { style: `width:${(r[1] / top) * 62}%` })), h('span', { class: `k${mark ? ' mark' : ''}`, title: mark ? '맥스페인' : null }, fmtK(r[0]), mark && ' ◆'), h('span', { class: 'p' }, h('i', { style: `width:${(r[2] / top) * 62}%` }), fmtQty(r[2])));
  }
  const pc = s.pcOi, iv = crypto && e.rows.some((r) => r[3] || r[4]), plot = iv && h('div', { class: 'plot' });
  fill(box,
    h('h2', null, pc == null ? '옵션' : pc < 0.8 ? '콜이 풋보다 많이 쌓여 있습니다' : pc > 1.2 ? '풋이 콜보다 많이 쌓여 있습니다' : '콜과 풋이 비슷하게 쌓여 있습니다'),
    h('dl', { class: 'facts' },
      fact('풋 ÷ 콜 (OI)', pc ?? '–', '1보다 크면 풋이 많음'),
      fact(`맥스페인 (${exp(s.week.expiry)} 만기)`, fmtK(s.week.maxPain), `지금과 ${fmtPct((s.week.maxPain / spot - 1) * 100)}`),
      s.week.expMovePct ? fact('만기까지 예상 변동폭', `±${s.week.expMovePct}%`, `${fmtPx(spot * (1 - s.week.expMovePct / 100))} ~ ${fmtPx(spot * (1 + s.week.expMovePct / 100))}`) : fact('가장 큰 만기', exp(s.largest.expiry), `맥스페인 ${fmtK(s.largest.maxPain)}`),
      fact('OI가 몰린 행사가', `콜 ${fmtK(s.callWall45d)}`, `풋 ${fmtK(s.putWall45d)}, 45일 안 만기`)),
    h('div', { class: 'scroll assets', role: 'group', 'aria-label': '만기' }, o.chain.map((x) => h('button', { 'aria-pressed': x === e, on: { click: () => { st.expiry = x.expiry; drawOptions(); } } }, exp(x.expiry), h('span', null, x.sum.days < 1 ? '오늘' : `${Math.round(x.sum.days)}일`)))),
    h('div', { class: 'duo', style: 'margin-top:14px' },
      h('div', null, h('div', { class: 'chain' }, cells), e.rows.length > rows.length || st.allStrikes ? h('button', { class: 'btn2', on: { click: () => { st.allStrikes = !st.allStrikes; drawOptions(); } } }, st.allStrikes ? '줄여서 보기' : `행사가 ${e.rows.length}개 모두 보기`) : null, h('p', { class: 'note' }, thin && '지금 가격 위아래 12% 안에서 OI가 많은 30개만 보입니다. ', '◆ 맥스페인: 옵션 보유자에게 지급이 가장 적어지는 가격입니다. 예측이 아니라 쏠림을 보는 숫자입니다.')),
      h('aside', null, h('h3', null, '만기별 요약'),
        h('table', null, h('thead', null, h('tr', null, h('th', null, '만기'), h('th', null, '풋/콜'), h('th', null, '맥스페인'), crypto && h('th', null, '변동성'))), h('tbody', null, o.chain.map((x) => h('tr', null, h('td', null, exp(x.expiry)), h('td', null, x.sum.pc ?? '–'), h('td', null, fmtK(x.sum.maxPain)), crypto && h('td', null, x.sum.atmIv ? `${x.sum.atmIv.toFixed(0)}%` : '–'))))),
        s.gammaFlip && h('p', { class: 'note' }, `감마 전환가 ${fmtPx(s.gammaFlip)}: 딜러가 콜을 사고 풋을 팔았다는 흔한 가정으로 계산한 값입니다. 이 가격 아래에서는 움직임이 커지기 쉽다고 봅니다.`))),
    plot && [h('h3', null, `행사가별 변동성 (${exp(e.expiry)} 만기)`), plot],
    h('p', { class: 'note' }, crypto ? `데리비트, ${full(Date.parse(o.asOf))} 기준.` : `미국 옵션청산공사(OCC) 미결제약정, ${o.asOfText ?? `${full(Date.parse(o.asOf))}에 받음`}. 장 마감 뒤 하루 한 번 바뀌며 1계약은 100주입니다. 옵션 가격과 변동성은 들어 있지 않습니다.`),
    !crypto && usKey() && h('button', { class: 'btn2', on: { click: () => { st.usKey = null; store.set('usKey', null); st.opt.clear(); for (const x of ASSETS) if (x.occ && st.signals?.assets[x.id]) st.signals.assets[x.id].options = null; work(openAsset); } } }, '이 기기에서 암호문구 지우기'));
  if (plot) smile(plot, e.rows, e.F ?? spot);
}

function drawLock(box, why) {
  const input = h('input', { id: 'us-key', type: 'text', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
  const save = async (e) => { e.preventDefault(); const v = input.value.trim(); if (!v) return; st.usKey = v; store.set('usKey', v); await work(async () => { await loadUsSummary(); await loadOptions(st.id, result(st.id)?.summary.price); }); drawLead(); drawOptions(); };
  fill(box, h('form', { class: 'lock', on: { submit: save } }, h('h2', null, '미국 주식 옵션은 잠겨 있습니다'),
    h('p', null, '자료를 내는 곳(미국 옵션청산공사)이 재배포를 허용하지 않아 암호로 잠가 두었습니다. GitHub에 넣은 암호문구를 한 번 적으면 이 기기에만 저장됩니다.'),
    h('label', { for: 'us-key' }, '암호문구'), h('div', null, input, h('button', { class: 'btn', type: 'submit' }, '열기')),
    why === 'wrong' && h('p', { class: 'down', role: 'alert' }, '암호문구가 맞지 않습니다. 대소문자와 띄어쓰기를 확인해 주세요. 방금 바꿨다면 다음 수집이 끝난 뒤에 열립니다.')));
}

// ── 탭 4: 전체 표 ────────────────────────────────────
function drawBoard() {
  const cell = (x) => (x ? [fmtPx(x.price), ' ', h('span', { class: 'dim' }, fmtPct(x.distPct))] : '–');
  if (!GROUPS.some(([g]) => g === st.group)) st.group = 'all';
  const rows = ASSETS.filter((a) => st.group === 'all' || a.group === st.group).map((a) => {
    const r = st.done.has(a.id) || !st.signals ? rowOf(a.id) : st.signals.assets[a.id], p = boardPrice(a.id), usd = st.live ? Object.values(venuesOf(a.id)).reduce((s, v) => s + (v.usd || 0), 0) : null;
    const sp = st.spark?.[a.id], lq = r?.liq24h;
    return { a, sp, lq, chg7d: sp?.length > 2 ? sp.at(-1) / sp[0] - 1 : null, liq: lq ? lq.longUsd + lq.shortUsd : null, name: a.name, price: p?.px ?? r?.price, chg24hPct: p?.chg ?? r?.chg24hPct, oiUsd: usd || r?.oiUsd, oiChg24hPct: st.done.has(a.id) || r?.oiChgVenues?.includes('binance') ? r?.oiChg24hPct : st.flow.get(a.id)?.v, funding8hPct: r?.funding8hPct, b: r?.liqEst?.nearBelow, u: r?.liqEst?.nearAbove, below: r?.liqEst?.nearBelow?.distPct, above: r?.liqEst?.nearAbove?.distPct, pc: r?.options?.pcOi, weak: r?.liqEst?.skill < 0.15 };
  });
  const open = (id) => { pick(id); go('liq'); scrollTo({ top: 0 }); };
  fill($('board-groups'), [['all', '전체'], ...GROUPS].map(([g, name]) => h('button', { 'aria-pressed': g === st.group, on: { click: () => { st.group = g; store.set('group', g); drawBoard(); } } }, name)));
  marketMap($('map'), rows.map((r) => ({ id: r.a.id, name: r.name, v: r.oiUsd, chg: r.chg24hPct })), open);
  const [key, dir] = st.sort;
  rows.sort((x, y) => (key === 'name' ? x.name.localeCompare(y.name, 'ko') * -dir : ((x[key] ?? -Infinity) - (y[key] ?? -Infinity)) * dir));
  const narrow = small.matches, short = (s) => (narrow ? s.replace(/ \(.*\)$/, '') : s), fund = (f) => (f == null ? '–' : fmtPct(f, 3));
  // [정렬 기준, 제목, 내용, 칸의 글자 모양]. 폰에서는 OI와 24시간 변화를 앞 칸에 겹쳐 펀딩과 청산까지 한 화면에 보이게 한다.
  const COLS = [
    [narrow ? 'oiUsd' : 'name', narrow ? '종목, OI' : '종목', (r) => h('button', { style: 'min-height:32px;font-weight:600;text-align:left', on: { click: () => open(r.a.id) } }, short(r.name), narrow && h('small', { class: 'dim' }, fmtUsd(r.oiUsd)))],
    narrow ? ['chg24hPct', '24시간', (r) => [fmtPx(r.price), h('small', { class: tone(r.chg24hPct) }, fmtPct(r.chg24hPct))]] : ['price', '가격', (r) => fmtPx(r.price)],
    !narrow && ['chg24hPct', '24시간', (r) => fmtPct(r.chg24hPct), (r) => tone(r.chg24hPct)],
    st.spark && ['chg7d', '7일', (r) => spark(r.sp, narrow ? { W: 50 } : {})],
    !narrow && ['oiUsd', 'OI', (r) => fmtUsd(r.oiUsd)],
    ['funding8hPct', '펀딩', (r) => fund(r.funding8hPct), (r) => hot(r.funding8hPct) && 'warn'],
    ['liq', narrow ? '청산' : '24시간 청산', (r) => (r.liq == null ? '–' : [fmtUsd(r.liq), r.liq > 0 && split(r.lq.longUsd, r.lq.shortUsd, 'mini')])],
    ['oiChg24hPct', 'OI 24시간', (r) => fmtPct(r.oiChg24hPct)],
    ['below', '아래 밀집', (r) => cell(r.b), (r) => r.weak && 'dim'], ['above', '위 밀집', (r) => cell(r.u), (r) => r.weak && 'dim'],
    ['pc', '풋/콜', (r) => r.pc ?? '–'],
  ].filter(Boolean);
  fill($('board-table'),
    h('thead', null, h('tr', null, COLS.map(([k, t]) => h('th', { 'aria-sort': k === key ? (dir < 0 ? 'descending' : 'ascending') : null }, h('button', { on: { click: () => { st.sort = [k, k === key ? -dir : -1]; drawBoard(); } } }, t, k === key && (dir < 0 ? ' ↓' : ' ↑')))))),
    h('tbody', null, rows.map((r) => h('tr', null, COLS.map(([, , body, cls]) => h('td', { class: cls?.(r) || null }, body(r)))))));
  $('board-note').textContent = st.calc ? `계산 중 ${Math.min(st.calc, ASSETS.length)}/${ASSETS.length}` : '';
}
// 수집기 자료가 없거나 오래됐으면 모든 종목을 이 기기에서 직접 계산한다.
// 자료가 새것이면 OI 증감만 계산한다: GitHub 서버는 바이낸스를 못 읽어서 그 값을 줄 수 없다(짧은 이력만 받아 가볍다).
async function fillBoard() {
  if (!st.ready || !st.live || st.calc) return;
  const full = !st.signals || Date.now() - Date.parse(st.signals.generatedAt) > 2 * 3600e3;
  const list = ASSETS.filter((a) => !st.done.has(a.id) && (full || !(Date.now() - st.flow.get(a.id)?.at < 1800e3))), todo = list[Symbol.iterator]();
  if (!list.length) return;
  st.calc = ASSETS.length - list.length + 1; drawBoard();
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (const a of todo) {
      try {
        const x = await assetHistory(client, a, { hours: full ? 720 : 50 });
        if (full) { if (!st.hist.has(a.id)) st.hist.set(a.id, x); result(a.id); } else if (x.oi.binance) st.flow.set(a.id, { at: Date.now(), v: oiChange(modelBars(x, venuesOf(a.id)), 24) });
      } catch { /* 한 종목 실패는 건너뛴다 */ }
      st.calc++; if (st.tab === 'board') drawBoard();
    }
  }));
  st.calc = 0; if (st.tab === 'board') drawBoard();
}

// ── 탭 5: 봇 데이터 ───────────────────────────────────
function drawBots() {
  const row = rowOf(st.id), json = row ? JSON.stringify({ schema: 'derivs-dashboard/signals@1', generatedAt: new Date(st.live ? Date.now() : st.boardAt).toISOString(), ...row }, null, 1) : '';
  const base = /^https/.test(DATA) ? DATA : null, files = [[`signals/${st.id}.json`, `${byId[st.id].name}만. 봇이 가장 자주 읽을 파일`], ['signals.json', '모든 종목과 항목 설명'], ['brief.txt', '한 종목 한 줄. 글로 읽는 봇(그록봇 등)이 사용량을 아낄 때'], [`history/${new Date().toISOString().slice(0, 7)}.csv`, '매시간 한 줄씩 쌓이는 기록. 전략 검증용']];
  const copy = h('button', { class: 'btn', on: { click: async () => { try { await navigator.clipboard.writeText(json); copy.textContent = '복사했습니다'; } catch { copy.textContent = '복사가 막혀 있습니다. 아래를 길게 눌러 주세요'; } setTimeout(() => { copy.textContent = 'JSON 복사'; }, 1800); } } }, 'JSON 복사');
  fill($('bot'),
    h('div', { class: 'head' }, h('h2', null, `봇이 읽는 ${byId[st.id].name} 숫자`), copy), h('pre', { tabindex: 0 }, json || '아직 계산 전입니다.'),
    h('h3', null, '파일 주소'), files.map(([f, d]) => h('div', { style: 'padding:8px 0;border-bottom:1px solid var(--line)' }, base ? h('a', { class: 'url', href: base + f }, base + f) : h('b', null, f), h('div', { class: 'dim', style: 'font-size:14px' }, d))),
    !base && h('p', { class: 'note' }, 'GitHub에 올리면 파일마다 봇이 바로 읽을 수 있는 주소가 생깁니다.'),
    h('h3', null, '항목 설명'), h('dl', { class: 'dict' }, Object.entries(FIELDS).flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])));
}

// ── 움직임 ────────────────────────────────────────
const DRAW = { liq: drawLiq, oi: drawOi, options: drawOptions, board: drawBoard, bots: drawBots };
function render() { drawPickers(); drawLead(); DRAW[st.tab](); }
function status() {
  const el = $('live'); el.dataset.mode = st.busy ? 'busy' : st.live ? 'live' : 'snapshot';
  el.lastElementChild.textContent = st.busy ? '읽는 중' : !st.boardAt ? '연결 안 됨, 다시 읽기' : st.live ? `실시간, ${time(st.boardAt)} 갱신` : `${full(st.boardAt)} 저장본`;
}
async function work(fn) { st.busy++; status(); try { await fn(); } finally { st.busy--; status(); } }
async function openAsset() {
  const id = st.id;
  try { await loadAsset(id); st.done.delete(id); } catch (e) { if (!st.hist.has(id)) { $('headline').textContent = `${byId[id].name} 자료를 받지 못했습니다`; $('sub').textContent = '인터넷 연결을 확인한 뒤 위의 갱신 단추를 눌러 주세요.'; return; } }
  if (st.id !== id) return;
  render();
  await loadOptions(id, result(id)?.summary.price);
  if (st.id === id) { drawLead(); if (st.tab === 'options' || st.tab === 'bots') DRAW[st.tab](); }
}
function pick(id) {
  if (id === st.id) return;
  Object.assign(st, { id, expiry: null, allStrikes: false }); store.set('id', id);
  if (st.hist.has(id)) render(); else { drawPickers(); drawLead(); $('headline').textContent = `${byId[id].name} 계산 중`; $('sub').textContent = ''; }
  work(openAsset);
}
function go(tab, push = true) {
  st.tab = TABS.includes(tab) ? tab : 'liq';
  for (const t of TABS) { $(t).hidden = t !== st.tab; $(`tab-${t}`).setAttribute('aria-selected', t === st.tab); $(`tab-${t}`).tabIndex = t === st.tab ? 0 : -1; }
  if (push) history.replaceState(null, '', `#${st.tab}`);
  $(`tab-${st.tab}`).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  DRAW[st.tab](); if (st.tab === 'board') fillBoard();
}
async function refresh() {
  await work(async () => {
    const [sig, hl, sp] = await Promise.all([quiet(saved('signals.json')), quiet(saved('hl.json')), quiet(saved('spark.json'))]);
    if (sig) st.signals = sig; if (hl) st.hl = hl.assets; if (sp) st.spark = sp.assets;
    await loadUsSummary();
    await loadBoard(); st.ready = true; drawPickers(); drawLead(); await openAsset();
    if (st.tab === 'board') { drawBoard(); fillBoard(); }
  }).catch((e) => { $('headline').textContent = '자료를 받지 못했습니다'; $('sub').textContent = '인터넷 연결을 확인한 뒤 위의 갱신 단추를 눌러 주세요.'; console.warn(e); });
}

$('tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; go(b.id.slice(4)); scrollTo({ top: document.querySelector('.tabs').offsetTop }); });
$('tabs').addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; const n = TABS[(TABS.indexOf(st.tab) + d + TABS.length) % TABS.length]; go(n); $(`tab-${n}`).focus(); });
$('range').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; st.hours = +b.dataset.h; store.set('hours', st.hours); drawLiq(); });
$('live').addEventListener('click', () => { if (!st.busy) refresh(); });
addEventListener('hashchange', () => go(location.hash.slice(1), false));
small.addEventListener('change', () => { if (st.tab === 'board') drawBoard(); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redrawAll);
new MutationObserver(() => { redrawAll(); if (st.tab === 'liq') drawLiq(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
// 켜 둔 동안 5분마다 새로 읽는다
setInterval(() => { if (st.live && !st.busy && document.visibilityState === 'visible') refresh(); }, 300000);

go(location.hash.slice(1), false);
refresh();
document.fonts?.ready.then(redrawAll);
