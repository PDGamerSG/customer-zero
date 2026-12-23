import { useState } from "react";
import { headOf } from "./words.ts";
import "./LongText.css";

/** A long text is cut at a word, and opens in place. */
export function LongText({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const head = headOf(text);
  if (head === null || all) return <p className="LongText">{text}</p>;
  return (
    <p className="LongText">
      {head}…{" "}
      <button type="button" className="LongText-more" onClick={() => setAll(true)}>
        Show all
      </button>
    </p>
  );
}
