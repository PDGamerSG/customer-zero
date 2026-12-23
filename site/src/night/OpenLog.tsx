import { useRef } from "react";
import "./OpenLog.css";

export function OpenLog({ open }: { open: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="OpenLog">
      <button type="button" className="OpenLog-button" onClick={() => input.current?.click()}>
        Open a run log
      </button>
      <span>The file stays on your computer.</span>
      <input
        ref={input}
        type="file"
        accept=".jsonl"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) open(file);
          // The same file can be chosen again.
          event.target.value = "";
        }}
      />
    </div>
  );
}
