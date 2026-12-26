import { readPlatform } from "../platform";

export const syncOffered = (): boolean => readPlatform(window).sync === "offered";

export const shareOffered = (): boolean => {
  const { os, updates, sync } = readPlatform(window);
  return os === "linux" || (os === "macos" && (updates !== "store" || sync === "offered"));
};
