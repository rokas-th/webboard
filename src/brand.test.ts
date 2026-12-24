import { describe, expect, it } from "vitest";
import macIcon from "../assets/brand/logo-icon.svg?raw";
import androidIcon from "../assets/brand/logo-icon-android.svg?raw";
import brandMark from "../assets/brand/logo-mark.svg?raw";
import publicMark from "../public/logo-mark.svg?raw";
import indexHtml from "../index.html?raw";
import tauriConf from "../src-tauri/tauri.conf.json";
import appIcon from "../src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/Contents.json";
import adaptiveIcon from "../src-tauri/gen/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml?raw";

const ICONS = Object.keys(import.meta.glob("/src-tauri/icons/**/*"));
const base = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
const CATALOG = Object.keys(import.meta.glob("/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/*.png"));
const IOS_PNGS: Record<string, string> = {
  ...import.meta.glob<string>("/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/*.png", { query: "?inline", import: "default", eager: true }),
  ...import.meta.glob<string>("/src-tauri/icons/ios/*.png", { query: "?inline", import: "default", eager: true }),
};

const ANDROID_RES = "/src-tauri/gen/android/app/src/main/res/";
const ANDROID_PNGS = import.meta.glob<string>("/src-tauri/gen/android/app/src/main/res/**/*.png", { query: "?inline", import: "default", eager: true });
const ANDROID_DENSITIES = [["mdpi", 1], ["hdpi", 1.5], ["xhdpi", 2], ["xxhdpi", 3], ["xxxhdpi", 4]] as const;

const shapesOf = (svg: string): string[] => svg.slice(svg.indexOf("</defs>")).match(/<(rect|line|path)[^>]*>/g) ?? [];

const bytesOf = (dataUrl: string): Uint8Array => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));

const sizeOf = (png: Uint8Array): [number, number] => {
  const view = new DataView(png.buffer, png.byteOffset);
  return [view.getUint32(16), view.getUint32(20)];
};

const chunkTypes = (png: Uint8Array, at = 8): string[] => {
  if (at >= png.length) return [];
  const length = new DataView(png.buffer, png.byteOffset + at, 4).getUint32(0);
  const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
  return [type, ...chunkTypes(png, at + 12 + length)];
};

describe("brand assets", () => {
  it("serves the brand mark unchanged from public/", () => {
    expect(publicMark).toBe(brandMark);
  });

  it("uses the mark as the favicon", () => {
    expect(indexHtml).toContain('<link rel="icon" type="image/svg+xml" href="/logo-mark.svg" />');
  });

  it("bundles only icons that exist", () => {
    expect(tauriConf.bundle.icon.length).toBeGreaterThan(0);
    expect(tauriConf.bundle.icon.filter((p) => !ICONS.includes(`/src-tauri/${p}`))).toEqual([]);
  });

  it("keeps the iOS catalog and src-tauri/icons/ios in step with Contents.json", () => {
    const listed = appIcon.images.map((i) => i.filename).sort();
    expect(listed).not.toEqual([]);
    expect(CATALOG.map(base).sort()).toEqual(listed);
    expect(ICONS.filter((p) => p.startsWith("/src-tauri/icons/ios/")).map(base).sort()).toEqual(listed);
  });

  it("ships every iOS icon as opaque RGB with no tRNS chunk", () => {
    const pngs = Object.entries(IOS_PNGS).map(([path, url]) => ({ path, png: bytesOf(url) }));
    expect(pngs.length).toBe(2 * appIcon.images.length);
    expect(pngs.filter(({ png }) => String.fromCharCode(...png.subarray(12, 16)) !== "IHDR").map(({ path }) => path)).toEqual([]);
    expect(pngs.filter(({ png }) => png[25] !== 2).map(({ path, png }) => `${path}: colour type ${png[25]}`)).toEqual([]);
    expect(pngs.filter(({ png }) => chunkTypes(png).includes("tRNS")).map(({ path }) => path)).toEqual([]);
    expect(pngs.filter(({ png }) => chunkTypes(png).slice(-1)[0] !== "IEND").map(({ path }) => path)).toEqual([]);
  });

  it("draws the artwork of the Mac icon on Android and leaves only its tile to the background", () => {
    const android = shapesOf(androidIcon);
    expect(android.length).toBeGreaterThan(30);
    expect(shapesOf(macIcon).filter((shape) => android.includes(shape))).toEqual(android);
    expect(shapesOf(macIcon).filter((shape) => !android.includes(shape) && !shape.includes('x="96" y="96" width="832"'))).toEqual([]);
  });

  it("ships the Android icon in every density with the layers it names", () => {
    const sizes = Object.fromEntries(Object.entries(ANDROID_PNGS).map(([path, url]) => [path.slice(ANDROID_RES.length), sizeOf(bytesOf(url))]));
    const layers = ["background", "foreground", "monochrome"];
    expect(sizes).toEqual(Object.fromEntries(ANDROID_DENSITIES.flatMap(([density, scale]) => [
      [`mipmap-${density}/ic_launcher.png`, [48 * scale, 48 * scale]],
      ...layers.map((layer) => [`mipmap-${density}/ic_launcher_${layer}.png`, [108 * scale, 108 * scale]]),
    ])));
    expect([...adaptiveIcon.matchAll(/<(\w+) android:drawable="@mipmap\/ic_launcher_(\w+)" \/>/g)].map(([, tag, layer]) => [tag, layer])).toEqual(layers.map((layer) => [layer, layer]));
  });
});
