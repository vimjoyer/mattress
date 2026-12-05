import { session } from "./matrix/session";
import { sortedRooms, state } from "./matrix/client";
import { linkHtml, type Link } from "./markdown";
import { searchEmojis, type Picked } from "./emoji";

export type Mention = Link & { userId?: string; room?: boolean };

export type Suggestion = {
  key: string;
  label: string;
  detail?: string;
  insert: string;
  mention?: Mention;
  avatar?: { id: string; name: string; mxc?: string; square?: boolean };
  emoji?: string;
  emote?: string;
  picked?: Picked;
};

export type Trigger = { char: string; query: string; start: number; end: number };

const limit = 8;

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

export const permalink = (id: string) => `https://matrix.to/#/${id}`;

export function findTrigger(text: string, caret: number): Trigger | undefined {
  const match = /(?:^|[\s(])([@#:])([^\s@#:]*)$/.exec(text.slice(0, caret));
  if (!match) return undefined;
  const [, char, query] = match as unknown as [string, string, string];
  return { char, query, start: caret - query.length - 1, end: caret };
}

export function rank<T>(items: T[], query: string, keys: (item: T) => string[]) {
  const needle = query.toLowerCase();
  const score = (item: T) =>
    Math.min(
      ...keys(item).map((key) => {
        const value = key.toLowerCase();
        if (value.startsWith(needle)) return 0;
        if (value.split(/[\s_.:-]+/).some((word) => word.startsWith(needle))) return 1;
        return value.includes(needle) ? 2 : 3;
      }),
    );
  return items
    .map((item) => ({ item, score: score(item) }))
    .filter((entry) => entry.score < 3)
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.item);
}

export const userMention = (userId: string, name: string): Mention => ({
  text: `@${name}`,
  html: linkHtml(permalink(userId), name),
  userId,
});

export function members(roomId: string, query: string): Suggestion[] {
  const me = session()?.userId;
  const people = Object.entries(state.members[roomId] ?? {})
    .filter(([id]) => id !== me)
    .map(([id, member]) => ({ id, name: member.name || localpart(id), avatar: member.avatar }));
  const everyone: Suggestion[] = "room".startsWith(query.toLowerCase())
    ? [{ key: "@room", label: "@room", detail: "Notify everyone", insert: "@room", mention: { text: "@room", html: "@room", room: true } }]
    : [];
  const found = rank(people, query, (person) => [person.name, person.id.slice(1)])
    .slice(0, limit)
    .map((person) => ({
      key: person.id,
      label: person.name,
      detail: person.id,
      insert: `@${person.name}`,
      mention: userMention(person.id, person.name),
      avatar: { id: person.id, name: person.name, mxc: person.avatar },
    }));
  return [...found, ...everyone].slice(0, limit);
}

export function rooms(query: string): Suggestion[] {
  const all = sortedRooms().filter((room) => !room.space && !room.invite);
  return rank(all, query, (room) => [room.name, room.alias?.slice(1) ?? ""])
    .slice(0, limit)
    .map((room) => {
      const text = `#${room.alias?.slice(1).split(":")[0] ?? room.name}`;
      return {
        key: room.id,
        label: room.name,
        detail: room.alias,
        insert: text,
        mention: { text, html: linkHtml(permalink(room.alias ?? room.id), room.alias ?? room.name) },
        avatar: { id: room.id, name: room.name, mxc: room.avatar, square: !room.dm },
      };
    });
}

export const emoteHtml = (url: string, shortcode: string) =>
  `<img data-mx-emoticon src="${url}" alt=":${shortcode}:" title=":${shortcode}:" height="32" />`;

export const emoteMention = (url: string, shortcode: string): Mention => ({
  text: `:${shortcode}:`,
  html: emoteHtml(url, shortcode),
});

export function emojis(roomId: string, query: string): Suggestion[] {
  if (query.length < 2) return [];
  return searchEmojis(query, roomId, limit).map((picked) =>
    picked.kind === "unicode"
      ? {
          key: picked.unicode,
          label: `:${picked.shortcode ?? picked.label.replace(/\s+/g, "_")}:`,
          detail: picked.label,
          insert: picked.unicode,
          emoji: picked.unicode,
          picked,
        }
      : {
          key: `${picked.url} ${picked.shortcode}`,
          label: `:${picked.shortcode}:`,
          detail: picked.label === picked.shortcode ? undefined : picked.label,
          insert: `:${picked.shortcode}:`,
          mention: emoteMention(picked.url, picked.shortcode),
          emote: picked.url,
          picked,
        },
  );
}
