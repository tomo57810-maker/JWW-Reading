// 画面のボタンに使う絵(線だけのSVG。24×24)。HTMLの data-icon="名前" の要素に、decorate() で付ける。
// 小さな丸(d)は、指示する点(端点)を表す。
const d = (x, y) => `<circle cx="${x}" cy="${y}" r="1.9" fill="currentColor" stroke="none"/>`;
const p = (path, extra = "") => `<path d="${path}"${extra}/>`;
const dash = ' stroke-dasharray="2.5 2.5"';
const thin = ' opacity=".5"';

const ICONS = {
  menu: p("M4 7h16M4 12h16M4 17h16"),
  open: p("M3 18V6h6l2 2h8v3") + p("M3 18l3-7h15l-3 7z"),
  recent: `<circle cx="12" cy="12" r="8"/>` + p("M12 7.5V12l3 2"),
  cloud: p("M7 18a4 4 0 0 1-.3-8A5.5 5.5 0 0 1 17.2 9.6 4.2 4.2 0 0 1 17 18z"),
  save: p("M5 4h11l3 3v13H5z") + p("M8 4v5h7V4M8 20v-6h8v6"),
  export: p("M12 15V4M8 8l4-4 4 4") + p("M5 13v7h14v-7"),
  hand: p("M8 12V6.5a1.5 1.5 0 0 1 3 0V11M11 11V5a1.5 1.5 0 0 1 3 0v6M14 11V6.5a1.5 1.5 0 0 1 3 0V14c0 4-2 6.5-5.5 6.5-3 0-4.300-1.500-5.500-4l-1.700-3.400a1.400 1.400 0 0 1 2.400-1.400L8 13.500"),
  undo: p("M8 5L4 9l4 4") + p("M4 9h9.500a5.500 5.500 0 0 1 0 11H9"),
  line: p("M5 19L19 5") + d(5, 19) + d(19, 5),
  rect: p("M5 6h14v12H5z") + d(5, 18) + d(19, 6),
  circle: `<circle cx="12" cy="12" r="8"/>` + d(12, 12),
  arrow: p("M4 20L18 6") + p("M20 4l-2.400 7-4.600-4.600z", ' fill="currentColor"'),
  text: p("M5 20l7-16 7 16M7.600 14h8.800"),
  range: p("M4 4h16v16H4z", dash) + d(4, 4) + d(20, 20),
  move: p("M12 3v18M3 12h18") + p("M9.500 5.500L12 3l2.500 2.500M9.500 18.500L12 21l2.500-2.500M5.500 9.500L3 12l2.500 2.500M18.500 9.500L21 12l-2.500 2.500"),
  copy: p("M4 4h11v11H4z", thin) + p("M9 9h11v11H9z"),
  erase: p("M9 19l-5-5 9-9 7 7-7 7z") + p("M8.500 9.500l7 7M9 19h11"),
  offset: p("M6 20V4", thin) + p("M17 20V4") + p("M8.500 12h5.500M11.800 9.800L14 12l-2.200 2.200"),
  corner: p("M6 20V7h13") + p("M6 7V3M6 7H2.500", dash + thin) + d(6, 7),
  trim: p("M19 3v18", thin) + p("M3 12h8") + p("M11 12h8", dash) + p("M13.500 9l3 3-3 3"),
  dim: p("M4 8v8M20 8v8M4 12h16") + p("M7 9.500L4 12l3 2.500M17 9.500l3 2.500-3 2.500"),
  area: p("M4 19L7 6l12-2 1 13z", ' fill="currentColor" fill-opacity=".22"') + d(4, 19) + d(7, 6) + d(19, 4) + d(20, 17),
  route: p("M4 19l5-9 6 5 5-10") + d(4, 19) + d(9, 10) + d(15, 15) + d(20, 5),
  mark: `<circle cx="12" cy="12" r="5"/>` + p("M12 3v18M3 12h18"),
  pen: p("M4 20l1.500-5L16 4.500l3.500 3.500L9 18.500z") + p("M13.500 7l3.500 3.500"),
  comment: p("M4 5h16v11h-9l-4 4v-4H4z") + p("M8 9h8M8 12h5"),
  wall: p("M4 9l8-4 8 4-8 4zM4 9v6l8 4 8-4V9M12 13v6"),
  pipe: p("M3 8h9a5 5 0 0 1 5 5v8M3 14h7a1 1 0 0 1 1 1v6") + p("M3 6.500v9M9.500 21h9"),
  lock: p("M6 11h12v9H6z") + p("M8.500 11V8a3.500 3.500 0 0 1 7 0v3") + d(12, 15.5),
  fit: p("M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"),
  zoomin: `<circle cx="10.500" cy="10.500" r="6.500"/>` + p("M15.500 15.500L20 20M7.500 10.500h6M10.500 7.500v6"),
  zoomout: `<circle cx="10.500" cy="10.500" r="6.500"/>` + p("M15.500 15.500L20 20M7.500 10.500h6"),
  back: `<circle cx="10.500" cy="10.500" r="6.500"/>` + p("M15.500 15.500L20 20M13 10.500H8M10 8l-2.500 2.500L10 13"),
  layers: p("M12 4l9 5-9 5-9-5zM3 13l9 5 9-5"),
  theme: `<circle cx="12" cy="12" r="8"/>` + p("M12 4a8 8 0 0 1 0 16z", ' fill="currentColor"'),
  view2d: p("M4 5h16v14H4zM4 11h7M11 5v14M15 13h5"),
  iso: p("M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9"),
  top: p("M5 9h14v11H5zM5 15h6M11 9v11") + p("M12 1.500v4M10 4l2 2 2-2"),
  front: p("M5 8h14v12H5zM9 20v-6h4v6M15.500 11.500h1.500"),
  split: p("M4 5h16v14H4zM12 5v14"),
  xray: p("M3 12s3.500-6 9-6 9 6 9 6-3.500 6-9 6-9-6-9-6z") + `<circle cx="12" cy="12" r="2.600"/>`,
  ceil: p("M4 6h16v4H4z", ' fill="currentColor" fill-opacity=".25"') + p("M6 10v10M18 10v10"),
  plan: p("M3 15l9-4 9 4-9 4z") + p("M8 13l8.500 4M12 11v0"),
  layers3: p("M12 3.500 21 8l-9 4.500L3 8z") + p("M3 12.500l9 4.500 9-4.500") + p("M3 16.700l9 4.500 9-4.500"),
  parts: p("M9 6h11M9 12h11M9 18h11") + d(5, 6) + d(5, 12) + d(5, 18),
  speed: p("M4 17a8.500 8.500 0 1 1 16 0") + p("M12 15l4-5") + d(12, 15),
  color: `<circle cx="9" cy="9.500" r="5"/><circle cx="15" cy="9.500" r="5"/><circle cx="12" cy="14.500" r="5"/>`,
  help: `<circle cx="12" cy="12" r="8.500"/>` + p("M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.700.400-1 .900-1 1.700") + d(12, 16.6),
  file: p("M6 3h8l4 4v14H6zM14 3v4h4"),
  draw: p("M5 19L15 5") + `<circle cx="16" cy="15" r="4"/>`,
};

export function icon(name) {
  const box = document.createElement("span");
  box.className = "ico";
  box.setAttribute("aria-hidden", "true");
  box.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ""}</svg>`; // 中身は、上の決まった絵だけ
  return box;
}

/** data-icon のある要素の先頭に、絵を付ける。 */
export function decorate(root = document) {
  for (const e of root.querySelectorAll("[data-icon]")) if (!e.querySelector(":scope > .ico")) e.prepend(icon(e.dataset.icon));
}
