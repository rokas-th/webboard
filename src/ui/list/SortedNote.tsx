import { CloseGlyph } from "../../design/ui/CloseGlyph";
import { ARRANGE_BY_HAND, CLOSE } from "./text";

export function SortedNote(p: { text: string; onArrange(): void; onClose(): void }) {
  return (
    <div className="sorted-note" role="status">
      <span className="sorted-note-text">{p.text}</span>
      <button type="button" className="button-small sorted-note-arrange" onClick={() => p.onArrange()}>
        {ARRANGE_BY_HAND}
      </button>
      <button type="button" className="sorted-note-x" aria-label={CLOSE} title={CLOSE} onClick={() => p.onClose()}>
        <CloseGlyph />
      </button>
    </div>
  );
}
