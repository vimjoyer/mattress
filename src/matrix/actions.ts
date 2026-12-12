import { MatrixError, passwordAuth } from "./api";
import { call } from "./client";
import { session } from "./session";
import type { RawEvent } from "./types";

const v3 = <T = unknown>(path: string, method = "GET", body?: unknown) =>
  call("api", `/_matrix/client/v3${path}`, method, body) as Promise<T>;

const encode = encodeURIComponent;
const me = () => session()?.userId ?? "";
const auth = (password: string) => passwordAuth(me(), password);
const secret = () => crypto.randomUUID().replaceAll("-", "");

export type ThreePid = { medium: "email" | "msisdn"; address: string; validated_at?: number };

export type PendingThreePid = { sid: string; clientSecret: string; submitUrl?: string };

export const threePids = () => v3<{ threepids: ThreePid[] }>("/account/3pid").then((result) => result.threepids);

export const capabilities = () =>
  v3<{ capabilities: Record<string, any> }>("/capabilities").then((result) => result.capabilities);

export const removeThreePid = (pid: ThreePid) =>
  v3("/account/3pid/delete", "POST", { medium: pid.medium, address: pid.address });

export async function requestEmail(email: string): Promise<PendingThreePid> {
  const clientSecret = secret();
  const { sid } = await v3<{ sid: string }>("/account/3pid/email/requestToken", "POST", {
    client_secret: clientSecret,
    email,
    send_attempt: 1,
  });
  return { sid, clientSecret };
}

export async function requestPhone(phone: string): Promise<PendingThreePid> {
  const clientSecret = secret();
  const { sid, submit_url } = await v3<{ sid: string; submit_url?: string }>(
    "/account/3pid/msisdn/requestToken",
    "POST",
    { client_secret: clientSecret, country: "", phone_number: phone, send_attempt: 1 },
  );
  return { sid, clientSecret, submitUrl: submit_url };
}

export async function confirmThreePid(pending: PendingThreePid, password: string, code?: string) {
  if (code && pending.submitUrl) {
    await fetch(pending.submitUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sid: pending.sid, client_secret: pending.clientSecret, token: code }),
    });
  }
  await v3("/account/3pid/add", "POST", { sid: pending.sid, client_secret: pending.clientSecret, auth: auth(password) });
}

export const changePassword = (current: string, next: string) =>
  v3("/account/password", "POST", { new_password: next, logout_devices: false, auth: auth(current) });

export const deactivateAccount = (password: string) =>
  v3("/account/deactivate", "POST", { auth: auth(password), erase: false });

const accountData = (type: string) => `/user/${encode(me())}/account_data/${encode(type)}`;

export const ignoredUsers = () =>
  v3<{ ignored_users?: Record<string, object> }>(accountData("m.ignored_user_list"))
    .then((content) => Object.keys(content.ignored_users ?? {}))
    .catch((error) => {
      if (error instanceof MatrixError && error.errcode === "M_NOT_FOUND") return [] as string[];
      throw error;
    });

export const setIgnoredUsers = (users: string[]) =>
  v3(accountData("m.ignored_user_list"), "PUT", {
    ignored_users: Object.fromEntries(users.map((user) => [user, {}])),
  });

export type PushKind = "override" | "content" | "room" | "sender" | "underride";

export type PushRule = {
  rule_id: string;
  enabled: boolean;
  default?: boolean;
  pattern?: string;
  actions: unknown[];
  conditions?: unknown[];
};

export type Ruleset = Record<PushKind, PushRule[]>;

export type Level = "off" | "on" | "noisy";

export type RoomLevel = "default" | "all" | "mentions" | "mute";

const kinds: PushKind[] = ["override", "content", "room", "sender", "underride"];

const tweak = (rule: PushRule, name: string) =>
  rule.actions.some((action) => (action as { set_tweak?: string })?.set_tweak === name);

export const pushRules = () => v3<{ global: Ruleset }>("/pushrules/").then((result) => result.global);

export const findRule = (rules: Ruleset, id: string) =>
  kinds.map((kind) => ({ kind, rule: rules[kind]?.find((rule) => rule.rule_id === id) })).find((found) => found.rule);

export function levelOf(rule: PushRule): Level {
  if (!rule.enabled || !rule.actions.includes("notify")) return "off";
  return tweak(rule, "sound") ? "noisy" : "on";
}

const rulePath = (kind: PushKind, id: string) => `/pushrules/global/${kind}/${encode(id)}`;

export async function setLevel(kind: PushKind, rule: PushRule, level: Level, highlight: boolean) {
  if (level === "off") {
    await v3(`${rulePath(kind, rule.rule_id)}/actions`, "PUT", { actions: [] });
    return;
  }
  const actions: unknown[] = ["notify"];
  if (level === "noisy") actions.push({ set_tweak: "sound", value: "default" });
  if (highlight) actions.push({ set_tweak: "highlight" });
  await v3(`${rulePath(kind, rule.rule_id)}/actions`, "PUT", { actions });
  if (!rule.enabled) await v3(`${rulePath(kind, rule.rule_id)}/enabled`, "PUT", { enabled: true });
}

