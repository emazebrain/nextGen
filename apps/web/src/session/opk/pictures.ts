/** The pictures an OPK step shows for "pictures:<category>": the same library the games use, by brain side. */
import { PICTURES, pictureFileUrl, pictureSvg, type Category, type Picture } from "@emb/game-sdk/objects";

const SIZE = 256;
const svgUrl = (svg: string | null): string | null =>
  // An explicit size: some browsers will not draw an SVG image that has none.
  svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace("<svg ", `<svg width="${SIZE}" height="${SIZE}" `))}` : null;

/** The address of a picture, whether it is a file or drawn as SVG. */
export const pictureUrl = (p: Picture): string | null => pictureFileUrl(p) ?? svgUrl(pictureSvg(p));

/** Up to `max` pictures of a category, in the language's script where a picture has one (letters). */
export function picturesOf(category: string, lang: string, max = 12): Picture[] {
  const script = lang === "he" ? "hebrew" : "latin";
  return PICTURES.filter((p) => p.category === (category as Category) && (!p.script || p.script === script)).slice(0, max);
}

/** Loaded and ready to draw; a picture that fails to load is left out. */
export async function loadPictures(category: string, lang: string): Promise<HTMLImageElement[]> {
  const loaded = await Promise.all(
    picturesOf(category, lang).map(
      (p) =>
        new Promise<HTMLImageElement | null>((resolve) => {
          const url = pictureUrl(p);
          if (!url) return resolve(null);
          const img = new Image();
          img.decoding = "async";
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = url;
        }),
    ),
  );
  return loaded.filter((i): i is HTMLImageElement => i !== null);
}
