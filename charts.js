import { h, s, fill, fmtPx, fmtUsd, fmtPct, fmtQty, full, md, kstHour } from './format.js';
import { mapTiles, barCap } from './lib/layout.js';

const H1 = 3600000;
// light-dark()가 섞인 변수는 실제 색으로 풀어서 캔버스에 쓴다
let probe;
export function color(v) {
  if (!probe) { probe = document.createElement('i'); probe.style.display = 'none'; document.body.append(probe); }
  probe.style.color = `var(${v})`;
  return getComputedStyle(probe).color;
}
const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
const isDark = () => rgb(color('--bg'))[0] < 90;
const RAMP = { light: ['#ffffff', '#e6e9ff', '#c0c9ff', '#8f9bff', '#5b64f0', '#3431c6', '#1e1886', '#0d0a48'], dark: ['#101216', '#1a1e44', '#2a3088', '#424bd8', '#7682ff', '#aab4ff', '#dde2ff', '#ffffff'] };
const hex = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
function lut(dark) {
  const c = RAMP[dark ? 'dark' : 'light'].map(hex);
  return Array.from({ length: 256 }, (_, i) => { const t = (i / 255) * (c.length - 1), k = Math.min(c.length - 2, Math.floor(t)), f = t - k; return c[k].map((x, j) => Math.round(x + (c[k + 1][j] - x) * f)); });
}
export const rampCss = () => `linear-gradient(90deg, ${RAMP[isDark() ? 'dark' : 'light'].join(',')})`;

// 크기가 바뀌면 다시 그린다
const seen = new WeakMap();
const ro = new ResizeObserver((list) => { for (const e of list) { const x = seen.get(e.target); if (x && Math.abs(x.w - e.contentRect.width) > 1 && e.contentRect.width > 0) { x.w = e.contentRect.width; x.draw(); } } });
function mount(el, draw) { seen.set(el, { w: el.clientWidth, draw }); ro.observe(el); if (el.clientWidth > 0) draw(); }
export function redrawAll() { document.querySelectorAll('.plot').forEach((el) => { const x = seen.get(el); if (x && el.clientWidth > 0) x.draw(); }); }

function tooltip(el) {
  const t = h('div', { class: 'tip', role: 'status' }); el.append(t);
  return {
    show(x, y, title, lines) {
      fill(t, h('b', null, title), lines.map((l) => (Array.isArray(l) ? h('span', null, h('i', { style: `background:${l[0]}` }), l[1]) : h('span', null, l))));
      const w = t.offsetWidth, hh = t.offsetHeight, W = el.clientWidth;
      t.style.left = `${Math.max(0, Math.min(W - w, x + 14 + w > W ? x - w - 14 : x + 14))}px`;
      t.style.top = `${Math.max(0, y - hh - 12)}px`; t.style.opacity = 1;
    },
    hide() { t.style.opacity = 0; },
  };
}
// 폰에서는 손을 떼도 값이 남아 있고, 다른 곳을 누르거나 화면을 밀면 사라진다
let held = null;
document.addEventListener('pointerdown', (e) => { if (held && !held.target.contains(e.target)) { held.leave(); held = null; } });
function track(target, move, leave) {
  target.addEventListener('pointermove', move); target.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') held = { target, leave }; move(e); });
  target.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') leave(); }); target.addEventListener('pointercancel', leave);
}
const niceTicks = (lo, hi, n) => {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].find((k) => k * p >= raw) * p, out = [];
  for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) out.push(v);
  return out;
};
// 시간축 눈금: 짧으면 시각, 길면 날짜(한국 시간 0시)
function timeTicks(hours, room) {
  const n = hours.length, out = [];
  if (n <= 30) { hours.forEach((t, i) => { const k = kstHour(t * H1); if (k % (room < 300 ? 8 : 4) === 0) out.push([i, k === 0 ? md(t * H1) : `${k}시`]); }); return out; }
  const every = Math.max(1, Math.ceil(n / 24 / Math.max(2, Math.floor(room / 52))));
  let d = 0; hours.forEach((t, i) => { if (kstHour(t * H1) === 0 && d++ % every === 0) out.push([i, md(t * H1)]); });
  return out;
}

const KERNEL = [1, 3, 5, 3, 1], KSUM = 13;
const smooth = (A, i) => { let v = 0; for (let k = -2; k <= 2; k++) v += (A[i + k] || 0) * KERNEL[k + 2]; return v / KSUM; };

