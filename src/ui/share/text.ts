export const SHARE_TEXT = {
  viewer: "You can view this plan. Ask the owner if you need to edit.",
  removed: "The owner ended your access. You keep this copy to read and export, and it no longer updates.",
  deviceRemoved: "This device was removed from the shared plan. You keep this copy to read and export, and it no longer updates.",
  ended: "The owner stopped sharing this plan. You keep this copy to read and export, and it no longer updates.",
  lapsed: "The owner's subscription has ended, so this plan is not syncing. Your changes stay on this computer and are sent when it resumes.",
  checking: (error: string | null): string =>
    error === null
      ? "WebBoard is checking your role in this shared plan. It is read-only until the server answers."
      : `WebBoard is checking your role in this shared plan and tries again. It is read-only until the server answers. The last try failed: ${error}`,
  unknown: "WebBoard cannot tell whether you may edit this shared plan, so it is read-only.",
  notYours: "This plan is shared with you, so it cannot be moved to the Trash or to your sync space.",
  tooLarge: "This shared plan is too large to sync. It keeps working on this device; export it to keep a copy.",
  rejected: "The server refused a change to this shared plan from this device. Update WebBoard, then try again.",
  store: "The server could not store a change to this shared plan. Try again; if it repeats, export it.",
  strayInSpace: "A shared copy was added to your sync space by an older WebBoard. It is ignored here.",
  remove: "Remove from this computer",
  removeText: "The copy of this shared plan on this computer is deleted. Changes that are only on this computer are lost. This cannot be undone.",
  removeConfirm: "Remove",
} as const;
