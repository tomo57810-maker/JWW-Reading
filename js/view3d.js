// 3D表示。three.js(vendor/)を使い、部品(parts3d.js が作る形)と、床に敷く平面図(線と文字)を表示する。
// 指1本で回す、2本で拡大・移動(OrbitControlsの既定)。部品をタップすると選べる。
import { aciToRgb } from "./aci.js";
import { segmentsOf } from "./parts3d.js";

const WALL_DEFAULT = [206, 210, 214];
const PIPE_DEFAULT = [30, 111, 217];
const GLASS = [120, 190, 235];
const CEILING = [246, 243, 232];
// 扉・窓・巾木の、部品ごとの色と質感 [色, ざらつき, 金属らしさ]
const FITTING = {
  door: [[226, 214, 190], 0.6, 0], wood: [[186, 146, 100], 0.75, 0], sus: [[182, 188, 195], 0.32, 0.12], frame: [[204, 209, 215], 0.4, 0.08],
  panel: [[232, 235, 238], 0.6, 0], trim: [[222, 225, 228], 0.5, 0.04], hard: [[150, 156, 164], 0.28, 0.15], base: [[128, 118, 106], 0.85, 0],
};
// 機器・衛生器具・ダクトの色と質感
const EQUIP = {
  eqLamp: [[255, 251, 232], 0.4, 0], eqGreen: [[52, 168, 92], 0.45, 0], eqWood: [[196, 170, 134], 0.6, 0], eqWhite: [[238, 240, 241], 0.5, 0], eqCeramic: [[250, 250, 248], 0.12, 0], eqSteel: [[176, 184, 192], 0.42, 0.2], eqDark: [[62, 68, 76], 0.7, 0], eqIvory: [[214, 208, 190], 0.55, 0], eqSus: [[190, 196, 203], 0.28, 0.25],
  eqChrome: [[205, 211, 218], 0.12, 0.35], eqGlass: [[150, 205, 235], 0.1, 0], eqMirror: [[176, 206, 222], 0.05, 0.3], eqRed: [[206, 40, 34], 0.45, 0], eqBlue: [[40, 110, 200], 0.45, 0], eqYellow: [[232, 184, 30], 0.45, 0],
};
const isEquip = (kind) => Object.hasOwn(EQUIP, kind);
const isPipe = (kind) => kind === "pipe" || kind === "duct";
const ZINC = [196, 203, 210]; // 亜鉛鉄板のダクト。系統が分かるように、系統の色を混ぜる
const isFitting = (kind) => Object.hasOwn(FITTING, kind) && kind !== "base";
const isGlass = (kind) => kind === "glass" || kind === "frost";
const CLEAR = 0.14; // 「この壁を透明に」にした部品の濃さ
const isCeiling = (kind) => kind.startsWith("ceiling");
const TAP_PX = 8; // 指がこれ以上動いたら、タップではなく、回す・動かす操作
const MAX_TEXTURE = 4096;

function partColor(s) {
  if (s.mat === "glass") return GLASS;
  if (s.mat === "frost") return [214, 228, 236];
  if (Object.hasOwn(FITTING, s.mat ?? "")) return FITTING[s.mat][0];
  if (isEquip(s.mat ?? "")) return EQUIP[s.mat][0];
  if (s.mat === "duct") return aciToRgb(s.color, false).map((v, i) => Math.round(v * 0.42 + ZINC[i] * 0.58));
  if (s.mat && isCeiling(s.mat)) return CEILING;
  const aci = s.color;
  if (!Number.isInteger(aci) || aci === 7 || aci === 0) return s.kind === "pipe" ? PIPE_DEFAULT : WALL_DEFAULT;
  return aciToRgb(aci, false);
}

