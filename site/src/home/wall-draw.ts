// Draws the wall: one tiny window envelope per email.
import type { Point, WallLayout } from "./wall-layout.ts";

export type Envelope = { broken: boolean; named: boolean };

export type Colors = { ink: string; stamp: string; paper: string };

export type Brush = { fillStyle: unknown; globalAlpha: number; fillRect: (x: number, y: number, w: number, h: number) => void };

export type Scene = {
  nodes: Point[];
  envelopes: Envelope[];
  cell: WallLayout["cell"];
  colors: Colors;
  lifted: number;
};

const QUIET = 0.3;
const LIFT = 3;

function drawEnvelope(brush: Brush, scene: Scene, at: number, grow: number): void {
  const node = scene.nodes[at];
  const envelope = scene.envelopes[at];
  if (!node || !envelope) return;
  const width = scene.cell.width - 2 + grow * 2;
  const height = scene.cell.height - 2 + grow * 2;
  const x = node.x - grow;
  const y = node.y - grow - (grow > 0 ? LIFT : 0);
  brush.globalAlpha = envelope.broken || grow > 0 ? 1 : QUIET;
  brush.fillStyle = envelope.broken ? scene.colors.stamp : scene.colors.ink;
  brush.fillRect(x, y, width, height);
  brush.globalAlpha = 1;
  brush.fillStyle = scene.colors.paper;
  brush.fillRect(x + width * 0.15, y + height * 0.45, width * 0.6, height * 0.4);
  if (!envelope.named) return;
  brush.fillStyle = scene.colors.ink;
  brush.fillRect(x + width * 0.25, y + height * 0.6, width * 0.35, 1);
}

export function drawWall(brush: Brush, scene: Scene): void {
  scene.envelopes.forEach((_, at) => {
    if (at !== scene.lifted) drawEnvelope(brush, scene, at, 0);
  });
  // Last, so it sits over its neighbours.
  drawEnvelope(brush, scene, scene.lifted, LIFT);
}
