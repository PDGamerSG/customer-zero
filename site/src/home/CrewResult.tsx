import { formatCount } from "./labels.ts";
import type { CrewFix, CrewNight } from "./night-fixes.ts";
import "./CrewResult.css";

export function CrewAfter({ fix }: { fix: CrewFix }) {
  return (
    <div className="crewresult">
      <p>The crew found:</p>
      <p className="crewresult-before">{fix.before}</p>
      <p>After the crew&apos;s fix:</p>
      <p className="crewresult-after">{fix.after}</p>
      <a className="home-link" href={fix.prUrl}>
        Merged
      </a>
    </div>
  );
}

const counted = (count: number, one: string, many: string): string =>
  `${formatCount(count)} ${count === 1 ? one : many}`;

export function CrewSummary({ night }: { night: CrewNight }) {
  return (
    <p className="crewresult-summary">
      On its night the crew merged {counted(night.merged, "fix", "fixes")} and left{" "}
      {counted(night.left, "thing", "things")} for a person.{" "}
      <a className="home-link" href={night.href}>
        See the night
      </a>
    </p>
  );
}
