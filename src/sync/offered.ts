import { readPlatform } from "../platform";

export const syncOffered = (): boolean => readPlatform(window).sync === "offered";

export const shareOffered = (): boolean => {
  const { os, updates } = readPlatform(window);
  return updates === "self" && (os === "macos" || os === "linux");
};
