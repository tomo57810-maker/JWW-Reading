import test from "node:test";
import assert from "node:assert/strict";
import { setupBackGuard } from "../js/back-guard.js";

const fakeWindow = (userAgent, maxTouchPoints) => {
  const made = [], on = {};
  return { made, on, navigator: { userAgent, maxTouchPoints }, addEventListener: (k, f) => (on[k] = f), CloseWatcher: class { constructor() { made.push(this); } destroy() {} } };
};

test("戻る操作を、触る前から受け止め、受けるたびに作り直す", () => {
  const w = fakeWindow("Mozilla/5.0 (Linux; Android 16; K)", 5);
  let n = 0;
  assert.equal(setupBackGuard(() => n++, w), true);
  assert.equal(w.made.length, 1);
  for (let i = 0; i < 5; i++) w.made.at(-1).onclose();
  assert.equal(n, 5);
  assert.equal(w.made.length, 6);
  w.on.keydown({ key: "Escape" });
  w.made.at(-1).onclose();
  assert.equal(n, 5); // Esc は数えない
  assert.equal(w.made.length, 7);
});

test("パソコンでは使わない", () => {
  const w = fakeWindow("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10);
  assert.equal(setupBackGuard(() => {}, w), false);
  assert.equal(w.made.length, 0);
});
