import { session } from "./session";

const cache = new Map<string, Promise<string | undefined>>();

const parse = (mxc: string) => /^mxc:\/\/([^/]+)\/([^/?#]+)$/.exec(mxc);

export function mediaUrl(
  mxc: string,
  size?: number,
  method: "crop" | "scale" = "crop",
  animated?: boolean,
): Promise<string | undefined> {
  const key = `${mxc}@${size ?? "full"}${method}${animated ?? ""}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const current = session();
  const parts = parse(mxc);
  if (!current || !parts) return Promise.resolve(undefined);
  const [, server, id] = parts;
  const base = `${current.homeserver}/_matrix/client/v1/media`;
  const flag = animated === undefined ? "" : `&animated=${animated}`;
  const url = size
    ? `${base}/thumbnail/${server}/${id}?width=${size}&height=${size}&method=${method}${flag}`
    : `${base}/download/${server}/${id}`;
  const result = fetch(url, { headers: { Authorization: `Bearer ${current.accessToken}` } })
    .then((response) => (response.ok ? response.blob() : undefined))
    .then((blob) => (blob ? URL.createObjectURL(blob) : undefined))
    .catch(() => undefined);
  cache.set(key, result);
  return result;
}

export const emojiUrl = (mxc: string, animated: boolean) =>
  animated ? mediaUrl(mxc) : mediaUrl(mxc, 64, "scale", false);
