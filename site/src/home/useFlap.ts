import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useRef } from "react";

gsap.registerPlugin(ScrollTrigger);

/** Closes the envelope flap as the footer scrolls in. Without motion it stays closed. */
export function useFlap() {
  const envelope = useRef<HTMLDivElement>(null);
  const flap = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.fromTo(
        flap.current,
        { scaleY: -0.6, transformOrigin: "50% 0%" },
        {
          scaleY: 1,
          ease: "none",
          scrollTrigger: { trigger: envelope.current, start: "top bottom", end: "bottom bottom", scrub: true },
        },
      );
    });
    // Data and the wall arrive late and move the footer down.
    const observer = new ResizeObserver(() => ScrollTrigger.refresh());
    observer.observe(document.body);
    return () => {
      observer.disconnect();
      media.revert();
    };
  }, []);
  return { envelope, flap };
}
