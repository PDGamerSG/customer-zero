import { lazy, Suspense } from "react";
import type { RenderCheck } from "../lib/render-check.ts";
import { Checks } from "./Checks.tsx";
import { Crew } from "./Crew.tsx";
import { Footer } from "./Footer.tsx";
import { Gets } from "./Gets.tsx";
import { Header } from "./Header.tsx";
import { Hero } from "./Hero.tsx";
import { Limits } from "./Limits.tsx";
import { Plug } from "./Plug.tsx";
import { useRenderCheck } from "./useRenderCheck.ts";
import { useSmoothScroll } from "./useSmoothScroll.ts";
import "./Home.css";

const Wall = lazy(async () => ({ default: (await import("./Wall.tsx")).Wall }));

function WallSlot({ data }: { data: RenderCheck | null }) {
  return (
    <div id="wall" className="home-wall">
      {data && (
        <Suspense fallback={null}>
          <Wall data={data} />
        </Suspense>
      )}
    </div>
  );
}

export function Home() {
  const { data, failed } = useRenderCheck();
  useSmoothScroll();
  return (
    <>
      <Header />
      <main id="main" tabIndex={-1}>
        <Hero data={data} failed={failed} />
        {data && <Gets data={data} />}
        <WallSlot data={data} />
        <Crew />
        <Plug />
        <Limits />
        <Checks />
      </main>
      <Footer />
    </>
  );
}
