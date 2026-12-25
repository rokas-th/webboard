import { useEffect, useState } from "react";
import { watchFullscreen } from "../../services/fullscreen";
import { toast } from "../../design/ui/Toast";
import { detailsOf } from "../common/errorText";
import { errorSaid } from "../../services/errorSaid";
import { T } from "../../text";

export function useFullscreen(mac: boolean): boolean {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!mac) return;
    return watchFullscreen(setFull, {
      read: (e) => toast(T.shell.fullscreen.unread(errorSaid(e).text), "bad", detailsOf(e)),
      follow: (e) => toast(T.shell.fullscreen.lost(errorSaid(e).text), "bad", detailsOf(e)),
      stop: (e) => toast(T.shell.fullscreen.stop(errorSaid(e).text), "bad", detailsOf(e)),
    });
  }, [mac]);
  return mac && full;
}
