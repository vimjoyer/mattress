import { commands, findCommand, usage, type ArgKind, type Command } from "./commands";
import { searchEmojis, type Picked } from "./emoji";
import { fuzzy } from "./fuzzy";
import { linkHtml, type Link } from "./markdown";
import { joinedMembers, sortedRooms, state } from "./matrix/client";
import { viaQuery, viaServers } from "./matrix/permalink";
import { session } from "./matrix/session";
import { usernameFor } from "./Profile";

export type Mention = Link & { userId?: string; room?: boolean };

export type Kind = "user" | "room" | "emoji" | "command" | "level";

export type Item = {
  key: string;
  kind: Kind;
  label: string;
  username?: string;
  marks: number[];
  detail?: string;
  insert: string;
  token: string;
  mention?: Mention;
  avatar?: { id: string; name: string; mxc?: string; square?: boolean };
  emoji?: string;
  emote?: string;
  picked?: Picked;
  docs?: { title: string; body?: string; usage?: string; emoji?: string; emote?: string };
};

export type Context = {
  start: number;
  end: number;
  query: string;
  kind: Kind;
  raw?: boolean;
};

export type Hint = { command: Command; arg: number };

const limit = 10;

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

export const permalink = (id: string) => `https://matrix.to/#/${id}`;

const via = (roomId: string) =>
  viaQuery(viaServers(joinedMembers(roomId).map(([userId]) => userId), state.rooms[roomId]?.power?.users));

export const roomLink = (roomId: string) => {
  const alias = state.rooms[roomId]?.alias;
  return alias ? permalink(alias) : `${permalink(roomId)}${via(roomId)}`;
};

export const eventLink = (roomId: string, eventId: string) => `${permalink(roomId)}/${eventId}${via(roomId)}`;

export const userMention = (userId: string, name: string): Mention => ({
  text: `@${name}`,
  html: linkHtml(permalink(userId), name),
  userId,
});

export const emoteMention = (url: string, shortcode: string): Mention => ({
  text: `:${shortcode}:`,
  html: `<img data-mx-emoticon src="${url}" alt=":${shortcode}:" title=":${shortcode}:" height="32" />`,
});

const argKinds: Partial<Record<ArgKind, Kind>> = { user: "user", room: "room", level: "level" };

function commandArg(text: string, caret: number) {
  const match = /^\/(\w+)\s/.exec(text);
  const command = match ? findCommand(match[1]!) : undefined;
  if (!command) return undefined;
  const before = text.slice(match![0].length, caret);
  const arg = before.split(/\s+/).length - 1;
  return { command, arg, query: before.split(/\s+/).at(-1) ?? "" };
}

export function hintAt(text: string, caret: number): Hint | undefined {
  const found = commandArg(text, caret);
  return found?.command.args?.length ? { command: found.command, arg: found.arg } : undefined;
}

