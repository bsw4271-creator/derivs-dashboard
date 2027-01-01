// 그림 배치 계산(화면 없이 시험할 수 있게 따로 둔다)

// 정사각형에 가깝게 나누는 트리맵. 큰 것부터 놓고, 묶은 칸(rest)은 늘 맨 끝에 둔다. items = [{ v, ... }], 돌려주는 값은 [{ item, x, y, w, h }]
export function treemap(items, W, H) {
  const list = items.filter((d) => d.v > 0).sort((a, b) => !!a.rest - !!b.rest || b.v - a.v), total = list.reduce((s, d) => s + d.v, 0), out = [];
  if (!total || W <= 0 || H <= 0) return out;
  const k = (W * H) / total;
  let x = 0, y = 0, w = W, h = H, i = 0;
  const worst = (row, side) => { const s = row.reduce((z, a) => z + a, 0); return Math.max(...row.map((a) => Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)))); };
  while (i < list.length) {
    const side = Math.min(w, h), row = [list[i].v * k];
    let j = i + 1;
    while (j < list.length && worst([...row, list[j].v * k], side) <= worst(row, side)) row.push(list[j++].v * k);
    const s = row.reduce((z, a) => z + a, 0), t = s / side;
    let o = 0;
    row.forEach((a, n) => { const len = a / t; out.push(w >= h ? { item: list[i + n], x, y: y + o, w: t, h: len } : { item: list[i + n], x: x + o, y, w: len, h: t }); o += len; });
    if (w >= h) { x += t; w -= t; } else { y += t; h -= t; }
    i = j;
  }
  return out;
}

// 너무 좁아 누를 수 없는 칸이 없어질 때까지 작은 종목부터 하나로 묶는다. 묶은 칸의 item은 { rest: [...] }
export function mapTiles(items, W, H, min = 36) {
  const list = items.filter((d) => d.v > 0).sort((a, b) => b.v - a.v);
  for (let n = list.length; n > 0; n--) {
    const rest = list.slice(n), out = treemap(rest.length ? [...list.slice(0, n), { rest, v: rest.reduce((s, d) => s + d.v, 0) }] : list, W, H);
    if (out.every((c) => c.item.rest || Math.min(c.w, c.h) >= min)) return out;
  }
  return treemap(list, W, H);
}

// 한 시간이 유난히 크면 나머지 막대가 안 보인다. 그럴 때만 눈금을 낮추고, 넘는 막대는 잘라 그린다.
export function barCap(values) {
  const v = values.filter((x) => x > 0).sort((a, b) => b - a);
  if (v.length < 8) return v[0] ?? 1;
  const ref = v[Math.max(3, Math.ceil(v.length * 0.03))] ?? v.at(-1);
  return v[0] > ref * 4 ? ref * 2 : v[0];
}

// 7일 가격을 4시간 간격으로 줄인다. 마지막 값은 항상 남긴다.
export const sparkPoints = (bars, hours = 168, step = 4) => bars.slice(-hours - 1).filter((_, i, a) => (a.length - 1 - i) % step === 0).map((b) => b[4]);
