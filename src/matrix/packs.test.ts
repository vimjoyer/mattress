import { addStickers, orderKey, type Content } from "./packs.ts";

const original: Content = {
  pack: { usage: ["emoticon"], display_name: "Pets", [orderKey]: ["cat"] },
  images: { cat: { url: "mxc://test/cat" } },
  custom: true,
};
const file = { name: "Cat.png", url: "mxc://test/sticker", info: { w: 128, h: 128 } };
const next = addStickers(original, [file, file]);
if (next.images?.cat !== original.images?.cat || !next.custom || next.pack?.display_name !== "Pets")
  throw new Error("Lost existing pack data");
if (String(next.pack?.[orderKey]) !== "cat_2,cat_3,cat" || next.images?.cat_3?.usage?.join() !== "sticker")
  throw new Error("Did not preserve existing shortcodes and sticker usage");
if (Object.keys(original.images!).length !== 1 || addStickers({}, [file]).images?.cat?.info?.w !== 128)
  throw new Error("Incorrect sticker metadata or mutation");
console.log("ok  personal stickers keep existing images, usage, names and pack order");
