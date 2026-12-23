import { ItemName } from "./ItemName.tsx";
import type { KeptStep, RestartView } from "./restarts.ts";

function kept(count: number): string {
  return count === 1 ? "1 finished step was kept." : `${count} finished steps were kept.`;
}

function Step({ step, what }: { step: KeptStep; what: string }) {
  return (
    <div>
      <ItemName name={step.name} customer={step.customer} />
      <p>{what}</p>
    </div>
  );
}

export function RestartDetail({ restart }: { restart: RestartView }) {
  return (
    <>
      <p>{kept(restart.kept.length)}</p>
      {restart.kept.map((step) => (
        <Step key={step.line} step={step} what={`The ${step.step} step was kept.`} />
      ))}
      {restart.cut.length === 0 && <p>No step was cut.</p>}
      {restart.cut.map((step) => (
        <Step
          key={step.line}
          step={step}
          what={`The ${step.step} step started on line ${step.line} was cut and ${
            step.ranAgain ? "ran again" : "has not run again"
          }.`}
        />
      ))}
      <p>The run resumed on line {restart.line} of the log.</p>
    </>
  );
}
