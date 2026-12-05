import type { Session } from "./api";

export type Room = {
  id: string;
  name: string;
  avatar?: string;
  topic?: string;
  power?: { users: Record<string, number>; usersDefault: number };
  pinned?: string[];
  replacement?: string;
  predecessor?: string;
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
  preview?: string;
  thread?: { count: number; latest?: TimelineEvent };
};

export type Timeline = {
  events: TimelineEvent[];
  prevBatch?: string;
  start: boolean;
};

export type History = {
  events: TimelineEvent[];
  before?: string;
  after?: string;
};

export type HistoryOp = {
  mode: "reset" | "prepend" | "append";
  events: TimelineEvent[];
  before?: string | null;
  after?: string | null;
};

export type LinkPreview = {
  title?: string;
  description?: string;
  site?: string;
  image?: string;
  width?: number;
  height?: number;
};

export type TimelineOp = {
  mode: "append" | "prepend" | "reset";
  events: TimelineEvent[];
  prevBatch?: string | null;
};

export type Member = {
  name?: string;
  avatar?: string;
};

export type Receipt = {
  eventId: string;
  ts: number;
};

export type Status = "connecting" | "live" | "offline";

export type Snapshot = {
  rooms: Room[];
  timelines: Record<string, Timeline>;
  members: Record<string, Record<string, Member>>;
  receipts?: Record<string, Record<string, Receipt>>;
  profile: Member;
};

export type WorkerEvent =
  | ({ type: "snapshot" } & Snapshot)
  | { type: "rooms"; rooms: Room[]; removed: string[] }
  | { type: "timeline"; roomId: string; op: TimelineOp }
  | { type: "members"; roomId: string; members: Record<string, Member> }
  | { type: "event"; roomId: string; eventId: string; event: TimelineEvent | null }
  | { type: "receipts"; roomId: string; receipts: Record<string, Receipt> }
  | { type: "typing"; roomId: string; userIds: string[] }
  | { type: "history"; roomId: string; op: HistoryOp }
  | { type: "thread"; roomId: string; rootId: string; events: TimelineEvent[] }
  | { type: "preview"; url: string; preview: LinkPreview | null }
  | { type: "profile"; profile: Member }
  | { type: "status"; status: Status }
  | { type: "signedOut" };

export type WorkerCommand =
  | { type: "start"; session: Session }
  | { type: "open"; roomId?: string }
  | { type: "older"; roomId: string }
  | { type: "send"; roomId: string; txnId: string; eventType: string; content: Record<string, unknown> }
  | { type: "redact"; roomId: string; txnId: string; eventId: string }
  | { type: "fetch"; roomId: string; eventId: string }
  | { type: "markUnread"; roomId: string }
  | { type: "context"; roomId: string; eventId: string }
  | { type: "page"; roomId: string; from: string; dir: "b" | "f" }
  | { type: "pin"; roomId: string; pinned: string[] }
  | { type: "thread"; roomId: string; rootId: string }
  | { type: "preview"; url: string }
  | { type: "read"; roomId: string; eventId: string }
  | { type: "members"; roomId: string }
  | { type: "join"; roomId: string }
  | { type: "leave"; roomId: string };
