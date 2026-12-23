import "./Envelope.css";

/** One letter seen through the window of its envelope. */
export function Envelope({ name, text }: { name: string; text: string }) {
  return (
    <figure className="Envelope tint">
      <figcaption>{name}</figcaption>
      <p>{text}</p>
    </figure>
  );
}
