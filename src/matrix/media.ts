import { createEffect, createRoot } from "solid-js";
import { decryptAttachment, type EncryptedFile } from "./attachments";
import type { Session } from "./api";
import { session } from "./session";

export type MediaSource = string | EncryptedFile;

const cache = new Map<string, Promise<string | undefined>>();

const budget = 256 * 1024 * 1024;
const sizes = new Map<string, number>();
let total = 0;

function touch(key: string) {
  const size = sizes.get(key);
  if (size === undefined) return;
  sizes.delete(key);
  sizes.set(key, size);
}

function remember(key: string, url: string, size: number) {
  sizes.set(key, size);
  total += size;
  for (const [old, bytes] of sizes) {
    if (total <= budget || old === key) break;
    sizes.delete(old);
    total -= bytes;
    void cache.get(old)?.then((stale) => stale && URL.revokeObjectURL(stale));
    cache.delete(old);
  }
  return url;
}

const parse = (mxc: string) => /^mxc:\/\/([^/]+)\/([^/?#]+)$/.exec(mxc);

const isFile = (value: unknown): value is EncryptedFile =>
  typeof value === "object" && value !== null && typeof (value as EncryptedFile).url === "string";

export const sourceOf = (content: Record<string, any>): MediaSource | undefined =>
  isFile(content.file)
    ? { ...content.file, mimetype: content.info?.mimetype }
    : typeof content.url === "string"
      ? content.url
      : undefined;

export const thumbnailSourceOf = (info: Record<string, any> = {}): MediaSource | undefined =>
  isFile(info.thumbnail_file)
    ? { ...info.thumbnail_file, mimetype: info.thumbnail_info?.mimetype }
    : typeof info.thumbnail_url === "string"
      ? info.thumbnail_url
      : undefined;

const renewed = (stale: string) =>
  new Promise<Session | undefined>((resolve) =>
    createRoot((dispose) =>
      createEffect(() => {
        const current = session();
        if (current?.accessToken === stale) return;
        dispose();
        resolve(current);
      }),
    ),
  );

const bearer = (current: Session) => ({ headers: { Authorization: `Bearer ${current.accessToken}` } });

async function authedFetch(url: string, current: Session) {
  const response = await fetch(url, bearer(current));
  if (response.status !== 401) return response;
  const next = await renewed(current.accessToken);
  return next ? fetch(url, bearer(next)) : response;
}

function cached(key: string, load: () => Promise<Blob | undefined>) {
  const known = cache.get(key);
  if (known) {
    touch(key);
    return known;
  }
  const result = load()
    .then((blob) => (blob ? remember(key, URL.createObjectURL(blob), blob.size) : undefined))
    .catch(() => undefined);
  cache.set(key, result);
  void result.then((url) => url ?? cache.delete(key));
  return result;
}

export function mediaUrl(
  source: MediaSource,
  size?: number,
  method: "crop" | "scale" = "crop",
  animated?: boolean,
): Promise<string | undefined> {
  const encrypted = isFile(source);
  const mxc = encrypted ? source.url : source;
  const key = encrypted ? `${mxc}@decrypted` : `${mxc}@${size ?? "full"}${method}${animated ?? ""}`;
  return cached(key, async () => {
    const current = session();
    const parts = parse(mxc);
    if (!current || !parts) return undefined;
    const [, server, id] = parts;
    const base = `${current.homeserver}/_matrix/client/v1/media`;
    const flag = animated === undefined ? "" : `&animated=${animated}`;
    const url =
      size && !encrypted
        ? `${base}/thumbnail/${server}/${id}?width=${size}&height=${size}&method=${method}${flag}`
        : `${base}/download/${server}/${id}`;
    const response = await authedFetch(url, current);
    const blob = response.ok ? await response.blob() : undefined;
    return blob && encrypted
      ? new Blob([await decryptAttachment(await blob.arrayBuffer(), source)], { type: source.mimetype ?? "" })
      : blob;
  });
}

export const stillUrl = (source: MediaSource) =>
  cached(`${isFile(source) ? source.url : source}@still`, async () => {
    const url = await mediaUrl(source);
    if (!url) return undefined;
    const bitmap = await createImageBitmap(await fetch(url).then((response) => response.blob()));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    return canvas.convertToBlob();
  });

export const emojiUrl = (mxc: string, animated: boolean) =>
  animated ? mediaUrl(mxc) : mediaUrl(mxc, 64, "scale", false);
