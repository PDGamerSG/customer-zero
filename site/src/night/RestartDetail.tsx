import type { CutStep, RestartView } from "./restarts.ts";

function kept(count: number): string {
  return count === 1 ? "1 finished step was kept." : `${count} finished steps were kept.`;
}

function cutText({ name, step, line, ranAgain }: CutStep): string {
  const after = ranAgain ? "ran again" : "has not run again";
  return `${name}: the ${step} step started on line ${line} was cut and ${after}.`;
}

export function RestartDetail({ restart }: { restart: RestartView }) {
  return (
    <>
      <p>{kept(restart.kept)}</p>
      {restart.cut.length === 0 && <p>No step was cut.</p>}
      {restart.cut.map((step) => (
        <p key={step.line}>{cutText(step)}</p>
      ))}
      <p>The run resumed on line {restart.line} of the log.</p>
    </>
  );
}
