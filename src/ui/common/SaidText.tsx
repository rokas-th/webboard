import type { Said } from "../../services/appError";

export function SaidText({ of }: { of: Said }) {
  return (
    <>
      {of.text}
      {of.detail !== null && <span className="said-detail">{of.detail}</span>}
    </>
  );
}
