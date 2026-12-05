import { createSignal } from "solid-js";
import { fetchJson } from "./matrix/client";
import type { RemoteFile } from "./matrix/types";

type Size = { url: string; width: number; height: number; size: number };
type Sizes = Partial<Record<"gif" | "webp" | "jpg" | "mp4" | "webm", Size>>;
type Raw = {
  id: number | string;
  slug: string;
  title?: string;
  type?: string;
  file?: Partial<Record<"hd" | "md" | "sm" | "xs", Sizes>>;
};
type Response = { result: boolean; data?: { data?: Raw[]; has_next?: boolean } };

export type Gif = {
  id: string;
  title: string;
  preview: { url: string; width: number; height: number };
  file: RemoteFile;
};

export type GifPage = { gifs: Gif[]; more: boolean };

export const rejected = "Klipy did not accept this key";

const keyName = "mattress.klipyKey";
const customerName = "mattress.klipy.customer";

const storedKey = () => localStorage.getItem(keyName) || String(import.meta.env.VITE_KLIPY_KEY ?? "");

const [key, setKeySignal] = createSignal(storedKey());

export { key as klipyKey };

export function refreshKlipyKey() {
  if (key() === storedKey()) return;
  pages.clear();
  setKeySignal(storedKey());
}

export function setKlipyKey(value: string) {
  const trimmed = value.trim();
  if (trimmed) localStorage.setItem(keyName, trimmed);
  else localStorage.removeItem(keyName);
  refreshKlipyKey();
}

const customer = () => {
  const stored = localStorage.getItem(customerName);
  if (stored) return stored;
  const created = crypto.randomUUID();
  localStorage.setItem(customerName, created);
  return created;
};

const toGif = (raw: Raw): Gif[] => {
  const preview = raw.file?.sm?.webp ?? raw.file?.sm?.gif ?? raw.file?.xs?.gif;
  const send = raw.file?.md?.gif ?? raw.file?.sm?.gif ?? raw.file?.hd?.gif;
  if (raw.type === "ad" || !preview || !send) return [];
  return [
    {
      id: String(raw.id),
      title: raw.title || raw.slug,
      preview: { url: preview.url, width: preview.width, height: preview.height },
      file: {
        url: send.url,
        name: `${raw.slug}.gif`,
        type: "image/gif",
        size: send.size,
        w: send.width,
        h: send.height,
      },
    },
  ];
};

const pages = new Map<string, Promise<GifPage>>();

export function searchGifs(query: string, page: number): Promise<GifPage> {
  const trimmed = query.trim();
  const cacheKey = `${trimmed}\u0000${page}`;
  const cached = pages.get(cacheKey);
  if (cached) return cached;
  const params = new URLSearchParams({
    page: String(page),
    per_page: "30",
    customer_id: customer(),
    content_filter: "medium",
    ...(trimmed ? { q: trimmed } : {}),
  });
  const path = trimmed ? "search" : "trending";
  const loaded = fetchJson<Response>(`https://api.klipy.com/api/v1/${encodeURIComponent(key())}/gifs/${path}?${params}`).then(
    (response) => {
      if (!response.result) throw new Error(rejected);
      return { gifs: (response.data?.data ?? []).flatMap(toGif), more: response.data?.has_next ?? false };
    },
    (failure: Error) => {
      throw new Error(/\b40[13]\b/.test(failure.message) ? rejected : "Could not reach Klipy");
    },
  );
  pages.set(cacheKey, loaded);
  if (pages.size > 60) pages.delete(pages.keys().next().value!);
  loaded.catch(() => pages.delete(cacheKey));
  return loaded;
}

export const gifSearch = () => true;
