import { BUNDLED_FONTS, type FontDef } from './fonts';

export { BUNDLED_FONTS };
export const BUNDLED_FONT_COUNT = BUNDLED_FONTS.length;

const GENERIC: Record<FontDef['category'], string> = {
  Sans: 'sans-serif',
  Serif: 'serif',
  Script: 'cursive',
  Display: 'sans-serif',
  Mono: 'monospace',
};

const loaded = new Map<string, Promise<void>>();
const valueToFamily = new Map<string, string>();

export function fontValue(def: FontDef): string {
  const value = `'${def.family}', ${GENERIC[def.category]}`;
  valueToFamily.set(value, def.family);
  return value;
}

export function familyFromFontValue(value: string): string | null {
  return valueToFamily.get(value) ?? null;
}

/** Load the bundled WOFF2 files for a font family into the browser. */
export function ensureFontFamily(family: string): Promise<void> {
  const def = BUNDLED_FONTS.find((f) => f.family === family);
  if (!def || typeof FontFace === 'undefined' || !document.fonts) return Promise.resolve();
  const existing = loaded.get(family);
  if (existing) return existing;
  const base = new URL('./fonts/', document.baseURI).href;
  const task = Promise.all(
    def.faces.map(async (face) => {
      const source = `url("${base}${face.file}") format("woff2")`;
      const font = new FontFace(family, source, {
        weight: String(face.weight),
        style: 'normal',
      });
      await font.load();
      document.fonts.add(font);
    }),
  )
    .then(() => undefined)
    .catch((error) => {
      console.warn(`Could not load font ${family}`, error);
    });
  loaded.set(family, task);
  return task;
}
