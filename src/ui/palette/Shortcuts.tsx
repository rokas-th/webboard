import { createContext, Fragment, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isTouchOs, readPlatform, shortcutsUseCommand } from "../../platform";
import { listened } from "../../services/tabBar";
import { T } from "../../text";
import { Dialog } from "../common/Dialog";
import { toastError } from "../common/toastError";
import { useListMode } from "../shell/planListMode";
import { shortcutSections } from "./shortcutList";

export const SHORTCUTS_ASKED = "shortcuts-asked";

function useMenuShortcuts(show: () => void): void {
  useEffect(() => {
    if (readPlatform(window).os !== "macos") return;
    const listening = listened(SHORTCUTS_ASKED, show);
    listening.catch(toastError);
    return () => {
      listening.then((off) => off(), () => undefined);
    };
  }, [show]);
}

const ShowShortcuts = createContext<() => void>(() => {
  throw new Error("Shortcuts: there is no ShortcutsHost to show the list");
});

export const useShowShortcuts = (): (() => void) => useContext(ShowShortcuts);

export function ShortcutsHost(p: { children?: ReactNode }) {
  const [shown, setShown] = useState(false);
  const show = useCallback(() => setShown(true), []);
  useMenuShortcuts(show);
  return (
    <ShowShortcuts.Provider value={show}>
      {p.children}
      {shown && createPortal(<Shortcuts onClose={() => setShown(false)} />, document.body)}
    </ShowShortcuts.Provider>
  );
}

function Shortcuts(p: { onClose(): void }) {
  const listMode = useListMode();
  const { os } = readPlatform(window);
  const sections = shortcutSections({ command: shortcutsUseCommand(os), listMode, prints: !isTouchOs(os) });
  return (
    <Dialog label={T.palette.shortcuts.title} wide onClose={p.onClose}>
      <div className="shortcuts">
        {sections.map((s) => (
          <section key={s.title} aria-label={s.title}>
            <h4>{s.title}</h4>
            <dl>
              {s.rows.map((r) => (
                <div key={r.label}>
                  <dt>{r.label}</dt>
                  <dd>
                    {r.keys.map((k, i) => (
                      <Fragment key={k}>
                        {r.range && i > 0 && <span>{T.palette.shortcuts.to}</span>}
                        <kbd className="kbd">{k}</kbd>
                      </Fragment>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
