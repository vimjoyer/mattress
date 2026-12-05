import { createSignal } from "solid-js";
import { state } from "./matrix/client";
import type { Emote } from "./matrix/types";

export type Emoji = {
  unicode: string;
  label: string;
  group: number;
  shortcodes: string[];
  skins?: string[];
  search: string;
};

export type Picked =
  | { kind: "unicode"; unicode: string; shortcode?: string; label: string }
  | { kind: "custom"; url: string; shortcode: string; label: string };

export type CustomEmoji = Emote & { pack: string };

type Raw = {
  unicode: string;
  label: string;
  group?: number;
  tags?: string[];
  hexcode: string;
  skins?: { hexcode: string; unicode: string }[];
};

export const groups = [
  "Smileys & emotion",
  "People & body",
  "Components",
  "Animals & nature",
  "Food & drink",
  "Travel & places",
  "Activities",
  "Objects",
  "Symbols",
  "Flags",
];

type Use = { count: number; last: number };

const frequentKey = "mattress.emoji.frequent";
const toneKey = "mattress.emoji.tone";
const frequentLimit = 64;
const week = 7 * 86_400_000;
const defaults = ["👍", "❤️", "😂", "😮", "😢", "🎉", "🔥", "👀", "🙏", "✅"];

function loadUses(): Record<string, Use> {
  try {
    const stored = JSON.parse(localStorage.getItem(frequentKey) ?? "null");
    if (stored) return stored;
    const recent: string[] = JSON.parse(localStorage.getItem("mattress.emoji.recent") ?? "[]");
    return Object.fromEntries(recent.map((key, index) => [key, { count: 1, last: Date.now() - index }]));
  } catch {
    return {};
  }
}

const [emojis, setEmojis] = createSignal<Emoji[]>();
const [uses, setUses] = createSignal(loadUses());
const [tone, setToneSignal] = createSignal(Number(localStorage.getItem(toneKey) ?? 0));

export { emojis, tone };

const weight = (use: Use, now: number) => use.count / (1 + (now - use.last) / week);

const byFrequency = (entries: [string, Use][]) => {
  const now = Date.now();
  return entries.sort(([, a], [, b]) => weight(b, now) - weight(a, now)).map(([key]) => key);
};

const toneSkins = (raw: Raw) => {
  if (!raw.skins) return undefined;
  return [1, 2, 3, 4, 5].map((level) => {
    const code = (0x1f3fa + level).toString(16).toUpperCase();
    const match = raw.skins!.find((skin) =>
      skin.hexcode.split("-").every((part) => !/^1F3F[B-F]$/.test(part) || part === code),
    );
    return match?.unicode ?? raw.unicode;
  });
};

const bare = (unicode: string) => unicode.replace(/\uFE0F/g, "");

let loading: Promise<Emoji[]> | undefined;
const unicodeIndex = new Map<string, Emoji>();

export function loadEmojis() {
  loading ??= Promise.all([
    import("emojibase-data/en/compact.json"),
    import("emojibase-data/en/shortcodes/iamcal.json"),
  ]).then(([{ default: data }, { default: codes }]) => {
    const shortcodes = codes as Record<string, string | string[]>;
    const list = (data as unknown as Raw[])
      .filter((raw) => raw.group !== undefined && raw.group !== 2)
      .map((raw) => {
        const names = [shortcodes[raw.hexcode] ?? []].flat();
        return {
          unicode: raw.unicode,
          label: raw.label,
          group: raw.group!,
          shortcodes: names,
          skins: toneSkins(raw),
          search: [...names, raw.label, ...(raw.tags ?? [])].join(" ").toLowerCase(),
        };
      });
    for (const emoji of list) for (const key of [emoji.unicode, ...(emoji.skins ?? [])]) unicodeIndex.set(bare(key), emoji);
    setEmojis(list);
    return list;
  });
  return loading;
}

export const withTone = (emoji: Emoji) => (tone() && emoji.skins ? emoji.skins[tone() - 1]! : emoji.unicode);

