import "./ItemName.css";

/** The email on one line and the customer on the next. */
export function ItemName({ name, customer }: { name: string; customer: string | null }) {
  return (
    <span className="ItemName">
      <span>{name}</span>
      {customer && <span className="ItemName-customer">{customer}</span>}
    </span>
  );
}
