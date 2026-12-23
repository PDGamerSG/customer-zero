import { useEffect, useState } from "react";
import type { RenderCheck } from "../lib/render-check.ts";
import { loadRenderCheck } from "./emails.ts";

export type Loaded = { data: RenderCheck | null; failed: boolean };

export function useRenderCheck(): Loaded {
  const [state, setState] = useState<Loaded>({ data: null, failed: false });
  useEffect(() => {
    let current = true;
    loadRenderCheck((url) => fetch(url)).then(
      (data) => current && setState({ data, failed: false }),
      (error: unknown) => {
        console.error(error);
        if (current) setState({ data: null, failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, []);
  return state;
}
