import { CHANGED } from "./text";

export function ViewName(p: { name: string; changed: boolean }) {
  return (
    <>
      <span className="view-name">{p.name}</span>
      {p.changed && <span className="view-changed">{CHANGED}</span>}
    </>
  );
}
