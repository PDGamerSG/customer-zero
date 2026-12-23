// When the page may scroll smoothly.
export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

type Matches = (query: string) => { matches: boolean };

/** Not for people who ask for less motion, and not on touch devices. */
export function shouldSmoothScroll(matches: Matches): boolean {
  return !matches(REDUCED_MOTION).matches && !matches("(pointer: coarse)").matches;
}