/** 伸びていく、小数の列(部品が多くても、メモリーを使いすぎないように)。 */
class Floats {
  constructor() {
    this.a = new Float32Array(4608);
    this.length = 0;
  }
  add(...points) {
    if (this.length + points.length * 3 > this.a.length) {
      const b = new Float32Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    for (const p of points) {
      this.a[this.length++] = p[0];
      this.a[this.length++] = p[1];
      this.a[this.length++] = p[2];
    }
  }
  done() {
    return this.a.slice(0, this.length);
  }
}

export class View3D {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.ready = null;
    this.T = null; // three.js
    this.onPick = () => {}; // 部品をタップしたとき(部品の番号、または null)
    this.bounds = null; // 部品を囲む箱(m)
    this.planBounds = null;
    this.selected = null;
    this.walls = { alpha: 1, fittings: false }; // 壁の濃さ(1=ふつう、0=見えない)、扉・窓も同じように透明にするか
    this.ceiling = true; // 天井を出す
    this.pickables = []; // { mesh, starts, ids }: 三角形の番号から、部品を引く表
    this.raf = 0;
    this.dirty = true;
    this.anim = null;
    this.speed = { rotate: 0.4, pan: 1, zoom: 1 }; // 操作の速さ(1 = three.js の標準。回すのは、標準だと速すぎる)
  }

  /** 回す・動かす・拡大縮小の速さを変える。 */
  setSpeed(speed) {
    this.speed = speed;
    if (this.controls) Object.assign(this.controls, { rotateSpeed: speed.rotate, panSpeed: speed.pan, zoomSpeed: speed.zoom });
  }

