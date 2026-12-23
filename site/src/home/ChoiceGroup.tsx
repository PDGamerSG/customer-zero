import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { useId } from "react";
import "./ChoiceGroup.css";

type Props = {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
};

/** A labelled toggle group where one choice is always pressed. */
export function ChoiceGroup({ label, options, value, onChange }: Props) {
  const labelId = useId();
  return (
    <div className="choicegroup">
      <span id={labelId} className="choicegroup-label">
        {label}
      </span>
      <ToggleGroup
        className="choicegroup-options"
        aria-labelledby={labelId}
        value={[value]}
        onValueChange={([next]) => next !== undefined && onChange(next)}
      >
        {options.map((option) => (
          <Toggle key={option.value} value={option.value} className="choicegroup-option">
            {option.label}
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  );
}
