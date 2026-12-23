import { LINKS } from "./links.ts";
import "./Plug.css";

export function Plug() {
  return (
    <section className="plug">
      <div className="home-section plug-inner">
        <h2>Kill it halfway through. It picks up where it stopped.</h2>
        <p>
          Omega saves every finished step. After a restart the crew skips what is done and repeats only the step that
          was cut.
        </p>
        <a className="home-link" href={LINKS.night}>
          Watch the night
        </a>
      </div>
    </section>
  );
}
