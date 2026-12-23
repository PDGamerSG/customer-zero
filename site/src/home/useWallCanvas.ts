import gsap from "gsap";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { RenderCheck } from "../lib/render-check.ts";
import { REDUCED_MOTION } from "./smooth-scroll.ts";
import type { Envelope } from "./wall-draw.ts";
import type { Group, SortBy } from "./wall-groups.ts";
import { layoutWall, nearest, type Point, type WallLayout } from "./wall-layout.ts";
import { createPainter, type Motion, type Painter } from "./wall-painter.ts";

function move(nodes: Point[], targets: Point[], delays: number[]): Motion {
  const tween = gsap.to(nodes, {
    x: (at: number) => targets[at]?.x ?? 0,
    y: (at: number) => targets[at]?.y ?? 0,
    duration: 0.65,
    ease: "power3.inOut",
    stagger: (at: number) => delays[at] ?? 0,
  });
  return { done: () => tween.progress() === 1, stop: () => tween.kill() };
}

function envelopesOf(data: RenderCheck): Envelope[] {
  return data.emails.map(({ u, findings }) => ({
    broken: findings.length > 0,
    named: Boolean(data.customers[u]?.name),
  }));
}

function painterFor(canvas: HTMLCanvasElement, data: RenderCheck): Painter {
  const style = getComputedStyle(canvas);
  const token = (name: string): string => style.getPropertyValue(name).trim();
  return createPainter({
    canvas,
    colors: { ink: token("--ink"), stamp: token("--stamp"), paper: token("--paper") },
    envelopes: envelopesOf(data),
    ratio: () => globalThis.devicePixelRatio || 1,
    frame: (draw) => requestAnimationFrame(draw),
    cancel: (id) => cancelAnimationFrame(id),
    move,
  });
}

/** Creates the painter and lets it draw only while the canvas is on screen. */
function usePainter(data: RenderCheck) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const painter = useRef<Painter | null>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return undefined;
    const made = painterFor(element, data);
    painter.current = made;
    const observer = new IntersectionObserver(([entry]) => made.setVisible(entry?.isIntersecting ?? false));
    observer.observe(element);
    return () => {
      observer.disconnect();
      made.destroy();
    };
  }, [data]);
  return { canvas, painter };
}

function useWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { box, width };
}

export function useWallCanvas(data: RenderCheck, groups: Group[], sort: SortBy) {
  const { box, width } = useWidth();
  const { canvas, painter } = usePainter(data);
  const [hover, setHover] = useState(-1);
  const drawnWidth = useRef(0);
  const layout: WallLayout | null = useMemo(
    () => (width > 0 ? layoutWall(groups, sort, width, data.customers.length) : null),
    [data, groups, sort, width],
  );

  useEffect(() => {
    if (!layout) return;
    // A resize places them at once; only a new sort makes them travel.
    const sameWidth = drawnWidth.current === width;
    drawnWidth.current = width;
    painter.current?.setLayout(layout, sameWidth && !globalThis.matchMedia(REDUCED_MOTION).matches);
    setHover(-1);
  }, [layout, width, painter]);

  useEffect(() => painter.current?.setLifted(hover), [hover, painter]);

  const pick = (event: MouseEvent<HTMLCanvasElement>): number => {
    if (!layout) return -1;
    const frame = event.currentTarget.getBoundingClientRect();
    return nearest(layout, event.clientX - frame.left, event.clientY - frame.top);
  };
  return {
    box,
    canvas,
    layout,
    hover,
    pick,
    point: (event: MouseEvent<HTMLCanvasElement>) => setHover(pick(event)),
    leave: () => setHover(-1),
  };
}
