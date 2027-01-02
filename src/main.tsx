import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/chakra-petch/500.css";
import "@fontsource/chakra-petch/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./design/tokens.css";
import "./design/base.css";
import "./design/ios.css";
import "./design/controls.css";
import "./design/shell.css";
import "./design/theme.css";
import "./design/settings.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/timeline.css";
import "./styles/board.css";
import "./styles/people.css";
import "./styles/list.css";
import "./styles/filter.css";
import "./styles/pick.css";
import "./styles/panel.css";
import "./styles/detail.css";
import "./styles/calendar.css";
import "./styles/choices.css";
import "./styles/palette.css";
import "./styles/sync.css";
import "./styles/share.css";
import "./styles/sheet.css";
import "./styles/settings.css";
import "./styles/table.css";
import "./styles/phone.css";
import "./styles/print.css";
import "./styles/print-dialog.css";
import App from "./App";
import { RootBoundary } from "./ui/shell/RootBoundary";
import { applyLook, applyTokens } from "./design/theme/apply";
import { tokensOf } from "./design/theme/presets";
import { loadStore, shownTheme } from "./design/theme/store";
import { ThemeProvider } from "./design/theme/ThemeContext";
import { BOOT, T } from "./text";
import { bootDevice } from "./ui/device";
import { startLanguage, tellLanguage } from "./ui/language";
import { reloadPage } from "./ui/reload";
import { DeviceProvider } from "./ui/DeviceProvider";
import { attachedGlass, readPlatform, stampGlass, stampPlatform, type Glass } from "./platform";
import { call } from "./services/ipc";

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element");

startLanguage(BOOT, () => window.localStorage, document.documentElement, root);

const readStamped = (): ReturnType<typeof readPlatform> => {
  try {
    const platform = readPlatform(window);
    stampPlatform(document.documentElement, platform);
    return platform;
  } catch (e) {
    root.textContent = T.common.start.platform(e instanceof Error ? e.message : String(e));
    throw e;
  }
};

const platform = readStamped();

void tellLanguage(BOOT.lang);

const loadTheme = (glass: Glass): ReturnType<typeof loadStore> => {
  try {
    const loaded = loadStore(window.localStorage);
    applyTokens(document.documentElement, tokensOf(shownTheme(loaded.store, window.matchMedia("(prefers-color-scheme: dark)").matches)), glass);
    return loaded;
  } catch (e) {
    root.textContent = T.common.start.theme(e instanceof Error ? e.message : String(e));
    throw e;
  }
};

const confirmGlass = async (): Promise<Glass> => {
  try {
    const glass = await attachedGlass(platform, () => call<unknown>("glass_attached"));
    stampGlass(document.documentElement, glass);
    return glass;
  } catch (e) {
    root.textContent = T.common.start.glass(e instanceof Error ? e.message : String(e));
    throw e;
  }
};

const start = (glass: Glass): void => {
  const boot = loadTheme(glass);
  if (import.meta.env.VITE_WEBBOARD_PROBE === "1") {
    import("./probe/ProbeApp")
      .then(({ default: ProbeApp }) => ReactDOM.createRoot(root).render(<ProbeApp />))
      .catch((e: unknown) => {
        root.textContent = `The probe did not load: ${e instanceof Error ? e.message : String(e)}`;
        throw e;
      });
  } else {
    const device = bootDevice(window.localStorage, platform, (look) => applyLook(document.documentElement, look), root);
    ReactDOM.createRoot(root).render(
      <React.StrictMode>
        <RootBoundary reload={reloadPage}>
          <ThemeProvider storage={window.localStorage} initial={boot}>
            <DeviceProvider storage={window.localStorage} locale={new Intl.DateTimeFormat().resolvedOptions().locale} initial={device}>
              <App />
            </DeviceProvider>
          </ThemeProvider>
        </RootBoundary>
      </React.StrictMode>,
    );
  }
};

void confirmGlass().then(start);