export function heatLayout(W) { const pw = W < 560 ? 58 : 130, aw = W < 560 ? 54 : 66; return { pw, aw, plot: W - pw - aw }; }

export function heatmap(el, d) {
  mount(el, () => {
    const W = el.clientWidth, { pw, aw, plot } = heatLayout(W), H = Math.round(Math.max(330, Math.min(520, W * 0.6))), axis = 24, ph = H - axis;
    const dpr = Math.min(3, window.devicePixelRatio || 1), cv = h('canvas', { role: 'img', 'aria-label': d.label, tabindex: 0 });
    cv.width = W * dpr; cv.height = H * dpr; cv.style.height = `${H}px`;
    fill(el, cv);
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    const { grid, cols } = d.model, n = cols.length, bars = d.bars.slice(-n), k = d.factor || 0;
    const lo = Math.min(...bars.map((b) => b.l), d.price * 0.935), hi = Math.max(...bars.map((b) => b.h), d.price * 1.065);
    const r0 = grid.index(lo), r1 = grid.index(hi), rows = r1 - r0 + 1;
    const y = (p) => ((Math.log(hi) - Math.log(p)) / (Math.log(hi) - Math.log(lo))) * ph, cw = plot / n;

    const V = new Float32Array(n * rows), all = [];
    for (let c = 0; c < n; c++) for (let r = 0; r < rows; r++) { const i = r0 + r, v = (smooth(cols[c].L, i) + smooth(cols[c].S, i)) * grid.price(i); V[c * rows + r] = v; if (v > 0) all.push(v); }
    all.sort((a, b) => a - b);
    const top = all[Math.floor(all.length * 0.993)] || 1, T = lut(isDark());
    const off = document.createElement('canvas'); off.width = n; off.height = rows;
    const og = off.getContext('2d'), im = og.createImageData(n, rows);
    for (let c = 0; c < n; c++) for (let r = 0; r < rows; r++) {
      const q = Math.round(255 * Math.min(1, V[c * rows + r] / top) ** 0.7), o = ((rows - 1 - r) * n + c) * 4, px = T[q];
      im.data[o] = px[0]; im.data[o + 1] = px[1]; im.data[o + 2] = px[2]; im.data[o + 3] = 255;
    }
    og.putImageData(im, 0, 0);
    g.imageSmoothingEnabled = false;
    const yTop = y(grid.price(r1) * Math.exp(grid.step / 2)), yBot = y(grid.price(r0) * Math.exp(-grid.step / 2));
    g.save(); g.beginPath(); g.rect(0, 0, plot, ph); g.clip(); g.drawImage(off, 0, yTop, plot, yBot - yTop); g.restore();

    const ink = color('--ink'), bg = color('--bg'), ink2 = color('--ink2'), line = color('--line');
    g.font = "13px 'Pretendard Variable', Pretendard, sans-serif"; g.textBaseline = 'middle';
    // 눈금
    g.fillStyle = ink2; g.textAlign = 'right';
    for (const p of niceTicks(lo, hi, 6)) { const yy = y(p); if (yy < 8 || yy > ph - 6 || [d.price, ...d.marks.map((m) => m.price)].some((q) => Math.abs(yy - y(q)) < 19)) continue; g.fillText(fmtPx(p), W - 5, yy); }
    g.textAlign = 'center';
    for (const [i, t] of timeTicks(bars.map((b) => b.t), plot)) { const x = (i + 0.5) * cw; if (x > 14 && x < plot - 14) g.fillText(t, x, H - 8); }
    g.strokeStyle = line; g.lineWidth = 1; g.beginPath(); g.moveTo(0, ph + 0.5); g.lineTo(plot, ph + 0.5); g.stroke();

    // 지금 분포(오른쪽 막대)
    const last = cols[n - 1], prof = []; let pm = 0;
    for (let r = 0; r < rows; r++) { const i = r0 + r, p = grid.price(i), v = (smooth(last.L, i) + smooth(last.S, i)) * p; prof.push([p, v]); pm = Math.max(pm, v); }
    const bh = Math.max(1, ph / rows - 0.6), up = color('--up-fill'), dn = color('--down-fill');
    for (const [p, v] of prof) if (v > pm * 0.01) { g.fillStyle = p < d.price ? dn : up; g.fillRect(plot + 5, y(p) - bh / 2, (v / pm) * (pw - 14), bh); }

    // 가격선
    const path = () => { g.beginPath(); bars.forEach((b, i) => { const x = (i + 0.5) * cw, yy = y(b.c); i ? g.lineTo(x, yy) : g.moveTo(x, yy); }); };
    g.lineJoin = 'round'; path(); g.strokeStyle = bg; g.lineWidth = 5; g.stroke(); path(); g.strokeStyle = ink; g.lineWidth = 2; g.stroke();
    const yp = y(d.price);
    g.strokeStyle = ink2; g.lineWidth = 1; g.beginPath(); g.moveTo(plot, yp); g.lineTo(plot + pw - 4, yp); g.stroke();
    g.fillStyle = ink; g.beginPath(); g.roundRect(W - aw + 1, yp - 11, aw - 1, 22, 6); g.fill(); g.fillStyle = bg; g.textAlign = 'center'; g.font = "600 13px 'Pretendard Variable', Pretendard, sans-serif"; g.fillText(fmtPx(d.price), W - aw / 2, yp + 0.5);
    // 두꺼운 구간은 축에 테두리 표로 적는다(히트맵을 가리지 않게)
    for (const m of d.marks) {
      let yy = Math.max(12, Math.min(ph - 12, y(m.price))); if (Math.abs(yy - yp) < 24) yy = yp + (yy < yp ? -24 : 24);
      g.strokeStyle = m.price < d.price ? dn : up; g.lineWidth = 1.5; g.fillStyle = bg; g.beginPath(); g.roundRect(W - aw + 1.75, yy - 11, aw - 2.5, 22, 6); g.fill(); g.stroke();
      g.fillStyle = ink; g.fillText(fmtPx(m.price), W - aw / 2, yy + 0.5);
    }

    // 짚어 보기
    const vx = h('div', { style: `position:absolute;top:0;width:1px;height:${ph}px;background:var(--ink);opacity:0;pointer-events:none` }), hy = h('div', { style: `position:absolute;left:0;height:1px;width:${plot}px;background:var(--ink);opacity:0;pointer-events:none` });
    el.append(vx, hy);
    const tip = tooltip(el);
    track(cv, (e) => {
      const b = cv.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top;
      if (my > ph) return tip.hide();
      const c = Math.max(0, Math.min(n - 1, Math.floor(mx / cw))), p = Math.exp(Math.log(hi) - (my / ph) * (Math.log(hi) - Math.log(lo))), i = grid.index(p);
      let v = 0; for (let j = i - 2; j <= i + 2; j++) v += ((cols[c].L[j] || 0) + (cols[c].S[j] || 0)) * grid.price(j);
      vx.style.left = `${(c + 0.5) * cw}px`; hy.style.top = `${my}px`; vx.style.opacity = hy.style.opacity = 0.45;
      tip.show(Math.min(mx, plot), my, `${fmtPx(p)} 부근 ${k ? '약 ' + fmtUsd(v * k) : ''}`, [`${p < bars[c].c ? '롱' : '숏'} 청산 추정(1% 폭)`, `${full(bars[c].t * H1)}, 가격 ${fmtPx(bars[c].c)}`]);
    }, () => { tip.hide(); vx.style.opacity = hy.style.opacity = 0; });
  });
}

