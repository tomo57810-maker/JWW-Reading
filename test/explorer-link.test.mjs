import test from "node:test";
import assert from "node:assert/strict";

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { listDrawings, signIn, splitPaths } = await import("../js/explorer-link.js");
const ID = "tDaZkaYPHaHZmyE18U2Etw";
const res = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => String(body) });

test("貼り付けた文字を、パスの一覧にする", () => {
  assert.deepEqual(splitPaths('"\\\\s\\a b\\JWW"\r\n\n C:\\x \nC:\\x'), ["\\\\s\\a b\\JWW", "C:\\x"]);
  assert.deepEqual(splitPaths(" \n"), []);
});

test("初めてはログインを聞き、次からは聞かない。印が切れたら、もう一度聞く。よその場所のアドレスは使わない", async () => {
  let asked = 0, good = "k1";
  const login = async () => (asked++, { key: good, user: "u" });
  const server = async (url, o) => {
    assert.match(url, /^https:\/\/i-sf\.tailbc9241\.ts\.net\/api\/drawlist$/);
    if (o.headers["X-Auth"] !== good) return res(401, "unauthorized");
    return res(200, { items: [{ name: "a.jww", dl: `/api/dfile/${ID}/a.jww` }, { name: "b", dl: ".evil.example/api/dfile/" + ID + "/b.jww" }], more: false });
  };
  assert.deepEqual((await listDrawings(["p"], login, server)).targets.map((t) => t.name), ["a.jww"]);
  await listDrawings(["p"], login, server);
  assert.equal(asked, 1);
  good = "k2";
  await listDrawings(["p"], login, server);
  assert.equal(asked, 2);
  good = "k3";
  assert.equal(await listDrawings(["p"], async () => null, server), null);
});

test("だめなわけを、言葉で返す", async () => {
  const login = async () => ({ key: "k", user: "u" });
  await assert.rejects(listDrawings(["p"], login, async () => res(502, "x")), /会社PC/);
  await assert.rejects(listDrawings(["p"], login, async () => res(404, "「あ」が見つかりません")), /「あ」が見つかりません/);
  await assert.rejects(listDrawings(["p"], login, async () => { throw new TypeError("x"); }), /つながりません/);
  await assert.rejects(signIn("u", "p", async () => res(403, "forbidden")), /違います/);
  await assert.rejects(signIn("u", "p", async () => res(429, "x")), /15分/);
});
