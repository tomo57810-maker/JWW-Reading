// JWC の読み込みで、「一時点(header.temporary_points)の、使っていない枠に、前の図面の値が残っている」ために、ezjww が、読めないと断る場合の、手直し。
// 使っていない枠は、図面の図形に関係ないので、断られた場所(byte)の 8 バイトを 0 にして、読み直す(最大 400 回)。図形・文字・レイヤは変わらない。
// 使い方: bytes = repairJwc(bytes, (b) => readJwcDocument(b))
export function repairJwc(input, probe) {
  const bytes = new Uint8Array(input); // 元は変えない
  let last = -1, step = 8;
  for (let tries = 0; tries < 400; tries++) {
    try { probe(bytes); return bytes; } catch (e) {
      const msg = typeof e === "string" ? e : (e && e.message) || String(e);
      const m = /at byte (\d+) \(header\.temporary_points\)/.exec(msg);
      if (!m) return bytes; // 別の理由。読む側が、そのまま、断る
      const off = +m[1];
      if (off === last) step = 16; // 同じ場所で止まるときは、広げる
      last = off;
      for (let k = 0; k < step && off + k < bytes.length; k++) bytes[off + k] = 0;
    }
  }
  return bytes;
}
