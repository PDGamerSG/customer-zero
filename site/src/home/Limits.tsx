import "./Limits.css";

const LIMITS = [
  "It has been run on one app so far, documenso. Each email needs a short adapter.",
  "It reads the email a template produces. It does not check how a mail app draws it.",
  "Fixes are merged into our own fork. Nothing has been sent to the documenso team.",
];

export function Limits() {
  return (
    <section className="home-section limits">
      <h2>What it does not do</h2>
      <ul className="limits-list">
        {LIMITS.map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
      </ul>
    </section>
  );
}
