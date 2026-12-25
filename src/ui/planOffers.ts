import { toastWithAction, type ToastAction } from "../design/ui/Toast";

const offers = new Set<() => void>();

export function toastWithPlanAction(text: string, action: ToastAction, gone: () => void): () => void {
  const withdraw = toastWithAction(text, action, () => {
    offers.delete(withdraw);
    gone();
  });
  offers.add(withdraw);
  return withdraw;
}

export function withdrawPlanActions(): void {
  [...offers].forEach((withdraw) => withdraw());
}
