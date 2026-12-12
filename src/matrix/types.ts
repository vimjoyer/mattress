import type { Ruleset } from "./actions";
import type { Session } from "./api";
import type { StickerUpload } from "./packs";

export type Room = {
  id: string;
  name: string;
  avatar?: string;
  topic?: string;
  power?: {
    users: Record<string, number>;
    usersDefault: number;
    events?: Record<string, number>;
    stateDefault?: number;
    eventsDefault?: number;
    redact?: number;
    notifications?: Record<string, number>;
  };
  alias?: string;
  pinnedEvents?: string[];
  replacement?: string;
  predecessor?: string;
  invite: boolean;
  dm: boolean;
  dmUser?: string;
  pinned?: number;
  spaceOrder?: string;
  space: boolean;
  voice?: boolean;
  call?: string[];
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
  awaitingSync?: boolean;
  type: string;
  sender: string;
  ts: number;
  content: Record<string, any>;
  stateKey?: string;
  prev?: Record<string, any>;
  redacted?: boolean;
  status?: "sending" | "failed";
  progress?: number;
  thread?: { count: number; latest?: TimelineEvent };
  undecryptable?: Undecryptable;
  replacement?: TimelineEvent;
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
  mode: "append" | "tail" | "prepend" | "reset" | "remove";
  events: TimelineEvent[];
  prevBatch?: string | null;
};

export type Member = {
  name?: string;
  avatar?: string;
  membership?: string;
};