export function setTone(level: number) {
  setToneSignal(level);
  localStorage.setItem(toneKey, String(level));
}

export const pickedKey = (picked: Picked) =>
  picked.kind === "unicode" ? picked.unicode : `${picked.url} ${picked.shortcode}`;

export function remember(picked: Picked) {
  const key = pickedKey(picked);
  const current = uses();
  const updated = { ...current, [key]: { count: (current[key]?.count ?? 0) + 1, last: Date.now() } };
  const kept = byFrequency(Object.entries(updated)).slice(0, frequentLimit);
  const next = Object.fromEntries(kept.map((entry) => [entry, updated[entry]!]));
  setUses(next);
  localStorage.setItem(frequentKey, JSON.stringify(next));
}

const packsFor = (usage: Emote["usage"][number], roomId?: string) =>
  [...(state.packs[""] ?? []), ...(roomId ? (state.packs[roomId] ?? []) : [])]
    .filter((pack, index, all) => all.findIndex((other) => other.id === pack.id) === index)
    .map((pack) => ({
      ...pack,
      emotes: pack.emotes.filter((emote) => emote.usage.includes(usage)).map((emote) => ({ ...emote, pack: pack.name })),
    }))
    .filter((pack) => pack.emotes.length);

export const customEmojis = (roomId?: string): { id: string; name: string; avatar?: string; emotes: CustomEmoji[] }[] =>
  packsFor("emoticon", roomId);

export const stickerPacks = (roomId?: string) => packsFor("sticker", roomId);

export const findUnicode = (unicode: string) => unicodeIndex.get(bare(unicode));

export const unicodePick = (emoji: Emoji, unicode = withTone(emoji)): Picked => ({
  kind: "unicode",
  unicode,
  shortcode: emoji.shortcodes[0],
  label: emoji.label,
});

export const customPick = (emote: Emote): Picked => ({
  kind: "custom",
  url: emote.url,
  shortcode: emote.shortcode,
  label: emote.label ?? emote.shortcode,
});

export function frequentEmoji(limit: number, roomId?: string): Picked[] {
  const custom = new Map(customEmojis(roomId).flatMap((pack) => pack.emotes.map((emote) => [`${emote.url} ${emote.shortcode}`, emote])));
  const used = byFrequency(Object.entries(uses()));
  const base = (key: string) => bare(findUnicode(key)?.unicode ?? key);
  const seen = new Set(used.map(base));
  const keys = [...used, ...defaults.filter((key) => !seen.has(base(key)))];
  return keys
    .flatMap((key): Picked[] => {
      const emote = custom.get(key);
      if (emote) return [customPick(emote)];
      if (key.includes(" ")) return [];
      const emoji = findUnicode(key);
      return [emoji ? unicodePick(emoji, key) : { kind: "unicode", unicode: key, label: key }];
    })
    .slice(0, limit);
}

export function searchEmojis(query: string, roomId?: string, limit = 120): Picked[] {
  const needle = query.toLowerCase().replace(/^:|:$/g, "");
  if (!needle) return [];
  const words = needle.split(/\s+/);
  const score = (text: string, codes: string[]) => {
    const prefixed = codes.filter((code) => code.startsWith(needle));
    if (prefixed.length) return (prefixed.includes(needle) ? 0 : 1) + Math.min(...prefixed.map((code) => code.length)) / 1000;
    if (text.split(/[\s_]+/).some((word) => word.startsWith(needle))) return 2;
    return words.every((word) => text.includes(word)) ? 3 : 4;
  };
  const custom = customEmojis(roomId)
    .flatMap((pack) => pack.emotes)
    .map((emote) => {
      const code = emote.shortcode.toLowerCase();
      return { pick: customPick(emote), score: score(`${code} ${emote.label ?? ""}`.toLowerCase(), [code]) };
    });
  const unicode = (emojis() ?? []).map((emoji) => ({
    pick: unicodePick(emoji),
    score: score(emoji.search, emoji.shortcodes),
  }));
  return [...custom, ...unicode]
    .filter((entry) => entry.score < 4)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((entry) => entry.pick);
}
