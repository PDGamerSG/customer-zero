import { Select } from "@base-ui/react/select";
import "./PickSelect.css";

type Props = {
  label: string;
  names: string[];
  value: number;
  onChange: (value: number) => void;
};

/** A labelled select over a list, by position. */
export function PickSelect({ label, names, value, onChange }: Props) {
  const items = names.map((name, at) => ({ value: at, label: name }));
  return (
    <Select.Root items={items} value={value} onValueChange={(next) => next !== null && onChange(next)}>
      <div className="pickselect">
        <Select.Label className="pickselect-label">{label}</Select.Label>
        <Select.Trigger className="pickselect-trigger">
          <Select.Value />
        </Select.Trigger>
      </div>
      <Select.Portal>
        <Select.Positioner className="pickselect-positioner" sideOffset={4}>
          <Select.Popup className="pickselect-popup" data-lenis-prevent="">
            <Select.List>
              {items.map((item) => (
                <Select.Item key={item.value} value={item.value} className="pickselect-item">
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
