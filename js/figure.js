/** 姿図(joinery.js が読んだ、扉や窓を正面から見た形)の、左右を入れ替える。 */
export const mirrorFigure = (f) => ({
  ...f, ...(f.slide ? { slide: -f.slide } : {}),
  panes: f.panes.map((p) => [f.w - p[2], p[1], f.w - p[0], p[3], p[4]]),
  leaves: f.leaves.map((l) => ({ ...l, x0: f.w - l.x1, x1: f.w - l.x0, h: -l.h })),
});
