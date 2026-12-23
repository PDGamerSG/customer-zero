import { LINKS } from "./links.ts";
import { useFlap } from "./useFlap.ts";
import "./Footer.css";

const NAV = [
  { href: LINKS.repo, label: "GitHub" },
  { href: LINKS.sonar, label: "SonarQube" },
  { href: LINKS.night, label: "The night" },
];

export function Footer() {
  const { envelope, flap } = useFlap();
  return (
    <footer className="footer">
      <div ref={envelope} className="footer-envelope">
        <div className="footer-mouth tint" aria-hidden="true" />
        <svg
          ref={flap}
          className="footer-flap"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0 0 L100 0 L50 100 Z" vectorEffect="non-scaling-stroke" />
        </svg>
        <p className="footer-closing">Nothing was ever sent.</p>
      </div>
      <div className="footer-links">
        {NAV.map(({ href, label }) => (
          <a key={label} className="home-link" href={href}>
            {label}
          </a>
        ))}
        <p>Code written by Tirion. Planned and reviewed with Claude Code. MIT licence.</p>
      </div>
    </footer>
  );
}