// 시간별 실제 청산. 가장 컸던 시간은 가리키지 않아도 보이게 적는다(폰에는 마우스가 없다).
export function liqBars(el, rows) {
  mount(el, () => {
    const W = el.clientWidth, { plot } = heatLayout(W), H = 168, pad = 20, n = rows.length, cw = plot / n, bw = Math.max(1, Math.min(18, cw - (cw > 4 ? 2 : 0.4)));
    const cap = barCap(rows.flatMap((r) => [r.l, r.s])), cut = (v) => Math.min(v, cap), best = (k) => rows.reduce((m, r, i) => (r[k] > (rows[m]?.[k] ?? 0) ? i : m), -1);
    const iS = best('s'), iL = best('l'), mS = Math.max(cap * 0.12, cut(rows[iS]?.s ?? 0)), mL = Math.max(cap * 0.12, cut(rows[iL]?.l ?? 0)), k = (H - pad * 2 - 2) / (mS + mL), mid = pad + mS * k + 1;
    const svg = s('svg', { height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '시간별 실제 청산액. 위는 숏 청산, 아래는 롱 청산' }), bars = [];
    rows.forEach((r, i) => {
      const x = (i + 0.5) * cw - bw / 2, g = s('g');
      for (const [v, up] of [[r.s, true], [r.l, false]]) if (v > 0) {
        const hh = Math.max(0.5, cut(v) * k), y = up ? mid - 1 - hh : mid + 1;
        g.append(s('rect', { x, y, width: bw, height: hh, fill: `var(--${up ? 'up' : 'down'}-fill)` }));
        if (v > cap) { const yy = up ? y + 9 : y + hh - 9, e = Math.max(3, bw / 2 + 2); g.append(s('path', { d: `M${x + bw / 2 - e},${yy + 2}l${e * 2},-4`, stroke: 'var(--bg)', 'stroke-width': 3 })); } // 잘린 막대 표시
      }
      svg.append(g); bars.push(g);
    });
    svg.append(s('line', { x1: 0, x2: plot, y1: mid, y2: mid, stroke: 'var(--line)' }), s('text', { x: plot + 8, y: Math.max(pad + 10, mid - 8) }, '위: 숏 청산'), s('text', { x: plot + 8, y: Math.min(H - pad, mid + 18) }, '아래: 롱 청산'));
    for (const [i, key, name, y] of [[iS, 's', '숏', 13], [iL, 'l', '롱', H - 5]]) if (i >= 0) {
      const t = s('text', { y, style: 'fill:var(--ink);font-weight:600' }, `${md(rows[i].t * H1)} ${kstHour(rows[i].t * H1)}시 ${name} ${fmtUsd(rows[i][key])}`), x = (i + 0.5) * cw, half = 74;
      t.setAttribute('x', Math.max(0, Math.min(plot, x < half ? 0 : x > plot - half ? plot : x))); t.setAttribute('text-anchor', x < half ? 'start' : x > plot - half ? 'end' : 'middle'); svg.append(t);
    }
    fill(el, svg); const tip = tooltip(el), dim = (on) => bars.forEach((g, i) => g.setAttribute('opacity', on == null || i === on ? 1 : 0.35));
    track(svg, (e) => { const x = e.clientX - svg.getBoundingClientRect().left, i = Math.max(0, Math.min(n - 1, Math.floor(x / cw))), r = rows[i]; dim(i); tip.show((i + 0.5) * cw, mid, full(r.t * H1), [['var(--up-fill)', `숏 ${fmtUsd(r.s)}`], ['var(--down-fill)', `롱 ${fmtUsd(r.l)}`]]); }, () => { dim(null); tip.hide(); });
  });
  return rows.some((r) => Math.max(r.l, r.s) > barCap(rows.flatMap((q) => [q.l, q.s])));
}