export type Receipt = {
  eventId: string;
  ts: number;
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

export type RawEvent = {
  event_id?: string;
  room_id?: string;
  type: string;
  sender: string;
  origin_server_ts?: number;
  content: Record<string, any>;
  state_key?: string;
  redacts?: string;
  unsigned?: {
    transaction_id?: string;
    redacted_because?: unknown;
    prev_content?: Record<string, any>;
    "m.relations"?: { "m.thread"?: { count?: number; latest_event?: RawEvent }; "m.replace"?: RawEvent };
    undecryptable?: Undecryptable;
  };
};

export type Undecryptable = "missing" | "partial" | "unverified" | "blocked" | "unauthorised" | "unavailable";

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

export type Trust = "verified" | "unverified" | "warning" | "changed" | "reset";

export type Presence = { presence: "online" | "unavailable" | "offline"; status?: string; active?: boolean };

export type Verification = {
  flowId: string;
  incoming: boolean;
  user: string;
  self: boolean;
  device?: string;
  phase:
    | "requested"
    | "ready"
    | "starting"
    | "emoji"
    | "confirmed"
    | "scanned"
    | "reciprocated"
    | "done"
    | "cancelled";
  emoji: { symbol: string; description: string }[];
  decimals?: number[];
  trust?: "verified" | "pending" | "unverifiedHere" | "unverifiedThere";
  qr?: number[];
  scan?: boolean;
  scanError?: boolean;
  cancel?: { code: string; byUs: boolean; reason: string };
};

export type VerificationAction = "start" | "accept" | "emoji" | "confirm" | "mismatch" | "cancel" | "close";

export type Device = {
  id: string;
  name?: string;
  lastSeen?: number;
  ip?: string;
  verified: boolean;
};

export type NewRoom = {
  space: boolean;
  voice?: boolean;
  name: string;
  topic?: string;
  public: boolean;
  alias?: string;
  parent?: string;
};

export type Calls = {
  addStickers: (uploads: StickerUpload[]) => Promise<void>;
  loadOlder: (roomId: string) => Promise<void>;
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
  membership: (roomId: string, action: "join" | "leave") => Promise<void>;
  setSpaceOrder: (roomId: string, order: string) => Promise<void>;
  createRoom: (room: NewRoom) => Promise<string>;
  join: (target: string, via: string[]) => Promise<string>;
  edits: (roomId: string, eventId: string) => Promise<TimelineEvent[]>;
  context: (roomId: string, eventId: string) => Promise<HistoryOp>;
  widgetSend: (
    roomId: string,
    type: string,
    content: Record<string, unknown>,
    stateKey?: string,
    delay?: number,
  ) => Promise<{ event_id?: string; delay_id?: string }>;
  sendToDevice: (
    roomId: string,
    type: string,
    encrypted: boolean,
    messages: Record<string, Record<string, object>>,
  ) => Promise<void>;
};

export type Snapshot = {
  rooms: Room[];
  timelines: Record<string, Timeline>;
  members: Record<string, Record<string, Member>>;
  receipts: Record<string, Record<string, Receipt>>;
  profile: Member;
};

export type Mention = {
  roomId: string;
  event: TimelineEvent;
  read: boolean;
  highlight: boolean;
};

export type SearchHit = {
  roomId: string;
  event: TimelineEvent;
};

export type Failure = { error?: string; status?: number; errcode?: string };

export type Notice = { roomId: string; event: TimelineEvent; highlight: boolean; sound: boolean };

export type WorkerEvent =
  | { type: "mentions"; items: Mention[]; next?: string; reset: boolean }
  | { type: "search"; generation: number; items: SearchHit[]; next?: string; count: number; reset: boolean; failed?: boolean }
  | ({ type: "snapshot" } & Snapshot)
  | { type: "rooms"; rooms: Room[]; removed: string[] }
  | { type: "timeline"; roomId: string; op: TimelineOp }
  | { type: "members"; roomId: string; members: Record<string, Member> }
  | { type: "event"; roomId: string; eventId: string; event: TimelineEvent | null }
  | { type: "receipts"; roomId: string; receipts: Record<string, Receipt> }
  | { type: "typing"; roomId: string; userIds: string[] }
  | { type: "history"; roomId: string; generation: number; op: HistoryOp }
  | { type: "thread"; roomId: string; rootId: string; events: TimelineEvent[] }
  | { type: "decrypted"; roomId: string; events: TimelineEvent[] }
  | { type: "preview"; url: string; preview: LinkPreview | null }
  | { type: "profile"; profile: Member }
  | { type: "packs"; scope: string; packs: Pack[] }
  | { type: "status"; status: Status }
  | { type: "loaded" }
  | ({ type: "notify" } & Notice)
  | { type: "accountData"; roomId?: string; data: Record<string, Record<string, unknown>> }
  | { type: "crypto"; status: CryptoStatus }
  | { type: "verification"; verification?: Verification }
  | { type: "trust"; trust: Record<string, Trust> }
  | { type: "presence"; presence: Record<string, Presence>; supported: boolean }
  | ({ type: "reply"; id: number; value?: unknown } & Failure)
  | { type: "dm"; userId: string; roomId?: string }
  | { type: "ignored"; users: string[] }
  | { type: "pushRules"; rules: Partial<Ruleset> }
  | ({ type: "requested"; id: number; result?: unknown } & Failure)
  | { type: "session"; session: Session }
  | { type: "rtc"; roomId: string; events: RawEvent[] }
  | { type: "toDevice"; events: { event: RawEvent; encrypted: boolean }[] }
  | { type: "signedOut"; soft: boolean };

export type WorkerCommand =
  | { type: "mentions"; from?: string }
  | { type: "search"; generation: number; query: string; roomId?: string; from?: string }
  | { type: "start"; session: Session }
  | { type: "open"; roomId?: string }
  | { type: "rtc"; roomId?: string }
  | { type: "older"; roomId: string }
  | { type: "typing"; roomId: string; typing: boolean }
  | { type: "prepare"; roomId: string }
  | { type: "send"; roomId: string; txnId: string; eventType: string; content: Record<string, unknown> }
  | { type: "upload"; roomId: string; txnId: string; file: File | RemoteFile; content: Record<string, unknown> }
  | { type: "download"; id: number; url: string }
  | { type: "media"; id: number; file: File }
  | { type: "cancel"; txnId: string }
  | { type: "retry"; txnId: string }
  | { type: "discard"; roomId: string; txnId: string }
  | { type: "redact"; roomId: string; txnId: string; eventId: string }
  | { type: "fetch"; roomId: string; eventId: string }
  | { type: "markUnread"; roomId: string }
  | { type: "page"; roomId: string; from: string; dir: "b" | "f"; generation: number }
  | { type: "pinEvents"; roomId: string; pinned: string[] }
  | { type: "thread"; roomId: string; rootId: string }
  | { type: "preview"; url: string }
  | { type: "read"; roomId: string; eventId: string; private?: boolean }
  | { type: "members"; roomId: string }
  | { type: "pin"; roomId: string; order?: number }
  | { type: "accountData"; roomId?: string }
  | { type: "verification"; action: VerificationAction }
  | { type: "verifyUser"; userId: string }
  | { type: "answerVerification"; userId: string; flowId: string; accept: boolean }
  | { type: "verifyDevice"; deviceId: string }
  | { type: "scanQr"; data: Uint8Array }
  | { type: "identity"; userId: string; withdraw: boolean }
  | { type: "trust"; userIds: string[] }
  | { type: "presence"; userIds: string[] }
  | { type: "call"; id: number; name: keyof Calls; args: unknown[] }
  | { type: "dm"; userId: string }
  | { type: "request"; id: number; method: string; path: string; body?: unknown };
