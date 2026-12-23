import { useEffect, useState } from "react";
import { loadCrewNight, type CrewNight } from "./night-fixes.ts";

export function useCrewNight(): CrewNight | null {
  const [night, setNight] = useState<CrewNight | null>(null);
  useEffect(() => {
    let current = true;
    loadCrewNight((path) => fetch(path)).then(
      (loaded) => current && setNight(loaded),
      (error: unknown) => console.error(error),
    );
    return () => {
      current = false;
    };
  }, []);
  return night;
}