export const addKeyword = (keyword: string, level: Level) =>
  v3(rulePath("content", keyword), "PUT", {
    pattern: keyword,
    actions: [
      "notify",
      ...(level === "noisy" ? [{ set_tweak: "sound", value: "default" }] : []),
      { set_tweak: "highlight" },
    ],
  });

export const removeKeyword = (keyword: string) => v3(rulePath("content", keyword), "DELETE");

export function roomLevel(rules: Ruleset, roomId: string): RoomLevel {
  const muted = rules.override?.find((rule) => rule.rule_id === roomId);
  if (muted?.enabled && !muted.actions.includes("notify")) return "mute";
  const room = rules.room?.find((rule) => rule.rule_id === roomId);
  if (!room?.enabled) return "default";
  return room.actions.includes("notify") ? "all" : "mentions";
}

export async function setRoomLevel(roomId: string, level: RoomLevel) {
  await Promise.all([
    v3(rulePath("override", roomId), "DELETE").catch(() => {}),
    v3(rulePath("room", roomId), "DELETE").catch(() => {}),
  ]);
  if (level === "mute") {
    await v3(rulePath("override", roomId), "PUT", {
      conditions: [{ kind: "event_match", key: "room_id", pattern: roomId }],
      actions: [],
    });
  }
  if (level === "all") {
    await v3(rulePath("room", roomId), "PUT", { actions: ["notify", { set_tweak: "sound", value: "default" }] });
  }
  if (level === "mentions") await v3(rulePath("room", roomId), "PUT", { actions: [] });
}

const roomPath = (roomId: string) => `/rooms/${encode(roomId)}`;

export const reportMessage = (roomId: string, eventId: string, reason: string) =>
  v3(`${roomPath(roomId)}/report/${encode(eventId)}`, "POST", { reason });

export const roomStateEvents = (roomId: string) => v3<RawEvent[]>(`${roomPath(roomId)}/state`);

export const setRoomState = (roomId: string, type: string, content: Record<string, unknown>, stateKey = "") =>
  v3(`${roomPath(roomId)}/state/${encode(type)}/${encode(stateKey)}`, "PUT", content);

export const roomDirectory = (roomId: string) =>
  v3<{ visibility: "public" | "private" }>(`/directory/list/room/${encode(roomId)}`)
    .then((result) => result.visibility)
    .catch(() => "private" as const);

export const setRoomDirectory = (roomId: string, visibility: "public" | "private") =>
  v3(`/directory/list/room/${encode(roomId)}`, "PUT", { visibility });

export const localAliases = (roomId: string) =>
  v3<{ aliases: string[] }>(`${roomPath(roomId)}/aliases`)
    .then((result) => result.aliases)
    .catch(() => [] as string[]);

export const addAlias = (roomId: string, alias: string) =>
  v3(`/directory/room/${encode(alias)}`, "PUT", { room_id: roomId });

export const removeAlias = (alias: string) => v3(`/directory/room/${encode(alias)}`, "DELETE");

export const unban = (roomId: string, userId: string) => v3(`${roomPath(roomId)}/unban`, "POST", { user_id: userId });

export const upload = (file: Blob) => call("upload", file);

export type PublicRoom = {
  room_id: string;
  name?: string;
  topic?: string;
  canonical_alias?: string;
  avatar_url?: string;
  num_joined_members: number;
  room_type?: string;
};

export const publicRooms = (server: string | undefined, term: string, since?: string) =>
  v3<{ chunk: PublicRoom[]; next_batch?: string }>(
    `/publicRooms${server ? `?${new URLSearchParams({ server })}` : ""}`,
    "POST",
    { limit: 30, since, filter: term ? { generic_search_term: term } : undefined },
  );

export type DirectoryUser = { user_id: string; display_name?: string; avatar_url?: string };

export const searchUsers = (term: string) =>
  v3<{ results: DirectoryUser[] }>("/user_directory/search", "POST", { search_term: term, limit: 12 }).then(
    (result) => result.results,
  );

export const resolveAlias = (alias: string) =>
  v3<{ room_id: string; servers: string[] }>(`/directory/room/${encode(alias)}`);

export const invite = (roomId: string, userId: string) => v3(`${roomPath(roomId)}/invite`, "POST", { user_id: userId });

export type HierarchyRoom = {
  room_id: string;
  name?: string;
  canonical_alias?: string;
  avatar_url?: string;
  room_type?: string;
  children_state: { state_key: string; content: { via?: string[]; order?: string } }[];
};

export async function spaceHierarchy(spaceId: string, from?: string): Promise<HierarchyRoom[]> {
  const query = new URLSearchParams({ limit: "100", ...(from && { from }) });
  const page = (await call("api", `/_matrix/client/v1${roomPath(spaceId)}/hierarchy?${query}`, "GET")) as {
    rooms: HierarchyRoom[];
    next_batch?: string;
  };
  return page.next_batch ? [...page.rooms, ...(await spaceHierarchy(spaceId, page.next_batch))] : page.rooms;
}
