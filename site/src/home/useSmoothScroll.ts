import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import "lenis/dist/lenis.css";
import { useEffect } from "react";
import { shouldSmoothScroll } from "./smooth-scroll.ts";

gsap.registerPlugin(ScrollTrigger);

/** Lenis, driven by the GSAP ticker so scroll-tied motion stays in step. */
export function useSmoothScroll(): void {
  useEffect(() => {
    if (!shouldSmoothScroll((query) => globalThis.matchMedia(query))) return undefined;
    // autoToggle stops it while a dialog or select has locked the page.
    const lenis = new Lenis({ anchors: true, autoToggle: true });
    const tick = (seconds: number): void => lenis.raf(seconds * 1000);
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add(tick);
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, []);
}