  async #init() {
    const [T, { OrbitControls }] = await Promise.all([import("three"), import("three/addons/controls/OrbitControls.js")]);
    this.T = T;
    this.renderer = new T.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new T.Scene();
    this.scene.background = new T.Color(0xeef1f5);
    this.camera = new T.PerspectiveCamera(40, 1, 0.05, 5000);
    this.scene.add(new T.HemisphereLight(0xffffff, 0xb9bfc9, 2.2));
    // 日の当たる側と、反対側から当てる弱い光(部屋の中や、陰になる面の細部も見えるように)
    for (const [power, ...at] of [[1.5, -7, 12, 5], [0.7, 8, 5, -6]]) {
      const sun = new T.DirectionalLight(0xffffff, power);
      sun.position.set(...at);
      this.scene.add(sun);
    }
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false; // 2本指で動かすとき、床に沿って動く
    this.controls.zoomToCursor = true;
    this.setSpeed(this.speed);
    this.controls.addEventListener("change", () => (this.dirty = true));
    this.controls.addEventListener("start", () => (this.anim = null));
    this.partsGroup = new T.Group();
    this.planGroup = new T.Group();
    this.markGroup = new T.Group();
    this.scene.add(this.partsGroup, this.planGroup, this.markGroup);
    this.#bindTap();
  }

  async init() {
    this.ready ??= this.#init();
    await this.ready;
  }

  #bindTap() {
    let down = null;
    this.canvas.addEventListener("pointerdown", (ev) => (down = down ? { multi: true } : { x: ev.clientX, y: ev.clientY, id: ev.pointerId }));
    this.canvas.addEventListener("pointercancel", () => (down = null));
    this.canvas.addEventListener("pointerup", (ev) => {
      const d = down;
      if (d?.multi) {
        if (!ev.isPrimary) return;
        down = null;
        return;
      }
      down = null;
      if (!d || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > TAP_PX) return;
      const r = this.canvas.getBoundingClientRect();
      this.onPick(this.pickAt(ev.clientX - r.left, ev.clientY - r.top));
    });
  }

  /** 画面の点にある部品の番号。配管は細いので、まわりも少し調べる。 */
  pickAt(px, py) {
    const T = this.T, w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const ray = new T.Raycaster();
    this.scene.updateMatrixWorld();
    const cast = (x, y) => {
      ray.setFromCamera(new T.Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1), this.camera);
      let best = null;
      for (const p of this.pickables) {
        if (isCeiling(p.kind) && !this.ceiling) continue;
        if (!p.mesh.visible) continue;
        const hit = ray.intersectObject(p.mesh, false)[0];
        if (!hit) continue;
        // 壁を透かしているときは、配管を先に選ぶ
        const d = hit.distance + (this.xray && !isPipe(p.kind) && !isEquip(p.kind) ? 1e6 : 0) + (p.clear ? 2e6 : 0) + (p.last ? 1e7 : 0);
        if (!best || d < best.d) best = { d, id: p.idAt(hit.faceIndex), kind: p.kind, at: hit.point };
      }
      return best;
    };
    const center = cast(px, py);
    if (center && isPipe(center.kind)) return { id: center.id, at: center.at };
    for (const r of [5, 10]) {
      for (let k = 0; k < 8; k++) {
        const near = cast(px + Math.cos((k * Math.PI) / 4) * r, py + Math.sin((k * Math.PI) / 4) * r);
        if (near && isPipe(near.kind) && (this.xray || !center || near.d < center.d + 0.5)) return { id: near.id, at: near.at };
      }
    }
    return center ? { id: center.id, at: center.at } : null;
  }

  resize() {
    if (!this.renderer) return;
    const r = this.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(1, Math.floor(r.width)), h = Math.max(1, Math.floor(r.height));
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  #clear(group) {
    for (const o of [...group.children]) {
      group.remove(o);
      o.geometry?.dispose();
      o.material?.map?.dispose();
      o.material?.dispose();
    }
  }

  /** 部品の形(buildScene の結果)を、3Dに置く。同じ色の形は、1つにまとめる(部品が多くても重くならないように)。 */
  setParts(shapes) {
    const T = this.T;
    this.#clear(this.partsGroup);
    this.pickables = [];
    const groups = new Map();
    const groupOf = (s) => {
      const rgb = partColor(s), kind = s.mat ?? s.kind;
      const k = `${rgb.join(",")}|${kind}|${s.clear ? 1 : 0}`;
      if (!groups.has(k)) groups.set(k, { rgb, kind, one: Boolean(s.clear), pos: new Floats(), nor: new Floats(), starts: [], ids: [] });
      const g = groups.get(k);
      if (g.ids.at(-1) !== s.part) {
        g.starts.push(g.pos.length / 9);
        g.ids.push(s.part);
      }
      return g;
    };
    const tri = (g, part, a, b, c, na, nb, nc) => {
      g.pos.add(a, b, c);
      g.nor.add(na, nb, nc);
    };
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const unit = (a) => {
      const n = Math.hypot(a[0], a[1], a[2]) || 1;
      return [a[0] / n, a[1] / n, a[2] / n];
    };
    for (const q of shapes.quads) {
      const g = groupOf(q), [a, b, c, d] = q.c;
      const n = unit(cross(sub(b, a), sub(c, a)));
      tri(g, q.part, a, b, c, n, n, n);
      if (c !== d) tri(g, q.part, a, c, d, n, n, n);
    }
    // 管: 中心線に沿って、輪を並べてつなぐ
    const tube = (s, pts, r, cap) => {
      const g = groupOf(s), TUBE_SIDES = r < 0.004 ? 4 : r < 0.016 ? 8 : r < 0.03 ? 10 : r > 0.09 ? 18 : 14;
      let u = unit(sub(pts[1], pts[0]));
      let side = unit(cross(u, Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const rings = pts.map((p, i) => {
        const t = unit(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]));
        // 前の輪の向きを、いまの向きに直角になるようにして引き継ぐ(ねじれないように)
        const k = side[0] * t[0] + side[1] * t[1] + side[2] * t[2];
        side = unit([side[0] - t[0] * k, side[1] - t[1] * k, side[2] - t[2] * k]);
        const up = cross(t, side);
        const ring = [];
        for (let j = 0; j < TUBE_SIDES; j++) {
          const a = (j / TUBE_SIDES) * 2 * Math.PI, c = Math.cos(a), n = Math.sin(a);
          const nn = [side[0] * c + up[0] * n, side[1] * c + up[1] * n, side[2] * c + up[2] * n];
          ring.push({ p: [p[0] + nn[0] * r, p[1] + nn[1] * r, p[2] + nn[2] * r], n: nn });
        }
        return { ring, p, t };
      });
      for (let i = 1; i < rings.length; i++) {
        for (let j = 0; j < TUBE_SIDES; j++) {
          const a = rings[i - 1].ring[j], b = rings[i - 1].ring[(j + 1) % TUBE_SIDES], c = rings[i].ring[(j + 1) % TUBE_SIDES], d = rings[i].ring[j];
          tri(g, s.part, a.p, b.p, c.p, a.n, b.n, c.n);
          tri(g, s.part, a.p, c.p, d.p, a.n, c.n, d.n);
        }
      }
      if (cap) for (const [e, sign] of [[rings[0], -1], [rings.at(-1), 1]]) {
        const n = [e.t[0] * sign, e.t[1] * sign, e.t[2] * sign];
        for (let j = 0; j < TUBE_SIDES; j++) tri(g, s.part, e.p, e.ring[j].p, e.ring[(j + 1) % TUBE_SIDES].p, n, n, n);
      }
    };
    for (const t of shapes.tubes ?? []) tube(t, t.pts, t.r, true);
    for (const c of shapes.cyls) if (c.a.some((v, i) => v !== c.b[i])) tube(c, [c.a, c.b], c.r, true);
    const ball = [];
    for (let i = 0; i <= 8; i++) {
      const row = [];
      for (let j = 0; j <= 12; j++) {
        const a = (i / 8) * Math.PI, b = (j / 12) * 2 * Math.PI;
        row.push([Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)]);
      }
      ball.push(row);
    }
    for (const s of shapes.spheres) {
      const g = groupOf(s), at = (n) => [s.c[0] + n[0] * s.r, s.c[1] + n[1] * s.r, s.c[2] + n[2] * s.r];
      for (let i = 0; i < 8; i++) for (let j = 0; j < 12; j++) {
        const a = ball[i][j], b = ball[i][j + 1], c = ball[i + 1][j + 1], d = ball[i + 1][j];
        if (i > 0) tri(g, s.part, at(a), at(b), at(c), a, b, c);
        if (i < 7) tri(g, s.part, at(a), at(c), at(d), a, c, d);
      }
    }
    for (const g of groups.values()) {
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.BufferAttribute(g.pos.done(), 3));
      geo.setAttribute("normal", new T.BufferAttribute(g.nor.done(), 3));
      const clear = isGlass(g.kind), fit = FITTING[g.kind] ?? EQUIP[g.kind] ?? (g.kind === "duct" ? [null, 0.38, 0.15] : null), glass = g.kind === "eqGlass", flat = g.kind === "ceiling" || g.kind === "ceilingLow", low = g.kind === "ceilingLow";
      const mat = flat ? new T.MeshBasicMaterial({ color: low ? 0xdcd5c0 : 0xe9e6da, side: T.BackSide }) : g.kind === "ceilingStep" ? new T.MeshBasicMaterial({ color: 0xcfc7ae, side: T.DoubleSide }) : new T.MeshStandardMaterial({
        color: new T.Color().setRGB(g.rgb[0] / 255, g.rgb[1] / 255, g.rgb[2] / 255, T.SRGBColorSpace), side: T.DoubleSide,
        ...(g.kind === "eqWhite" || g.kind === "eqCeramic" ? { emissive: 0xffffff, emissiveIntensity: 0.16 } : g.kind === "eqLamp" ? { emissive: 0xfff6d8, emissiveIntensity: 0.75 } : {}), // 天井の機器を下から見ても、白く見えるように
        roughness: g.kind === "pipe" ? 0.45 : fit ? fit[1] : clear ? 0.15 : 0.9, metalness: fit ? fit[2] : 0, transparent: clear || glass, opacity: glass ? 0.32 : 1, depthWrite: !clear && !glass,
        polygonOffset: !isPipe(g.kind), polygonOffsetFactor: 1, polygonOffsetUnits: 1, // 輪郭線が、面に埋もれないように
      });
      const mesh = new T.Mesh(geo, mat);
      mesh.userData.kind = g.kind;
      mesh.userData.one = g.one;
      this.partsGroup.add(mesh);
      let top = null;
      if (flat) {
        // 天井: 下(部屋の中)からは、ふつうの面。上からは、部屋の中が見えるように、うすい面
        const over = new T.Mesh(geo, new T.MeshBasicMaterial({ color: low ? 0xe08a1e : 0x2f7fd6, side: T.FrontSide, transparent: true, opacity: low ? 0.45 : 0.16, depthWrite: false }));
        over.userData.kind = "ceilingTop";
        this.partsGroup.add(over);
        top = over;
      }
      const { starts, ids } = g;
      for (const m of top ? [mesh, top] : [mesh]) this.pickables.push({
        mesh: m, kind: g.kind, clear: g.one, starts, ids, last: m === top, // 上から見た天井は、ほかに何もない所でだけ選ぶ
        idAt(face) {
          let lo = 0, hi = starts.length - 1;
          while (lo < hi) {
            const m = (lo + hi + 1) >> 1;
            if (starts[m] <= face) lo = m;
            else hi = m - 1;
          }
          return ids[lo];
        },
      });
    }
    // 輪郭線
    const boxes = [];
    for (const q of shapes.quads) if (q.outline && !q.clear) for (let i = 0; i < 4; i++) boxes.push([q.c[i], q.c[(i + 1) % 4]]);
    for (const [kind, list, color] of [["edges", [...(shapes.lines ?? []), ...boxes], 0x4a5260], ["fitEdges", shapes.fitLines ?? [], 0x7d8490], ["clearEdges", shapes.clearLines ?? [], 0x4a5260], ["equipEdges", shapes.equipLines ?? [], 0x8d949d]]) {
      if (!list.length) continue;
      const geo = new T.BufferGeometry(), pos = new Float32Array(list.length * 6);
      list.forEach(([a, b], i) => pos.set([a[0], a[1], a[2], b[0], b[1], b[2]], i * 6));
      geo.setAttribute("position", new T.BufferAttribute(pos, 3));
      const line = new T.LineSegments(geo, new T.LineBasicMaterial({ color }));
      line.userData.kind = kind;
      this.partsGroup.add(line);
    }
    if (shapes.ceilLines?.length) {
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(shapes.ceilLines.flat(2), 3));
      const line = new T.LineSegments(geo, new T.LineBasicMaterial({ color: 0x8a6a2c }));
      line.userData.kind = "ceilingLine";
      this.partsGroup.add(line);
    }
    this.#boundsFrom(shapes);
    this.setWalls(this.walls);
    this.setCeiling(this.ceiling);
    this.select(this.selected);
  }

  /** 壁を透かしているか(透かしているときは、向こうの配管を先に選ぶ)。 */
  get xray() {
    return this.walls.alpha < 0.95;
  }

  /** 壁の濃さを変える。alpha: 1=ふつう、0=見えない。fittings: 扉・窓も、いっしょに透明にする。 */
  setWalls({ alpha, fittings }) {
    this.walls = { alpha, fittings };
    const put = (m, a, solid = 1) => {
      const o = Math.max(0, Math.min(1, a * solid));
      m.visible = o > 0.01;
      m.material.transparent = o < 0.99;
      m.material.opacity = o;
      if (!m.isLineSegments) m.material.depthWrite = o >= 0.99;
      m.material.needsUpdate = true;
    };
    const fit = fittings ? alpha : 1;
    for (const m of this.partsGroup?.children ?? []) {
      const { kind, one } = m.userData;
      if (kind === "edges") put(m, alpha >= 0.95 ? 1 : alpha <= 0 ? 0 : 0.25 + alpha * 0.5);
      else if (kind === "fitEdges") put(m, fit >= 0.95 ? 0.55 : fit <= 0 ? 0 : 0.2 + fit * 0.4);
      else if (kind === "clearEdges") put(m, Math.min(0.4, alpha <= 0 ? 0 : 1));
      else if (kind === "wall" || kind === "base") put(m, one ? Math.min(CLEAR, alpha) : alpha);
      else if (isFitting(kind)) put(m, one ? Math.min(CLEAR * 1.6, fit) : fit);
      else if (isGlass(kind)) put(m, one ? Math.min(0.5, fit) : fit, kind === "frost" ? 0.72 : 0.35);
    }
    this.dirty = true;
  }

  /** 天井を出す・隠す。 */
  setCeiling(on) {
    this.ceiling = on;
    for (const m of this.partsGroup?.children ?? []) if (m.userData.kind && isCeiling(m.userData.kind)) m.visible = on;
    this.dirty = true;
  }

  /** 部品を選んだ印(だいだい色)をつける。 */
  select(id) {
    this.selected = id;
    if (!this.T) return;
    this.#clear(this.markGroup);
    this.dirty = true;
    // 選んだ部品の三角形を、まとめた形の中から集める
    const pos = [];
    if (id) for (const p of this.pickables) if (!p.last) for (const [i, k] of p.ids.entries()) if (k === id) {
      for (const v of p.mesh.geometry.attributes.position.array.subarray(p.starts[i] * 9, i + 1 < p.starts.length ? p.starts[i + 1] * 9 : undefined)) pos.push(v);
    }
    if (!pos.length) return;
    const T = this.T, geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    this.markGroup.add(new T.Mesh(geo, new T.MeshBasicMaterial({ color: 0xff8a00, transparent: true, opacity: 0.6, side: T.DoubleSide, depthTest: false })));
  }

  #boundsFrom(shapes) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    const add = (p) => {
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]);
      y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
      z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
    };
    for (const q of shapes.quads) q.c.forEach(add);
    for (const c of shapes.cyls) { add(c.a); add(c.b); }
    for (const t of shapes.tubes ?? []) t.pts.forEach(add);
    for (const s of shapes.spheres) add(s.c);
    this.bounds = x0 === Infinity ? null : { x0, y0, z0, x1, y1, z1 };
  }

  /** 平面図を、床(高さ0)に敷く。entities: 編集後の図形、scale: 縮尺の分母、hidden: 非表示のレイヤ名の集合。 */
  setPlan(entities, { scale, hidden, visible }) {
    const T = this.T;
    this.#clear(this.planGroup);
    this.dirty = true;
    if (!visible) return;
    const s = scale / 1000;
    const pos = [], col = [], texts = [];
    const tints = new Map();
    const tint = (aci) => {
      if (!tints.has(aci)) tints.set(aci, aciToRgb(aci, false).map((v) => (v * 0.6 + 255 * 0.4) / 255)); // 薄くして、部品を目立たせる
      return tints.get(aci);
    };
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const e of entities) {
      if (!e || hidden.has(e.layer)) continue;
      if (e.type === "TEXT") {
        if (e.content && e.height > 0) texts.push(e);
        continue;
      }
      let segs = null;
      if (e.type === "LINE" || e.type === "ARC") segs = segmentsOf(e);
      else if (e.type === "CIRCLE") {
        segs = [];
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * 2 * Math.PI, b = ((i + 1) / 24) * 2 * Math.PI;
          segs.push([e.center_x + e.radius * Math.cos(a), e.center_y + e.radius * Math.sin(a), e.center_x + e.radius * Math.cos(b), e.center_y + e.radius * Math.sin(b)]);
        }
      }
      if (!segs) continue;
      const c = tint(e.color);
      for (const g of segs) {
        pos.push(g[0] * s, 0, -g[1] * s, g[2] * s, 0, -g[3] * s);
        col.push(c[0], c[1], c[2], c[0], c[1], c[2]);
        x0 = Math.min(x0, g[0], g[2]); x1 = Math.max(x1, g[0], g[2]); y0 = Math.min(y0, g[1], g[3]); y1 = Math.max(y1, g[1], g[3]);
      }
    }
    if (pos.length === 0) return;
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(col, 3));
    this.planGroup.add(new T.LineSegments(geo, new T.LineBasicMaterial({ vertexColors: true })));
    this.planBounds = { x0: x0 * s, x1: x1 * s, z0: -y1 * s, z1: -y0 * s };
    this.#planTexts(texts, s, { x0, x1, y0, y1 });
  }

  /** 部屋名などの文字を、1枚の絵にして床に敷く。部品があるときは、そのまわりだけ(細かく見えるように)。 */
  #planTexts(texts, s, area) {
    if (texts.length === 0) return;
    const T = this.T, b = this.bounds;
    let { x0, x1, y0, y1 } = area;
    if (b) {
      x0 = Math.max(x0, b.x0 / s - 20); x1 = Math.min(x1, b.x1 / s + 20);
      y0 = Math.max(y0, -b.z1 / s - 20); y1 = Math.min(y1, -b.z0 / s + 20);
    }
    const w = x1 - x0, h = y1 - y0;
    if (!(w > 0 && h > 0)) return;
    const k = Math.min(MAX_TEXTURE / w, MAX_TEXTURE / h, 24);
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(w * k);
    canvas.height = Math.ceil(h * k);
    const c = canvas.getContext("2d");
    c.fillStyle = "#59616e";
    c.textBaseline = "alphabetic";
    let n = 0;
    for (const e of texts) {
      if (e.x < x0 - 30 || e.x > x1 || e.y < y0 - 30 || e.y > y1) continue;
      const px = e.height * k;
      if (px < 5) continue;
      c.save();
      c.translate((e.x - x0) * k, (y1 - e.y) * k);
      c.rotate((-(e.rotation ?? 0) * Math.PI) / 180);
      c.font = `${px}px "BIZ UDPGothic", "Noto Sans JP", sans-serif`;
      const full = Math.hypot((e.end_x ?? e.x) - e.x, (e.end_y ?? e.y) - e.y) * k, m = c.measureText(e.content).width;
      if (full > 0 && m > 0) c.scale(full / m, 1);
      c.fillText(e.content, 0, 0);
      c.restore();
      n += 1;
    }
    if (n === 0) return;
    const tex = new T.CanvasTexture(canvas);
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    tex.colorSpace = T.SRGBColorSpace;
    const mesh = new T.Mesh(new T.PlaneGeometry(w * s, h * s), new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: T.DoubleSide }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(((x0 + x1) / 2) * s, 0.004, (-(y0 + y1) / 2) * s);
    this.planGroup.add(mesh);
  }

  /** いま見るものを囲む箱。 */
  #box() {
    if (this.bounds) return this.bounds;
    const p = this.planBounds;
    return p ? { ...p, y0: 0, y1: 0 } : { x0: -5, x1: 5, z0: -5, z1: 5, y0: 0, y1: 3 };
  }

  #setClip(dist) {
    const b = this.#box();
    const size = Math.hypot(b.x1 - b.x0, b.z1 - b.z0, 10);
    this.camera.near = Math.max(0.05, Math.min(1, dist / 200));
    this.camera.far = Math.max(size, dist) * 8;
    this.camera.updateProjectionMatrix();
  }

  /** 幅 w・奥行 d(m)が画面に収まる、カメラまでの距離。 */
  #fitDistance(w, d) {
    const t = Math.tan((this.camera.fov * Math.PI) / 360);
    return Math.max(w / this.camera.aspect, d) / (2 * t);
  }

  /** カメラを置く。center: 見る点、theta: 上からの傾き(0=真上)、phi: 横の向き。 */
  #place(center, dist, theta, phi) {
    const s = Math.sin(theta), T = this.T;
    this.controls.target.set(...center);
    this.camera.position.set(center[0] + dist * s * Math.sin(phi), center[1] + dist * Math.cos(theta), center[2] + dist * s * Math.cos(phi));
    this.camera.up.copy(new T.Vector3(0, 1, 0));
    this.#setClip(dist);
    this.controls.update();
    this.dirty = true;
  }

  /** 視点を決める: iso(斜め)/top(真上)/front(正面)。部品(なければ平面図)の全体を見る。 */
  setView(kind) {
    const b = this.#box();
    const c = [(b.x0 + b.x1) / 2, kind === "front" ? (b.y0 + b.y1) / 2 : 0, (b.z0 + b.z1) / 2];
    const w = Math.max(b.x1 - b.x0, 2), d = Math.max(b.z1 - b.z0, 2);
    this.anim = null;
    if (kind === "top") this.#place(c, this.#fitDistance(w, d) * 1.08, 0.0001, 0);
    else if (kind === "front") this.#place(c, this.#fitDistance(w, Math.max(b.y1 - b.y0, 2)) * 1.1 + d / 2, Math.PI / 2 - 0.02, 0);
    else this.#place(c, this.#fitDistance(w * 1.02, d * 0.8) * 1.05, 0.9, 0.5);
  }

  /** 平面図の画面と同じ場所(中心と、見えている幅[m])を、真上から見る。tilt なら、そこから斜めへ、なめらかに傾ける。 */
  lookFromPlan({ x, z, width }, { tilt = true } = {}) {
    const dist = width / this.camera.aspect / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.#place([x, 0, z], dist, 0.0001, 0);
    this.anim = tilt ? { t0: performance.now(), center: [x, 0, z], dist } : null;
  }

  /** いま見ている場所(中心と、見えている幅[m])。2Dに戻るとき、同じ場所を映すため。 */
  planView() {
    const t = this.controls.target, dist = this.camera.position.distanceTo(t);
    return { x: t.x, z: t.z, width: dist * 2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect };
  }

  start() {
    cancelAnimationFrame(this.raf);
    this.dirty = true;
    const loop = (now) => {
      this.raf = requestAnimationFrame(loop);
      if (this.anim) {
        const a = this.anim, k = Math.min(1, (now - a.t0) / 550), e = k < 0 ? 0 : 1 - (1 - k) ** 3;
        this.#place(a.center, a.dist, Math.max(0.0001, 0.88 * e), 0.42 * e);
        if (k >= 1) this.anim = null;
      } else this.controls.update();
      if (!this.dirty) return; // 動きがないときは、描かない(電池のため)
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.anim = null;
  }
}
