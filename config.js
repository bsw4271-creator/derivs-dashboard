// live: 거래소에서 바로 읽는다(기본) · snapshot: 함께 담긴 저장 자료만 쓴다
export const MODE = 'live';
// 수집기가 저장한 파일의 위치. GitHub Pages(사용자.github.io/저장소/)라면 자동으로 찾는다.
const m = /^([^.]+)\.github\.io$/.exec(globalThis.location?.hostname ?? '');
const repo = globalThis.location?.pathname.split('/')[1];
export const DATA = MODE === 'snapshot' ? './snapshot/' : m && repo ? `https://raw.githubusercontent.com/${m[1]}/${repo}/data/` : './out/';
