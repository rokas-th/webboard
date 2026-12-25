import { toast } from "../../design/ui/Toast";
import { errorSaid } from "../../services/errorSaid";

export function toastError(e: unknown, details?: string): void {
  const { text, detail } = errorSaid(e);
  const more = details ?? detail;
  if (more === null) toast(text, "bad");
  else toast(text, "bad", more);
}
