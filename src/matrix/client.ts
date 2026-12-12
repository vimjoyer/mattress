import { batch, createEffect, createMemo, createRoot } from "solid-js";
import { createStore, produce, reconcile, unwrap } from "solid-js/store";
import type { Ruleset } from "./actions";
import { MatrixError, type Session } from "./api";
import { sendReadReceipts, sendTyping } from "../settings";
import { clearCache, clearCryptoStore } from "./cache";
import { previewRelations, replyId } from "./relations";
import { saveExpired, saveSession, session } from "./session";
import { applyHistory, applyTimeline } from "./timeline";
import type {
  Calls,
  CryptoStatus,
  Failure,
  History,
  HistoryOp,
  LinkPreview,
  Member,
  NewRoom,
  Mention,
  Notice,
  Pack,
  Presence,
  Receipt,
  RemoteFile,
  Room,
  SearchHit,
  Status,
  Timeline,
  TimelineEvent,
  Trust,
  Verification,
  VerificationAction,
  WorkerCommand,
  WorkerEvent,
} from "./types";

type AccountData = Record<string, Record<string, unknown>>;

type RtcEvent = Extract<WorkerEvent, { type: "rtc" | "toDevice" }>;

type State = {
  rooms: Record<string, Room>;
  timelines: Record<string, Timeline>;
  members: Record<string, Record<string, Member>>;
  events: Record<string, TimelineEvent | null>;
  receipts: Record<string, Record<string, Receipt>>;
  history: Record<string, History | undefined>;
  threads: Record<string, TimelineEvent[]>;
  previews: Record<string, LinkPreview | null>;
  typing: Record<string, string[]>;
  profile: Member;
  status: Status;
  loaded: boolean;
  mentions: { items: Mention[]; next?: string; loaded: boolean };
  search: { query: string; roomId?: string; items: SearchHit[]; next?: string; count: number; loading: boolean; failed?: boolean };
  crypto: CryptoStatus;
  verification?: Verification;
  trust: Record<string, Trust>;
  presence: Record<string, Presence>;
  presenceSupported: boolean;
  packs: Record<string, Pack[]>;
  ignored: string[];
  pushRules: Partial<Ruleset>;
};

const empty = (): State => ({
  rooms: {},
  timelines: {},
  members: {},
  events: {},
  receipts: {},
  history: {},
  threads: {},
  previews: {},
  typing: {},
  profile: {},
  status: "connecting",
  loaded: false,
  mentions: { items: [], loaded: false },
  search: { query: "", items: [], count: 0, loading: false },
  crypto: { ready: false, identity: false, verified: false, recovery: false, backup: false, keys: { total: 0, backedUp: 0 } },
  trust: {},
  presence: {},
  presenceSupported: true,
  packs: {},
  ignored: [],
  pushRules: {},
});

const [state, setState] = createStore<State>(empty());
let worker: Worker | undefined;
let running: Session | undefined;
const readUpTo = new Map<string, string>();
const accountDataWaiters = new Map<string, ((data: AccountData) => void)[]>();
const fetched = new Set<string>();
const replies = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
let lastCall = 0;
const directWaiters = new Map<string, (roomId?: string) => void>();
let notifier: ((notice: Notice) => void) | undefined;
let rtcListener: ((event: RtcEvent) => void) | undefined;
const requests = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
let nextRequest = 0;
const uploadPreviews = new Map<string, { roomId: string; url: string }>();

export { state };

export const sortedRooms = createRoot(() =>
  createMemo(() => Object.values(state.rooms).sort((a, b) => b.bump - a.bump)),
);

const command = (message: WorkerCommand) => worker?.postMessage(message);

const failed = ({ error, status, errcode }: Failure) =>
  errcode && status ? new MatrixError(status, errcode, error ?? errcode) : new Error(error);

