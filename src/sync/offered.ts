import { readPlatform } from "../platform";

export const syncOffered = (): boolean => readPlatform(window).sync === "offered";

export const shareOffered = (): boolean => {
  const { os, updates } = readPlatform(window);
  return os === "linux" || (os === "macos" && updates !== "store");
};
