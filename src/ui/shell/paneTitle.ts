export function paneTitle(side: "list" | "inspector", open: boolean, command: boolean, attention: boolean): string {
  const verb = open ? "Hide" : "Show";
  if (side === "inspector") {
    if (attention) throw new Error("paneTitle: only the plan list can need attention, not the inspector");
    return `${verb} the inspector (${command ? "⌥⌘I" : "Ctrl Alt I"})`;
  }
  return `${verb} the plan list (${command ? "⌘B" : "Ctrl B"})${attention ? " · needs attention" : ""}`;
}
