import { readPlatform } from "../platform";

export const syncOffered = (): boolean => readPlatform(window).sync === "offered";
