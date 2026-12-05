import type { Session } from "./api";

export type Room = {
  id: string;
  name: string;
  avatar?: string;
  topic?: string;
  power?: { users: Record<string, number>; usersDefault: number; events?: Record<string, number>; stateDefault?: number };
  alias?: string;
  invite: boolean;
  dm: boolean;
  space: boolean;
  encrypted: boolean;
  children: string[];
  unread: number;
  highlights: number;
  bump: number;
  joined: number;
};

export type TimelineEvent = {
  id: string;
  txnId?: string;
  type: string;
  sender: string;
  ts: number;
  content: Record<string, any>;
  stateKey?: string;
  prev?: Record<string, any>;
  redacted?: boolean;
  status?: "sending" | "failed";
  progress?: number;
};

export type Timeline = {
  events: TimelineEvent[];
  prevBatch?: string;
  start: boolean;
};

export type TimelineOp = {
  mode: "append" | "prepend" | "reset" | "remove";
  events: TimelineEvent[];
  prevBatch?: string | null;
};

export type Member = {
  name?: string;
  avatar?: string;
};

export type Emote = {
  shortcode: string;
  url: string;
  label?: string;
  usage: ("emoticon" | "sticker")[];
  info?: Record<string, unknown>;
};

export type Pack = {
  id: string;
  name: string;
  avatar?: string;
  emotes: Emote[];
};

export type RemoteFile = { url: string; name: string; type: string; size?: number; w?: number; h?: number };

export type Status = "connecting" | "live" | "offline";

export type Snapshot = {
  rooms: Room[];
  timelines: Record<string, Timeline>;
  members: Record<string, Record<string, Member>>;
  profile: Member;
};

export type WorkerEvent =
  | ({ type: "snapshot" } & Snapshot)
  | { type: "rooms"; rooms: Room[]; removed: string[] }
  | { type: "timeline"; roomId: string; op: TimelineOp }
  | { type: "members"; roomId: string; members: Record<string, Member> }
  | { type: "profile"; profile: Member }
  | { type: "packs"; scope: string; packs: Pack[] }
  | { type: "status"; status: Status }
  | { type: "dm"; userId: string; roomId?: string }
  | { type: "ignored"; users: string[] }
  | { type: "called"; id: number; result?: unknown; error?: string }
  | { type: "signedOut" };

export type WorkerCommand =
  | { type: "start"; session: Session }
  | { type: "open"; roomId?: string }
  | { type: "older"; roomId: string }
  | { type: "send"; roomId: string; txnId: string; content: Record<string, unknown> }
  | { type: "upload"; roomId: string; txnId: string; file: File | RemoteFile; content: Record<string, unknown> }
  | { type: "fetch"; id: number; url: string }
  | { type: "media"; id: number; file: File }
  | { type: "cancel"; txnId: string }
  | { type: "read"; roomId: string; eventId: string }
  | { type: "members"; roomId: string }
  | { type: "join"; roomId: string }
  | { type: "leave"; roomId: string }
  | { type: "dm"; userId: string }
  | { type: "call"; id: number; method: string; path: string; body?: unknown };
