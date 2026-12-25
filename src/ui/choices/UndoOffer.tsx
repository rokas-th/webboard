import { T } from "../../text";

export function UndoOffer(p: { onKeep(): void; disabled: boolean }) {
  return (
    <div className="undo-offer">
      <button type="button" className="button-primary" disabled={p.disabled} onClick={p.onKeep}>
        {T.choices.keepOther}
      </button>
    </div>
  );
}