// 롱·숏 비율 막대 하나
export const split = (long, short, cls = '') => h('div', { class: `split ${cls}`, role: 'img', 'aria-label': `롱 ${Math.round((long / (long + short || 1)) * 100)}%, 숏 ${Math.round((short / (long + short || 1)) * 100)}%` }, long > 0 && h('i', { class: 'l', style: `flex:${long}` }), short > 0 && h('i', { class: 's', style: `flex:${short}` }));

// 전체 종목 지도: 칸 크기 = 미결제약정, 색 = 24시간 가격 변화(±5%에서 가장 진함)
export function marketMap(el, items, onPick) {
  mount(el, () => {
    const W = el.clientWidth, H = W < 560 ? 320 : 340;
    el.style.height = `${H}px`;
    fill(el, mapTiles(items, W, H).map(({ item: d, x, y, w, h: hh }) => {
      const box = `left:${x}px;top:${y}px;width:${w}px;height:${hh}px;`;
      if (d.rest) return h('div', { class: 'tile rest', style: box }, hh > 24 && w > 62 && h('span', null, `그 밖 ${d.rest.length}개`));
      const size = w > 150 && hh > 110 ? 'big' : w > 76 && hh > 48 ? 'mid' : 'small', p = Math.round(Math.min(1, Math.abs(d.chg ?? 0) / 5) * 58 + 8);
      return h('button', { class: `tile ${size}`, style: `${box}--fill:var(--${d.chg > 0 ? 'up' : d.chg < 0 ? 'down' : 'line'}-fill, var(--line));--mix:${p}%`, 'aria-label': `${d.name}, 24시간 ${fmtPct(d.chg)}, 미결제약정 ${fmtUsd(d.v)}`, title: `${d.name} ${fmtPct(d.chg)}, OI ${fmtUsd(d.v)}`, on: { click: () => onPick(d.id) } },
        h('b', size === 'small' ? { style: `font-size:${Math.max(9, Math.min(11, (w - 10) / (d.id.length * 0.74)))}px` } : null, size === 'small' ? d.id : d.name.replace(/ \(.*\)$/, '')), hh > 38 && w > 42 && h('span', null, fmtPct(d.chg)), size === 'big' && h('small', null, `OI ${fmtUsd(d.v)}`));
    }));
  });
}