function handle(event: WorkerEvent) {
  switch (event.type) {
    case "snapshot":
      setState({
        rooms: Object.fromEntries(event.rooms.map((room) => [room.id, room])),
        timelines: event.timelines,
        members: event.members,
        receipts: event.receipts,
        profile: event.profile,
      });
      break;
    case "rooms":
      setState(
        "rooms",
        produce((rooms) => {
          for (const id of event.removed) delete rooms[id];
        }),
      );
      releasePreviews((preview) => event.removed.includes(preview.roomId));
      for (const room of event.rooms) setState("rooms", room.id, reconcile(room));
      break;
    case "timeline":
      setState("timelines", event.roomId, applyTimeline(state.timelines[event.roomId], event.op));
      if (event.op.mode === "remove") for (const removed of event.op.events) releasePreview(removed.txnId);
      break;
    case "members":
      setState("members", event.roomId, event.members);
      break;
    case "event":
      setState("events", event.eventId, event.event);
      break;
    case "receipts":
      setState("receipts", event.roomId, event.receipts);
      break;
    case "history":
      if (event.generation === (historyGenerations.get(event.roomId) ?? 0))
        setState("history", event.roomId, (history) => applyHistory(history, event.op));
      break;
    case "thread":
      setState("threads", event.rootId, event.events);
      break;
    case "decrypted": {
      const fixed = new Map(event.events.map((item) => [item.id, item]));
      const swap = (item: TimelineEvent) => fixed.get(item.id) ?? item;
      if (state.history[event.roomId]?.events.some((item) => fixed.has(item.id)))
        setState("history", event.roomId, "events", (events) => events.map(swap));
      for (const [rootId, events] of Object.entries(state.threads))
        if (events.some((item) => fixed.has(item.id))) setState("threads", rootId, events.map(swap));
      for (const item of event.events) if (state.events[item.id]) setState("events", item.id, item);
      break;
    }
    case "preview":
      setState("previews", event.url, event.preview);
      break;
    case "typing":
      setState("typing", event.roomId, event.userIds);
      break;
    case "profile":
      setState("profile", reconcile(event.profile));
      break;
    case "ignored":
      setState("ignored", event.users);
      break;
    case "pushRules":
      setState("pushRules", reconcile(event.rules));
      break;
    case "packs":
      setState("packs", event.scope, event.packs);
      break;
    case "loaded":
      setState("loaded", true);
      break;
    case "notify":
      notifier?.(event);
      break;
    case "rtc":
    case "toDevice":
      rtcListener?.(event);
      break;
    case "status":
      setState("status", event.status);
      break;
    case "mentions":
      setState("mentions", (mentions) => ({
        items: event.reset
          ? event.items
          : [...mentions.items, ...event.items.filter((item) => !mentions.items.some((other) => other.event.id === item.event.id))],
        next: event.next,
        loaded: true,
      }));
      for (const { roomId, event: mention } of event.items) {
        const id = replyId(mention);
        if (!id || state.events[id]) continue;
        const known = state.timelines[roomId]?.events.find((other) => other.id === id);
        if (known) setState("events", id, known);
        else fetchEvent(roomId, id);
      }
      break;
    case "search":
      if (event.generation !== searchGeneration) break;
      setState("search", (search) => ({
        ...search,
        items: event.reset ? event.items : [...search.items, ...event.items],
        next: event.failed ? search.next : event.next,
        count: event.failed ? search.count : event.count,
        failed: event.failed,
        loading: false,
      }));
      break;
    case "accountData": {
      const key = event.roomId ?? "";
      for (const resolve of accountDataWaiters.get(key) ?? []) resolve(event.data);
      accountDataWaiters.delete(key);
      break;
    }
    case "crypto":
      setState("crypto", reconcile(event.status));
      break;
    case "verification":
      setState({ verification: event.verification });
      break;
    case "trust":
      setState("trust", event.trust);
      break;
    case "presence":
      setState("presence", event.presence);
      setState("presenceSupported", event.supported);
      break;
    case "reply": {
      const reply = replies.get(event.id);
      replies.delete(event.id);
      if (event.error === undefined) reply?.resolve(event.value);
      else reply?.reject(failed(event));
      break;
    }
    case "dm":
      directWaiters.get(event.userId)?.(event.roomId);
      directWaiters.delete(event.userId);
      break;
    case "requested": {
      const pending = requests.get(event.id);
      requests.delete(event.id);
      if (event.error === undefined) pending?.resolve(event.result);
      else pending?.reject(failed(event));
      break;
    }
    case "session":
      running = event.session;
      saveSession(event.session);
      break;
    case "signedOut":
      void signedOut(event.soft);
      break;
  }
}

