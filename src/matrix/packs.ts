export type Usage = "emoticon" | "sticker";
export type Image = { url: string; body?: string; info?: Record<string, unknown>; usage?: Usage[] };
export type Content = {
  pack?: { display_name?: string; avatar_url?: string; usage?: Usage[]; [key: string]: unknown };
  images?: Record<string, Image>;
  emoticons?: Record<string, Image>;
  [key: string]: unknown;
};
export const orderKey = "mattress.order";
export const slug = (text: string) =>
  text
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_") || "emoji";

export type StickerUpload = { name: string; url: string; info: Record<string, unknown> };

export function addStickers(content: Content, uploads: StickerUpload[]): Content {
  const images = { ...(content.images ?? content.emoticons) };
  const order = content.pack?.[orderKey];
  const added: string[] = [];
  for (const { name, url, info } of uploads) {
    const base = slug(name);
    let code = base;
    for (let i = 2; Object.hasOwn(images, code); i++) code = base + "_" + i;
    images[code] = { url, info, usage: ["sticker"] };
    added.push(code);
  }
  return {
    ...content,
    pack: { ...content.pack, [orderKey]: [...added, ...(Array.isArray(order) ? order : [])] },
    images,
  };
}
