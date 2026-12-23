import { Select } from "@base-ui/react/select";
import type { RunEntry } from "./runs.ts";
import "./RunSelect.css";

type Props = { runs: RunEntry[]; value: string | null; select: (id: string) => void };

export function RunSelect({ runs, value, select }: Props) {
  const items = runs.map(({ id, label }) => ({ value: id, label }));
  return (
    <Select.Root
      items={items}
      value={value}
      onValueChange={(id) => {
        if (id !== null) select(id);
      }}
    >
      <Select.Trigger className="RunSelect-trigger" aria-label="Run">
        <Select.Value placeholder="Choose a run" />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="RunSelect-positioner" sideOffset={4}>
          <Select.Popup className="RunSelect-popup">
            <Select.List>
              {items.map((item) => (
                <Select.Item key={item.value} value={item.value} className="RunSelect-item">
                  <Select.ItemText>{item.label}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
