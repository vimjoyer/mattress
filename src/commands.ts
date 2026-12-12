import { parseAddress } from "./address";
import { openDevtools } from "./Devtools";
import { escapeHtml } from "./markdown";
import { MatrixError } from "./matrix/api";
import { callApi, joinAddress, leaveRoom, openDirect, sendMessage, state } from "./matrix/client";
import { session } from "./matrix/session";
import { goToRoom } from "./nav";
import { outgoingText } from "./settings";

export type ArgKind = "user" | "room" | "text" | "level";

export type Arg = { name: string; kind: ArgKind; optional?: boolean };

export type SendOptions = { msgtype?: string; markdown?: boolean; html?: string };

export type CommandContext = {
  roomId: string;
  args: string;
  send: (body: string, options?: SendOptions) => Promise<void>;
};

export type Command = {
  name: string;
  args?: Arg[];
  description: string;
  run: (context: CommandContext) => Promise<string | void> | string | void;
};

const enc = encodeURIComponent;
const v3 = "/_matrix/client/v3";
const roomPath = (roomId: string, path: string) => `${v3}/rooms/${enc(roomId)}${path}`;
const me = () => session()?.userId ?? "";

const user: Arg = { name: "user", kind: "user" };
const reason: Arg = { name: "reason", kind: "text", optional: true };
const text = (name: string, optional = false): Arg => ({ name, kind: "text", optional });

export const usage = (command: Command) =>
  [`/${command.name}`, ...(command.args ?? []).map((arg) => (arg.optional ? `[${arg.name}]` : `<${arg.name}>`))].join(" ");

const splitFirst = (args: string) => {
  const [first = "", ...rest] = args.trim().split(/\s+/);
  return [first, rest.join(" ")] as const;
};

function resolveUser(roomId: string, value: string) {
  if (/^@[^:\s]+:\S+$/.test(value)) return value;
  const needle = value.replace(/^@/, "").toLowerCase();
  const found = Object.entries(state.members[roomId] ?? {}).find(
    ([id, member]) => member.name?.toLowerCase() === needle || id.slice(1).split(":")[0] === needle,
  );
  return found?.[0];
}

