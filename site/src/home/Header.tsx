import { LINKS } from "./links.ts";
import "./Header.css";

const NAV = [
  { href: "#wall", label: "The wall" },
  { href: "#crew", label: "The crew" },
  { href: LINKS.night, label: "The night" },
  { href: LINKS.repo, label: "GitHub" },
];

export function Header() {
  return (
    <header className="header">
      <a className="skip-link" href="#main">
        Skip to the content
      </a>
      <div className="header-inner">
        <p className="header-name">Customer Zero</p>
        <nav aria-label="Page">
          <ul className="header-links">
            {NAV.map(({ href, label }) => (
              <li key={label}>
                <a className="home-link" href={href}>
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
