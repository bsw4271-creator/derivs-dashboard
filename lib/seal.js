// 재배포할 수 없는 자료를 공개 저장소에 둘 때 암호문구로 잠근다. 브라우저와 Node에서 같은 코드를 쓴다.
// JSON → gzip → AES-GCM. 열쇠는 암호문구에서 PBKDF2로 만든다. 문구가 틀리면 unseal이 실패한다.
const E = new TextEncoder(), D = new TextDecoder(), keys = new Map();
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const pipe = async (u, stream) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(stream)).arrayBuffer());

function keyOf(pass, salt) {
  const p = pass.normalize('NFC').trim(), id = salt + p;
  if (!keys.has(id)) keys.set(id, crypto.subtle.importKey('raw', E.encode(p), 'PBKDF2', false, ['deriveKey'])
    .then((k) => crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: 300000 }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])));
  return keys.get(id);
}
export const newSalt = () => b64(crypto.getRandomValues(new Uint8Array(16)));
export async function seal(pass, data, salt = newSalt()) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), plain = await pipe(E.encode(JSON.stringify(data)), new CompressionStream('gzip'));
  return { sealed: 1, salt, iv: b64(iv), ct: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(pass, salt), plain))) };
}
export async function unseal(pass, box) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, await keyOf(pass, box.salt), unb64(box.ct));
  return JSON.parse(D.decode(await pipe(plain, new DecompressionStream('gzip'))));
}
