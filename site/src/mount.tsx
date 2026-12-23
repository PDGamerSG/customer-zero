import "@fontsource-variable/anek-latin/wdth.css";
import "@fontsource-variable/anek-devanagari/wdth.css";
import "@fontsource-variable/anek-tamil/wdth.css";
import "./styles/tokens.css";
import "./styles/base.css";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

/** Both pages start the same way: fonts, styles, then the page in #root. */
export function mount(page: ReactNode): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("The page has no #root element");
  createRoot(root).render(<StrictMode>{page}</StrictMode>);
}