export function contextAt(text: string, caret: number, withCommands: boolean): Context | undefined {
  if (withCommands) {
    const name = /^\/(\w*)$/.exec(text.slice(0, caret));
    if (name && !text.slice(caret).trim()) return { start: 0, end: caret, query: name[1]!, kind: "command" };
    const found = commandArg(text, caret);
    const kind = found && argKinds[found.command.args?.[found.arg]?.kind ?? "text"];
    if (found && kind) {
      return { start: caret - found.query.length, end: caret, query: found.query.replace(/^[@#]/, ""), kind, raw: true };
    }
  }
  const match = /(?:^|[\s(])([@#:])([^\s@#:]*)$/.exec(text.slice(0, caret));
  if (!match) return undefined;
  const [, char, query] = match as unknown as [string, string, string];
  const kind: Kind = char === "@" ? "user" : char === "#" ? "room" : "emoji";
  if (kind === "emoji" && query.length < 2) return undefined;
  return { start: caret - query.length - 1, end: caret, query, kind };
}

function ranked<T>(items: T[], query: string, keys: (item: T) => string[], label: (item: T) => string) {
  return items
    .flatMap((item) => {
      const scores = keys(item).flatMap((key) => fuzzy(key, query) ?? []);
      if (!scores.length) return [];
      const score = Math.max(...scores.map((match) => match.score));
      return [{ item, score, marks: fuzzy(label(item), query)?.marks ?? [] }];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

function users(roomId: string, context: Context): Item[] {
  const me = session()?.userId;
  const people = joinedMembers(roomId)
    .filter(([id]) => id !== me || context.raw)
    .map(([id, member]) => ({ id, name: member.name || localpart(id), avatar: member.avatar }));
  const found = ranked(people, context.query, (person) => [person.name, person.id.slice(1)], (person) => person.name).map(
    ({ item: person, marks }): Item => ({
      key: person.id,
      kind: "user",
      label: person.name,
      username: usernameFor(person.id, person.name),
      marks,
      detail: person.id,
      insert: context.raw ? person.id : `@${person.name}`,
      token: context.raw ? person.id : `@${person.name}`,
      mention: context.raw ? undefined : userMention(person.id, person.name),
      avatar: { id: person.id, name: person.name, mxc: person.avatar },
      docs: { title: person.name, body: person.id },
    }),
  );
  const everyone: Item[] =
    !context.raw && "room".startsWith(context.query.toLowerCase())
      ? [
          {
            key: "@room",
            kind: "user",
            label: "@room",
            marks: [],
            detail: "Everyone",
            insert: "@room",
            token: "@room",
            mention: { text: "@room", html: "@room", room: true },
            docs: { title: "@room", body: "Notify everyone in this room" },
          },
        ]
      : [];
  return [...found, ...everyone].slice(0, limit);
}

function rooms(context: Context): Item[] {
  const all = sortedRooms().filter((room) => !room.space && !room.invite);
  return ranked(all, context.query, (room) => [room.name, room.alias?.slice(1) ?? ""], (room) => room.name).map(
    ({ item: room, marks }): Item => {
      const target = room.alias ?? room.id;
      const text = context.raw ? target : `#${room.alias?.slice(1).split(":")[0] ?? room.name}`;
      return {
        key: room.id,
        kind: "room",
        label: room.name,
        marks,
        detail: room.alias,
        insert: text,
        token: text,
        mention: context.raw ? undefined : { text, html: linkHtml(permalink(target), room.alias ?? room.name) },
        avatar: { id: room.id, name: room.name, mxc: room.avatar, square: !room.dm },
        docs: { title: room.name, body: room.topic ?? room.alias },
      };
    },
  );
}

function emojis(roomId: string, context: Context): Item[] {
  return searchEmojis(context.query, roomId, limit).map((picked): Item => {
    const code = picked.kind === "unicode" ? (picked.shortcode ?? picked.label.replace(/\s+/g, "_")) : picked.shortcode;
    const label = `:${code}:`;
    const base = {
      key: picked.kind === "unicode" ? picked.unicode : `${picked.url} ${picked.shortcode}`,
      kind: "emoji" as const,
      label,
      marks: (fuzzy(label, `:${context.query}`)?.marks ?? []),
      token: label,
      picked,
      docs: {
        title: picked.label,
        body: label,
        ...(picked.kind === "unicode" ? { emoji: picked.unicode } : { emote: picked.url }),
      },
    };
    return picked.kind === "unicode"
      ? { ...base, detail: picked.label, insert: picked.unicode, emoji: picked.unicode }
      : { ...base, insert: label, mention: emoteMention(picked.url, picked.shortcode), emote: picked.url };
  });
}

function commandItems(context: Context): Item[] {
  return ranked(commands, context.query, (command) => [command.name], (command) => command.name).map(
    ({ item: command, marks }): Item => ({
      key: command.name,
      kind: "command",
      label: command.name,
      marks,
      detail: command.description,
      insert: `/${command.name} `,
      token: `/${command.name}`,
      docs: { title: `/${command.name}`, usage: usage(command), body: command.description },
    }),
  );
}

const levels: Item[] = [
  [100, "Admin"],
  [50, "Moderator"],
  [0, "Member"],
].map(([level, label]) => ({
  key: String(level),
  kind: "level",
  label: String(level),
  marks: [],
  detail: String(label),
  insert: String(level),
  token: String(level),
}));

export function complete(roomId: string, context: Context): Item[] {
  if (context.kind === "command") return commandItems(context);
  if (context.kind === "user") return users(roomId, context);
  if (context.kind === "room") return rooms(context);
  if (context.kind === "level") return levels.filter((item) => item.label.startsWith(context.query));
  return emojis(roomId, context);
}

export function ghost(item: Item | undefined, typed: string) {
  if (!item || !typed || !item.token.toLowerCase().startsWith(typed.toLowerCase())) return "";
  return item.token.slice(typed.length);
}
