import { AppError } from "../../services/ipc";
import { openLink } from "../../services/links";
import { toast } from "../../design/ui/Toast";

export function OutLink(p: { url: string; text: string }) {
  const open = (): void =>
    void openLink(p.url).catch((e: unknown) => {
      if (!(e instanceof AppError)) throw e;
      toast(e.message, "bad");
    });
  return (
    <button type="button" role="link" className="link-button out-link" data-url={p.url} onClick={open}>
      {p.text}
    </button>
  );
}
