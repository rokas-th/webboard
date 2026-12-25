import type { Ref } from "react";
import { CLEAR, NONE_FITS } from "./text";

export function NoneFits(p: { text?: string; textRef?: Ref<HTMLParagraphElement>; onClear?: () => void }) {
  return (
    <div className="none-fits">
      <p ref={p.textRef} tabIndex={-1}>
        {p.text ?? NONE_FITS}
      </p>
      {p.onClear !== undefined && (
        <button type="button" className="button-small" onClick={p.onClear}>
          {CLEAR}
        </button>
      )}
    </div>
  );
}
