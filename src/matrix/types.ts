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

export type RawEvent = {
  event_id?: string;
  type: string;
  sender: string;
  origin_server_ts?: number;
  content: Record<string, any>;
  state_key?: string;
  unsigned?: { transaction_id?: string; redacted_because?: unknown; prev_content?: Record<string, any> };
};

export type CryptoStatus = {
  ready: boolean;
  identity: boolean;
  verified: boolean;
  recovery: boolean;
  backup: boolean;
  keys: { total: number; backedUp: number };
  sessionKey?: string;
  version?: string;
  newDevices?: { id: string; name?: string }[];
};

export type Trust = "verified" | "unverified" | "warning";

export type Presence = { presence: "online" | "unavailable" | "offline"; status?: string; active?: boolean };

export type Verification = {
  flowId: string;
  incoming: boolean;
  device?: string;
  phase: "requested" | "ready" | "emoji" | "confirmed" | "done" | "cancelled";
  emoji: { symbol: string; description: string }[];
  reason?: string;
};

export type VerificationAction = "start" | "accept" | "confirm" | "mismatch" | "cancel" | "close";

export type Device = {
  id: string;
  name?: string;
  lastSeen?: number;
  ip?: string;
  verified: boolean;
};

export type Calls = {
  devices: () => Promise<Device[]>;
  renameDevice: (deviceId: string, name: string) => Promise<void>;
  signOutDevices: (deviceIds: string[], password: string) => Promise<void>;
  setDisplayName: (name: string) => Promise<void>;
  setAvatar: (file: Blob) => Promise<void>;
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  upload: (file: Blob) => Promise<string>;
  setupRecovery: (password: string, reset?: boolean) => Promise<string>;
  exportKeys: (passphrase: string) => Promise<string>;
  importKeys: (data: string, passphrase: string) => Promise<number>;
  recover: (secret: string) => Promise<void>;
  setPresence: (presence: Presence["presence"], status?: string) => Promise<void>;
};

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
  | { type: "status"; status: Status }
  | { type: "crypto"; status: CryptoStatus }
  | { type: "verification"; verification?: Verification }
  | { type: "trust"; trust: Record<string, Trust> }
  | { type: "presence"; presence: Record<string, Presence>; supported: boolean }
  | { type: "reply"; id: number; value?: unknown; error?: string }
  | { type: "signedOut" };

export type WorkerCommand =
  | { type: "start"; session: Session }
  | { type: "open"; roomId?: string }
  | { type: "older"; roomId: string }
  | { type: "send"; roomId: string; txnId: string; content: Record<string, unknown> }
  | { type: "read"; roomId: string; eventId: string; private?: boolean }
  | { type: "members"; roomId: string }
  | { type: "join"; roomId: string }
  | { type: "leave"; roomId: string }
  | { type: "pin"; roomId: string; order?: number }
  | { type: "verification"; action: VerificationAction }
  | { type: "trust"; userIds: string[] }
  | { type: "presence"; userIds: string[] }
  | { type: "call"; id: number; name: keyof Calls; args: unknown[] };
