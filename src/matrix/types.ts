import type { Session } from "./api";

export type Room = {
  id: string;
  name: string;
  avatar?: string;
  topic?: string;
  invite: boolean;
  dm: boolean;
  dmUser?: string;
  pinned?: number;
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
};

export type Timeline = {
  events: TimelineEvent[];
  prevBatch?: string;
  start: boolean;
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

export type Status = "connecting" | "live" | "offline";

export type Snapshot = {
  rooms: Room[];
  timelines: Record<string, Timeline>;
  members: Record<string, Record<string, Member>>;
  profile: Member;
};

export type Mention = {
  roomId: string;
  event: TimelineEvent;
  read: boolean;
};

export type SearchHit = {
  roomId: string;
  event: TimelineEvent;
};

export type WorkerEvent =
  | { type: "mentions"; items: Mention[]; next?: string; reset: boolean }
  | { type: "search"; query: string; items: SearchHit[]; next?: string; count: number; reset: boolean }
  | ({ type: "snapshot" } & Snapshot)
  | { type: "rooms"; rooms: Room[]; removed: string[] }
  | { type: "timeline"; roomId: string; op: TimelineOp }
  | { type: "members"; roomId: string; members: Record<string, Member> }
  | { type: "profile"; profile: Member }
  | { type: "status"; status: Status }
  | { type: "accountData"; roomId?: string; data: Record<string, Record<string, unknown>> }
  | { type: "signedOut" };

export type WorkerCommand =
  | { type: "mentions"; from?: string }
  | { type: "search"; query: string; roomId?: string; from?: string }
  | { type: "start"; session: Session }
  | { type: "open"; roomId?: string }
  | { type: "older"; roomId: string }
  | { type: "send"; roomId: string; txnId: string; content: Record<string, unknown> }
  | { type: "read"; roomId: string; eventId: string }
  | { type: "members"; roomId: string }
  | { type: "join"; roomId: string }
  | { type: "leave"; roomId: string }
  | { type: "pin"; roomId: string; order?: number }
  | { type: "accountData"; roomId?: string };