export const onNotify = (listener: typeof notifier) => (notifier = listener);

export const onRtc = (listener: typeof rtcListener) => (rtcListener = listener);

export const watchCall = (roomId: string | undefined) => command({ type: "rtc", roomId });

export function startClient(session: Session) {
  running = session;
  worker = new Worker(new URL("./sync.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<WorkerEvent>) => batch(() => handle(event.data));
  command({ type: "start", session });
}

export function stopClient() {
  worker?.terminate();
  worker = undefined;
  readUpTo.clear();
  fetched.clear();
  replies.clear();
  releasePreviews(() => true);
  setState(reconcile(empty()));
}

export const openRoom = (roomId: string | undefined) => command({ type: "open", roomId });

export const loadOlder = (roomId: string) => command({ type: "older", roomId });

export const loadMembers = (roomId: string) => command({ type: "members", roomId });

const txnId = () => `m${Date.now()}.${Math.random().toString(36).slice(2)}`;

export const sendEvent = (roomId: string, eventType: string, content: Record<string, unknown>) =>
  command({ type: "send", roomId, txnId: txnId(), eventType, content });

export const sendMessage = (roomId: string, content: Record<string, unknown>) =>
  sendEvent(roomId, "m.room.message", content);

export const react = (roomId: string, eventId: string, key: string) =>
  sendEvent(roomId, "m.reaction", { "m.relates_to": { rel_type: "m.annotation", event_id: eventId, key } });

export const redact = (roomId: string, eventId: string) =>
  command({ type: "redact", roomId, txnId: txnId(), eventId });


export function markUnread(roomId: string) {
  readUpTo.delete(roomId);
  command({ type: "markUnread", roomId });
}

const historyGenerations = new Map<string, number>();

const nextHistory = (roomId: string) => {
  const generation = (historyGenerations.get(roomId) ?? 0) + 1;
  historyGenerations.set(roomId, generation);
  return generation;
};

export const loadContext = (roomId: string, eventId: string) => call("context", roomId, eventId);

export function enterHistory(roomId: string, op: HistoryOp) {
  nextHistory(roomId);
  setState("history", roomId, (history) => applyHistory(history, op));
}

export const loadPage = (roomId: string, from: string, dir: "b" | "f") =>
  command({ type: "page", roomId, from, dir, generation: historyGenerations.get(roomId) ?? 0 });

export function leaveHistory(roomId: string) {
  nextHistory(roomId);
  setState("history", roomId, undefined);
}

export const setPinned = (roomId: string, pinned: string[]) => command({ type: "pinEvents", roomId, pinned });

export const loadThread = (roomId: string, rootId: string) => command({ type: "thread", roomId, rootId });

const previewRequests = new Set<string>();

export function loadPreview(url: string) {
  if (previewRequests.has(url)) return;
  previewRequests.add(url);
  command({ type: "preview", url });
}

export function roomRelations(roomId: string, event: TimelineEvent) {
  const events = unwrap(state.timelines[roomId]?.events ?? []);
  const history = unwrap(state.history[roomId]?.events);
  return previewRelations(event, history ? [...history, ...events] : events);
}

export function fetchEvent(roomId: string, eventId: string) {
  if (fetched.has(eventId)) return;
  fetched.add(eventId);
  command({ type: "fetch", roomId, eventId });
}

export function uploadFile(roomId: string, file: File, content: Record<string, unknown> = {}) {
  const id = txnId();
  const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
  if (preview) uploadPreviews.set(id, { roomId, url: preview });
  command({ type: "upload", roomId, txnId: id, file, content });
}

export function sendRemoteFile(roomId: string, file: RemoteFile, preview: string, content: Record<string, unknown> = {}) {
  const id = txnId();
  uploadPreviews.set(id, { roomId, url: preview });
  command({ type: "upload", roomId, txnId: id, file, content });
}

export const cancelUpload = (id: string) => command({ type: "cancel", txnId: id });
export const retrySend = (id: string) => command({ type: "retry", txnId: id });
export const discardSend = (roomId: string, id: string) => command({ type: "discard", roomId, txnId: id });

export const previewFor = (id?: string) => (id ? uploadPreviews.get(id)?.url : undefined);

export function releasePreview(id?: string) {
  const preview = id ? uploadPreviews.get(id) : undefined;
  if (!preview) return;
  URL.revokeObjectURL(preview.url);
  uploadPreviews.delete(id!);
}

function releasePreviews(matches: (preview: { roomId: string; url: string }) => boolean) {
  for (const [id, preview] of uploadPreviews) if (matches(preview)) releasePreview(id);
}

export function markRead(roomId: string, eventId: string) {
  if (!eventId.startsWith("$") || readUpTo.get(roomId) === eventId) return;
  readUpTo.set(roomId, eventId);
  command({ type: "read", roomId, eventId, private: !sendReadReceipts() });
}

export const memberOf = (roomId: string, userId: string): Member =>
  state.members[roomId]?.[userId] ?? {};

export const knownMember = (userId: string): Member =>
  Object.values(state.members).find((members) => members[userId]?.name)?.[userId] ?? {};

export const joinedMembers = (roomId: string) =>
  Object.entries(state.members[roomId] ?? {}).filter(([, member]) => member.membership === "join");

export const fetchAccountData = (roomId?: string) =>
  new Promise<AccountData>((resolve) => {
    const key = roomId ?? "";
    accountDataWaiters.set(key, [...(accountDataWaiters.get(key) ?? []), resolve]);
    command({ type: "accountData", roomId });
  });

export const joinRoom = (roomId: string) => call("membership", roomId, "join");

export const leaveRoom = (roomId: string) => call("membership", roomId, "leave");

export const roomReady = (roomId: string) =>
  new Promise<string>((resolve) =>
    createRoot((dispose) => {
      const done = () => {
        dispose();
        clearTimeout(timer);
        resolve(roomId);
      };
      const timer = setTimeout(done, 15_000);
      createEffect(() => state.rooms[roomId] && !state.rooms[roomId].invite && done());
    }),
  );

export const createRoom = (room: NewRoom) => call("createRoom", room).then(roomReady);

export const joinAddress = (target: string, via: string[] = []) => call("join", target, via).then(roomReady);

export function pinRoom(roomId: string, order: number | undefined) {
  setState("rooms", roomId, "pinned", order);
  command({ type: "pin", roomId, order });
}

export function orderSpaces(changes: { id: string; order: string }[]) {
  batch(() => changes.forEach(({ id, order }) => setState("rooms", id, "spaceOrder", order)));
  return Promise.all(changes.map(({ id, order }) => call("setSpaceOrder", id, order)));
}

let mentionsFrom: string | undefined;

export function loadMentions(more = false) {
  const from = more ? state.mentions.next : undefined;
  if (more && (!from || from === mentionsFrom)) return;
  mentionsFrom = from;
  command({ type: "mentions", from });
}

let searchGeneration = 0;

export function runSearch(query: string, roomId?: string) {
  const trimmed = query.trim();
  searchGeneration++;
  const remote = !!trimmed && (!roomId || state.rooms[roomId]?.encrypted === false);
  setState("search", { query: trimmed, roomId, items: [], next: undefined, count: 0, loading: remote, failed: false });
  if (remote) command({ type: "search", generation: searchGeneration, query: trimmed, roomId });
}

export function searchMore() {
  const { query, roomId, next, loading } = state.search;
  if (!next || loading) return;
  setState("search", { loading: true, failed: false });
  command({ type: "search", generation: searchGeneration, query, roomId, from: next });
}

export function markAllMentionsRead() {
  setState("mentions", "items", (items) => items.map((item) => ({ ...item, read: true })));
  for (const room of Object.values(state.rooms)) {
    const last = state.timelines[room.id]?.events.at(-1);
    if (room.highlights > 0 && last) markRead(room.id, last.id);
  }
}

export const verify = (action: VerificationAction) => command({ type: "verification", action });

export const verifyUser = (userId: string) => command({ type: "verifyUser", userId });

export const answerVerification = (userId: string, flowId: string, accept: boolean) =>
  command({ type: "answerVerification", userId, flowId, accept });

export const verifyDevice = (deviceId: string) => command({ type: "verifyDevice", deviceId });

export const scanQr = (data: Uint8Array) => command({ type: "scanQr", data });

export const settleIdentity = (userId: string, withdraw: boolean) => command({ type: "identity", userId, withdraw });

export const watchTrust = (userIds: string[]) => command({ type: "trust", userIds });

export const watchPresence = (userIds: string[]) => command({ type: "presence", userIds });

export function call<K extends keyof Calls>(name: K, ...args: Parameters<Calls[K]>) {
  return new Promise<unknown>((resolve, reject) => {
    if (!worker) return reject(new Error("Not connected"));
    const id = ++lastCall;
    replies.set(id, { resolve, reject });
    command({ type: "call", id, name, args });
  }) as ReturnType<Calls[K]>;
}

export const openDirect = (userId: string) =>
  new Promise<string | undefined>((resolve) => {
    directWaiters.set(userId, resolve);
    command({ type: "dm", userId });
  });

const request = <T>(message: (id: number) => WorkerCommand) =>
  new Promise<T>((resolve, reject) => {
    const id = ++nextRequest;
    requests.set(id, { resolve: resolve as (result: unknown) => void, reject });
    command(message(id));
  });

export const callApi = <T = unknown>(method: string, path: string, body?: unknown) =>
  request<T>((id) => ({ type: "request", id, method, path, body }));

export const uploadMedia = (file: File) =>
  request<{ url: string; info: Record<string, unknown> }>((id) => ({ type: "media", id, file }));

export const fetchJson = <T = unknown>(url: string) => request<T>((id) => ({ type: "download", id, url }));

async function signedOut(soft: boolean) {
  const current = session();
  stopClient();
  if (!current) return;
  if (current.accessToken !== running?.accessToken) return startClient(current);
  const { homeserver, userId, deviceId } = current;
  if (soft) saveExpired({ homeserver, userId, deviceId });
  saveSession(undefined);
  if (!soft) await Promise.allSettled([clearCache(), clearCryptoStore(current)]);
}

const composers = new Map<string, { announced: number; idle: ReturnType<typeof setTimeout> }>();

export function composing(roomId: string, active: boolean) {
  const current = composers.get(roomId);
  if (current) clearTimeout(current.idle);
  if (!active) {
    composers.delete(roomId);
    if (current?.announced) command({ type: "typing", roomId, typing: false });
    return;
  }
  if (!current) command({ type: "prepare", roomId });
  const announce = sendTyping() && Date.now() - (current?.announced ?? 0) > 20000;
  if (announce) command({ type: "typing", roomId, typing: true });
  composers.set(roomId, {
    announced: announce ? Date.now() : (current?.announced ?? 0),
    idle: setTimeout(() => composing(roomId, false), 5000),
  });
}
