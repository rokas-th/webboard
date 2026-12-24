import { useEffect, useState } from "react";
import { watchFullscreen } from "../../services/fullscreen";
import { toast } from "../../design/ui/Toast";
import { detailsOf, messageOf } from "../common/errorText";

export function useFullscreen(mac: boolean): boolean {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!mac) return;
    return watchFullscreen(setFull, {
      read: (e) => toast(`Could not read the window's full-screen state: ${messageOf(e)}`, "bad", detailsOf(e)),
      follow: (e) => toast(`WebBoard cannot follow full screen until it restarts: ${messageOf(e)}`, "bad", detailsOf(e)),
      stop: (e) => toast(`Could not stop following the window's full-screen state: ${messageOf(e)}`, "bad", detailsOf(e)),
    });
  }, [mac]);
  return mac && full;
}
