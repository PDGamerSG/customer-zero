// Keeps the canvas up to date with one animation frame loop that stops when nothing moves.
import { drawWall, type Brush, type Colors, type Envelope } from "./wall-draw.ts";
import { staggerDelays, type Point, type WallLayout } from "./wall-layout.ts";

export type Surface = {
  width: number;
  height: number;
  readonly clientWidth: number;
  style: { height: string };
  getContext: (kind: "2d") => (Brush & { setTransform: (...m: number[]) => void; clearRect: Brush["fillRect"] }) | null;
};

export type Motion = { done: () => boolean; stop: () => void };

export type PainterDeps = {
  canvas: Surface;
  colors: Colors;
  envelopes: Envelope[];
  ratio: () => number;
  frame: (draw: () => void) => number;
  cancel: (id: number) => void;
  /** Changes the nodes over time until they match the targets. */
  move: (nodes: Point[], targets: Point[], delays: number[]) => Motion;
};

export function createPainter(deps: PainterDeps) {
  const { canvas } = deps;
  const nodes: Point[] = [];
  let layout: WallLayout | null = null;
  let motion: Motion | null = null;
  let lifted = -1;
  let visible = false;
  let pending = 0;
  let previousHeight = 0;

  function fit(height: number): void {
    const ratio = deps.ratio();
    const width = Math.round(canvas.clientWidth * ratio);
    const tall = Math.round(height * ratio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== tall) canvas.height = tall;
    canvas.style.height = `${height}px`;
  }

  function draw(): void {
    pending = 0;
    const brush = canvas.getContext("2d");
    if (!layout || !brush) return;
    const moving = motion !== null && !motion.done();
    // Tall enough for envelopes still on their way from a longer layout.
    const height = moving ? Math.max(previousHeight, layout.height) : layout.height;
    fit(height);
    const ratio = deps.ratio();
    brush.setTransform(ratio, 0, 0, ratio, 0, 0);
    brush.clearRect(0, 0, canvas.clientWidth, height);
    const { envelopes, colors } = deps;
    drawWall(brush, { nodes, envelopes, colors, cell: layout.cell, lifted });
    if (moving) request();
  }

  function request(): void {
    if (visible && pending === 0) pending = deps.frame(draw);
  }

  return {
    setLayout(next: WallLayout, animate: boolean): void {
      motion?.stop();
      motion = null;
      previousHeight = layout?.height ?? next.height;
      layout = next;
      lifted = -1;
      if (animate && nodes.length === next.points.length) {
        motion = deps.move(nodes, next.points, staggerDelays(nodes, next.points));
      } else {
        nodes.splice(0, nodes.length, ...next.points.map((point) => ({ ...point })));
      }
      request();
    },
    setLifted(at: number): void {
      if (at === lifted) return;
      lifted = at;
      request();
    },
    setVisible(next: boolean): void {
      visible = next;
      request();
    },
    destroy(): void {
      motion?.stop();
      if (pending !== 0) deps.cancel(pending);
      pending = 0;
    },
  };
}

export type Painter = ReturnType<typeof createPainter>;
