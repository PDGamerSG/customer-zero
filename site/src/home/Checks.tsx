import { LINKS } from "./links.ts";
import "./Checks.css";

const CHECKS = [
  { question: "Who wrote the code?", answer: "Pull requests with their Tirion sessions", href: LINKS.sessions },
  { question: "Does it pass SonarQube?", answer: "The project on SonarQube Cloud", href: LINKS.sonar },
  { question: "What did it fix?", answer: "Pull requests on our fork", href: LINKS.fork },
  { question: "What happened overnight?", answer: "The night, event by event", href: LINKS.night },
  { question: "How is an email judged?", answer: "The check, in code", href: LINKS.check },
];

export function Checks() {
  return (
    <section className="home-section checks">
      <h2>Check it yourself</h2>
      <table className="checks-table">
        <tbody>
          {CHECKS.map(({ question, answer, href }) => (
            <tr key={question}>
              <th scope="row">{question}</th>
              <td>
                <a className="home-link" href={href}>
                  {answer}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