// 표 안의 작은 추세선
export function spark(v, { W = 64, H = 24 } = {}) {
  if (!(v?.length > 2)) return '–';
  const lo = Math.min(...v), hi = Math.max(...v), y = (p) => 2 + (1 - (p - lo) / (hi - lo || 1)) * (H - 4), chg = (v.at(-1) / v[0] - 1) * 100;
  return s('svg', { class: 'spark', width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `7일 ${fmtPct(chg)}` }, s('path', { d: `M${v.map((p, i) => `${((i / (v.length - 1)) * W).toFixed(1)},${y(p).toFixed(1)}`).join('L')}`, fill: 'none', stroke: chg >= 0 ? 'var(--up-fill)' : 'var(--down-fill)', 'stroke-width': 1.75, 'stroke-linejoin': 'round' }));
}

// 시간에 따른 선. series가 여럿이면 색으로 나눈다.
export function timeChart(el, { t, series, height = 170, fmt, label }) {
  mount(el, () => {
    const W = el.clientWidth, H = height, axis = 24, right = 62, pw = W - right, ph = H - axis, n = t.length, flat = series.flatMap((z) => z.v).filter((v) => v != null);
    let lo = Math.min(...flat), hi = Math.max(...flat); const pad = (hi - lo || hi * 0.01) * 0.08; lo -= pad; hi += pad;
    const x = (i) => (i / (n - 1)) * pw, y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * (ph - 6);
    const svg = s('svg', { height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label });
    for (const v of niceTicks(lo, hi, 3)) svg.append(s('line', { x1: 0, x2: pw, y1: y(v), y2: y(v), stroke: 'var(--line)' }), s('text', { x: pw + 8, y: y(v) + 4 }, fmt(v)));
    for (const z of series) svg.append(s('path', { d: `M${z.v.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('L')}`, fill: 'none', stroke: z.color ?? 'var(--ink)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    for (const z of series) svg.append(s('circle', { cx: x(n - 1), cy: y(z.v[n - 1]), r: 4, fill: z.color ?? 'var(--ink)', stroke: 'var(--bg)', 'stroke-width': 2 }));
    for (const [i, txt] of timeTicks(t, pw)) if (x(i) > 16 && x(i) < pw - 10) svg.append(s('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, txt));
    const cross = s('line', { y1: 0, y2: ph, stroke: 'var(--ink)', opacity: 0 }); svg.append(cross);
    fill(el, svg); const tip = tooltip(el);
    track(svg, (e) => {
      const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - svg.getBoundingClientRect().left) / pw) * (n - 1))));
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('opacity', 0.45);
      const one = series.length === 1;
      tip.show(x(i), one ? 60 : 90, one ? fmt(series[0].v[i]) : full(t[i] * H1), one ? [full(t[i] * H1)] : series.map((z) => [z.color, `${fmt(z.v[i])} ${z.name}`]));
    }, () => { tip.hide(); cross.setAttribute('opacity', 0); });
  });
}

