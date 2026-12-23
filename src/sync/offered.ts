import { readPlatform } from "../platform";

export const syncOffered = (): boolean => readPlatform(window).sync === "offered";

export const shareOffered = (): boolean => readPlatform(window).updates === "self";
