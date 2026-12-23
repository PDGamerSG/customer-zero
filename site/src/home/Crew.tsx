import "./Crew.css";

const STOPS = [
  { role: "Postmaster", job: "Lists tonight's emails, customers and languages.", tool: "Plain code" },
  { role: "Sender", job: "Renders every email for every customer. Nothing is sent.", tool: "Plain code" },
  {
    role: "Inspector",
    job: "Checks that each value came out whole. It is a fixed rule, not an opinion.",
    tool: "Plain code",
  },
  { role: "Judge", job: "Decides if it is a real defect, and names the line.", tool: "Claude, on Omega" },
  { role: "Builder", job: "Writes a test that fails, then the fix.", tool: "Tirion" },
  {
    role: "Gatekeeper",
    job: "Runs the tests again, opens the pull request and waits for SonarQube. A refusal goes back to the Builder.",
    tool: "Plain code, GitHub, SonarQube Cloud",
  },
  { role: "Reporter", job: "Writes the morning report from the log.", tool: "Plain code" },
];

export function Crew() {
  return (
    <section id="crew" className="home-section crew">
      <h2>How one email gets fixed</h2>
      <ol className="crew-route">
        {STOPS.map(({ role, job, tool }) => (
          <li key={role} className={`crew-stop crew-stop-${role.toLowerCase()}`}>
            <h3>{role}</h3>
            <p>{job}</p>
            <p className="crew-tool">{tool}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