// 하이퍼리퀴드 실제 청산가: 가로 = 현재가와의 거리, 세로 = 금액
export function whaleChart(el, bins, price) {
  mount(el, () => {
    const W = el.clientWidth, H = 210, axis = 40, ph = H - axis, R = 0.42, x = (p) => ((Math.log(p / price) + R) / (2 * R)) * W;
    const list = bins.filter((b) => Math.abs(Math.log(b[0] / price)) < R), top = Math.max(1, ...list.map((b) => Math.max(b[1], b[2]))), y = (v) => 18 + (1 - v / top) * (ph - 18), bw = Math.max(3, Math.min(16, (0.01 / (2 * R)) * W - 2));
    const svg = s('svg', { height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '하이퍼리퀴드 상위 계정의 실제 청산가 분포' });
    svg.append(s('line', { x1: 0, x2: W, y1: ph, y2: ph, stroke: 'var(--line)' }));
    const used = [];
    for (const d of [0, 10, -10, 20, -20, 30, -30, 40, 50, 5, -5, 15, -15, -25]) { const p = price * (1 + d / 100), xx = x(p); if (xx < 24 || xx > W - 24 || used.some((u) => Math.abs(u - xx) < 54)) continue; used.push(xx); svg.append(s('text', { x: xx, y: ph + 17, 'text-anchor': 'middle' }, d ? fmtPct(d, 0) : '지금'), s('text', { x: xx, y: ph + 34, 'text-anchor': 'middle' }, fmtPx(p))); }
    svg.append(s('line', { x1: x(price), x2: x(price), y1: 6, y2: ph, stroke: 'var(--ink)', 'stroke-width': 1.5 }));
    const hit = [];
    for (const b of list) for (const [k, c] of [[1, 'var(--down-fill)'], [2, 'var(--up-fill)']]) if (b[k] > 0) { const xx = x(b[0]), hh = Math.max(1.5, ph - y(b[k])); svg.append(s('path', { d: `M${xx - bw / 2},${ph}v${-(hh - 2)}q0,-2 2,-2h${bw - 4}q2,0 2,2v${hh - 2}z`, fill: c })); hit.push([xx, b, k]); }
    const lead = [1, 2].map((k) => hit.filter((z) => z[2] === k).sort((a, b) => b[1][k] - a[1][k])[0]).filter(Boolean);
    for (const [xx, b, k] of lead) { const near = Math.abs(xx - x(price)) < 44; svg.append(s('text', { x: near ? xx : Math.max(34, Math.min(W - 34, xx)), y: Math.max(12, y(b[k]) - 6), 'text-anchor': near ? (k === 1 ? 'end' : 'start') : 'middle', style: 'fill:var(--ink);font-weight:600' }, fmtUsd(b[k]))); }
    fill(el, svg); const tip = tooltip(el);
    track(svg, (e) => { const mx = e.clientX - svg.getBoundingClientRect().left, z = hit.reduce((a, q) => (Math.abs(q[0] - mx) < Math.abs((a?.[0] ?? 1e9) - mx) ? q : a), null); if (z) tip.show(z[0], y(z[1][z[2]]) + 20, `${fmtPx(z[1][0])} (${fmtPct((z[1][0] / price - 1) * 100)})`, [[z[2] === 1 ? 'var(--down-fill)' : 'var(--up-fill)', `${z[2] === 1 ? '롱' : '숏'} ${fmtUsd(z[1][z[2]])}`], `지갑 ${z[1][3]}개`]); }, tip.hide);
  });
}

export function smile(el, rows, F) {
  mount(el, () => {
    const W = el.clientWidth, H = 180, axis = 24, right = 46, pw = W - right, ph = H - axis, pts = rows.map((r) => [r[0], r[3] && r[4] ? (r[3] + r[4]) / 2 : r[3] ?? r[4]]).filter((p) => p[1] > 0);
    if (pts.length < 3) return fill(el, h('p', { class: 'note' }, '변동성 자료가 부족합니다.'));
    const x0 = pts[0][0], x1 = pts.at(-1)[0], lo = Math.min(...pts.map((p) => p[1])) * 0.95, hi = Math.max(...pts.map((p) => p[1])) * 1.03, x = (k) => ((k - x0) / (x1 - x0)) * pw, y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * (ph - 6);
    const svg = s('svg', { height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '행사가별 내재변동성' });
    for (const v of niceTicks(lo, hi, 3)) svg.append(s('line', { x1: 0, x2: pw, y1: y(v), y2: y(v), stroke: 'var(--line)' }), s('text', { x: pw + 8, y: y(v) + 4 }, `${Math.round(v)}%`));
    svg.append(s('line', { x1: x(F), x2: x(F), y1: 0, y2: ph, stroke: 'var(--ink2)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }), s('path', { d: `M${pts.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('L')}`, fill: 'none', stroke: 'var(--key)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    for (const v of niceTicks(x0, x1, W < 560 ? 4 : 7)) if (x(v) > 18 && x(v) < pw - 12) svg.append(s('text', { x: x(v), y: H - 6, 'text-anchor': 'middle' }, fmtPx(v)));
    fill(el, svg); const tip = tooltip(el);
    track(svg, (e) => { const mx = e.clientX - svg.getBoundingClientRect().left, p = pts.reduce((a, q) => (Math.abs(x(q[0]) - mx) < Math.abs(x(a[0]) - mx) ? q : a)); tip.show(x(p[0]), y(p[1]), `${p[1].toFixed(1)}%`, [`행사가 ${fmtPx(p[0])}`]); }, tip.hide);
  });
}
export { fmtQty };