const rainbow = (body: string) =>
  [...body]
    .map((char, index, all) => {
      if (!char.trim()) return escapeHtml(char);
      const hue = Math.round((index / Math.max(all.length, 1)) * 360);
      const [r, g, b] = [0, 8, 4].map((n) => {
        const k = (n + hue / 30) % 12;
        return Math.round(255 * (0.55 - 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
      });
      const hex = `#${[r, g, b].map((value) => value!.toString(16).padStart(2, "0")).join("")}`;
      return `<font color="${hex}">${escapeHtml(char)}</font>`;
    })
    .join("");

const withUser =
  (action: (context: CommandContext, userId: string, rest: string) => Promise<unknown>) =>
  async (context: CommandContext) => {
    const [target, rest] = splitFirst(context.args);
    if (!target) return "Name a user";
    const userId = resolveUser(context.roomId, target);
    if (!userId) return `No member called ${target}`;
    await action(context, userId, rest);
  };

const moderate = (action: string) =>
  withUser((context, userId, rest) =>
    callApi("POST", roomPath(context.roomId, `/${action}`), { user_id: userId, ...(rest ? { reason: rest } : {}) }),
  );

const required = (name: string, run: (context: CommandContext) => Promise<unknown>) => async (context: CommandContext) => {
  if (!context.args.trim()) return `Add ${name}`;
  await run(context);
};

export async function setIgnored(userId: string, ignored: boolean) {
  const current = await callApi<{ ignored_users?: Record<string, object> }>(
    "GET",
    `${v3}/user/${enc(me())}/account_data/m.ignored_user_list`,
  ).catch((error) => {
    if (error instanceof MatrixError && error.errcode === "M_NOT_FOUND") return { ignored_users: {} };
    throw error;
  });
  const users = { ...current.ignored_users };
  if (ignored) users[userId] = {};
  else delete users[userId];
  await callApi("PUT", `${v3}/user/${enc(me())}/account_data/m.ignored_user_list`, { ignored_users: users });
}

async function setPower(roomId: string, userId: string, level: number | undefined) {
  const levels = await callApi<{ users?: Record<string, number> }>("GET", roomPath(roomId, "/state/m.room.power_levels/"));
  const users = { ...levels.users };
  if (level === undefined) delete users[userId];
  else users[userId] = level;
  await callApi("PUT", roomPath(roomId, "/state/m.room.power_levels/"), { ...levels, users });
}

export const commands: Command[] = [
  {
    name: "me",
    args: [text("action")],
    description: "Send an action, like waving",
    run: required("an action", (context) => context.send(context.args, { msgtype: "m.emote" })),
  },
  {
    name: "shrug",
    args: [text("message", true)],
    description: "Prepend ¯\\_(ツ)_/¯ to a message",
    run: (context) => context.send(`¯\\_(ツ)_/¯ ${context.args}`.trim(), { markdown: false }),
  },
  {
    name: "tableflip",
    args: [text("message", true)],
    description: "Prepend (╯°□°)╯︵ ┻━┻ to a message",
    run: (context) => context.send(`(╯°□°)╯︵ ┻━┻ ${context.args}`.trim(), { markdown: false }),
  },
  {
    name: "spoiler",
    args: [text("message")],
    description: "Send a message hidden behind a spoiler",
    run: required("a message", (context) => {
      const body = outgoingText(context.args);
      return context.send(body, { html: `<span data-mx-spoiler>${escapeHtml(body)}</span>` });
    }),
  },
  {
    name: "plain",
    args: [text("message")],
    description: "Send a message without Markdown",
    run: required("a message", (context) => context.send(context.args, { markdown: false })),
  },
  {
    name: "html",
    args: [text("html")],
    description: "Send a message as raw HTML",
    run: required("some HTML", (context) => {
      const body = new DOMParser().parseFromString(context.args, "text/html").body.textContent ?? context.args;
      return context.send(body, { html: context.args });
    }),
  },
  {
    name: "rainbow",
    args: [text("message")],
    description: "Send a message in rainbow colors",
    run: required("a message", (context) => {
      const body = outgoingText(context.args);
      return context.send(body, { html: rainbow(body) });
    }),
  },
  {
    name: "nick",
    args: [text("name")],
    description: "Change your display name everywhere",
    run: required("a name", (context) =>
      callApi("PUT", `${v3}/profile/${enc(me())}/displayname`, { displayname: context.args.trim() }),
    ),
  },
  {
    name: "myroomnick",
    args: [text("name")],
    description: "Change your display name in this room only",
    run: required("a name", async (context) => {
      const path = roomPath(context.roomId, `/state/m.room.member/${enc(me())}`);
      const current = await callApi<Record<string, unknown>>("GET", path);
      await callApi("PUT", path, { ...current, membership: "join", displayname: context.args.trim() });
    }),
  },
  {
    name: "topic",
    args: [text("topic")],
    description: "Set the room topic",
    run: required("a topic", (context) =>
      callApi("PUT", roomPath(context.roomId, "/state/m.room.topic/"), { topic: context.args.trim() }),
    ),
  },
  {
    name: "roomname",
    args: [text("name")],
    description: "Rename the room",
    run: required("a name", (context) =>
      callApi("PUT", roomPath(context.roomId, "/state/m.room.name/"), { name: context.args.trim() }),
    ),
  },
  { name: "invite", args: [user, reason], description: "Invite someone to this room", run: moderate("invite") },
  { name: "kick", args: [user, reason], description: "Remove someone from this room", run: moderate("kick") },
  { name: "ban", args: [user, reason], description: "Ban someone from this room", run: moderate("ban") },
  { name: "unban", args: [user, reason], description: "Lift a ban", run: moderate("unban") },
  {
    name: "join",
    args: [{ name: "room", kind: "room" }],
    description: "Join a room by alias or ID",
    run: required("a room", async (context) => {
      const { target, via } = parseAddress(context.args) ?? { target: context.args.trim(), via: [] };
      goToRoom(await joinAddress(target, via));
    }),
  },
  {
    name: "leave",
    args: [{ name: "room", kind: "room", optional: true }],
    description: "Leave this room or another one",
    run: (context) => leaveRoom(context.args.trim() || context.roomId),
  },
  {
    name: "part",
    args: [{ name: "room", kind: "room", optional: true }],
    description: "Leave this room or another one",
    run: (context) => leaveRoom(context.args.trim() || context.roomId),
  },
  {
    name: "msg",
    args: [user, text("message")],
    description: "Send someone a direct message",
    run: withUser(async (_, userId, rest) => {
      const roomId = await openDirect(userId);
      if (!roomId) throw new Error("Could not open a chat");
      if (rest) sendMessage(roomId, { msgtype: "m.text", body: outgoingText(rest) });
      goToRoom(roomId);
    }),
  },
  {
    name: "ignore",
    args: [user],
    description: "Hide everything from someone",
    run: withUser((_, userId) => setIgnored(userId, true)),
  },
  {
    name: "unignore",
    args: [user],
    description: "Stop ignoring someone",
    run: withUser((_, userId) => setIgnored(userId, false)),
  },
  {
    name: "op",
    args: [user, { name: "level", kind: "level", optional: true }],
    description: "Set someone's power level, 50 by default",
    run: withUser((context, userId, rest) => setPower(context.roomId, userId, Number(rest) || 50)),
  },
  {
    name: "deop",
    args: [user],
    description: "Reset someone's power level",
    run: withUser((context, userId) => setPower(context.roomId, userId, undefined)),
  },
  {
    name: "converttodm",
    description: "Mark this room as a direct chat",
    run: async (context) => {
      const other = Object.keys(state.members[context.roomId] ?? {}).find((id) => id !== me());
      if (!other) return "Nobody else is in this room";
      const path = `${v3}/user/${enc(me())}/account_data/m.direct`;
      const direct = await callApi<Record<string, string[]>>("GET", path).catch(() => ({}) as Record<string, string[]>);
      const rooms = direct[other] ?? [];
      await callApi("PUT", path, { ...direct, [other]: rooms.includes(context.roomId) ? rooms : [...rooms, context.roomId] });
    },
  },
  {
    name: "devtools",
    description: "Inspect room state and event sources",
    run: (context) => openDevtools(context.roomId),
  },
  {
    name: "discardsession",
    description: "Start a new encryption session for this room",
    run: (context) =>
      state.rooms[context.roomId]?.encrypted ? "Encryption sessions are not available yet" : "This room is not encrypted",
  },
];

export const findCommand = (name: string) => commands.find((command) => command.name === name);
