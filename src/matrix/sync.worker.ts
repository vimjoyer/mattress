/// <reference lib="webworker" />
import type { Ruleset } from "./actions";
import { authed, MatrixError, passwordAuth, refreshSession, type Session } from "./api";
import { encryptAttachment } from "./attachments";
import { migrateCache, readCache, readCacheEntries, updateCache, writeCache } from "./cache";
import type { E2ee, ToDevice } from "./crypto";
import { highlights, pushActions } from "./mentions";
import { addStickers, type Content as PackContent } from "./packs";
import { reduce, view, type Intent, type MembershipEvent, type RoomMembership } from "./membership";
import { reactionForSend, replyId } from "./relations";
import { bySpaceOrder, spaceOrderType, validOrder } from "./spaces";
import { callMembers, callMemberType, callRoomType } from "./rtc";
import { applyTimeline } from "./timeline";
import type {
  Calls,
  Emote,
  Failure,
  HistoryOp,
  Member,
  Mention,
  NewRoom,
  Pack,
  Presence,
  RawEvent,
  Receipt,
  RemoteFile,
  Room,
  Snapshot,
  Status,
  Timeline,
  TimelineEvent,
  TimelineOp,
  WorkerCommand,
  WorkerEvent,
} from "./types";

type ReadReceipt = { ts?: number; thread_id?: string };

type Hero = { user_id: string; displayname?: string; avatar_url?: string };

type SyncRoom = {
  name?: string;
  avatar?: string;
  heroes?: Hero[];
  is_dm?: boolean;
  initial?: boolean;
  required_state?: RawEvent[];
  invite_state?: RawEvent[];
  timeline?: RawEvent[];
  prev_batch?: string;
  limited?: boolean;
  bump_stamp?: number;
  joined_count?: number;
  notification_count?: number;
  highlight_count?: number;
  num_live?: number;
};

type SyncResponse = {
  pos: string;
  lists?: Record<string, { count: number }>;
  rooms?: Record<string, SyncRoom>;
  extensions?: {
    account_data?: { global?: RawEvent[]; rooms?: Record<string, RawEvent[]> };
    receipts?: { rooms?: Record<string, RawEvent> };
    typing?: { rooms?: Record<string, RawEvent> };
    e2ee?: E2ee;
    to_device?: ToDevice;
  };
};

type RoomState = {
  state: Map<string, RawEvent>;
  calls: Map<string, RawEvent>;
  heroes: Hero[];
  name?: string;
  avatar?: string;
  dm: boolean;
  bump: number;
  stamped: boolean;
  unread: number;
  highlights: number;
  joined: number;
};

const listState = (userId: string) => [
  ["m.room.create", ""],
  ["m.room.name", ""],
  ["m.room.avatar", ""],
  ["m.room.canonical_alias", ""],
  ["m.room.topic", ""],
  ["m.room.encryption", ""],
  ["m.room.tombstone", ""],
  ["m.room.power_levels", ""],
  ["m.room.member", userId],
  ["m.space.child", "*"],
  [callMemberType, "*"],
];

const roomState = (userId: string) => [
  ...listState(userId),
  ["m.room.member", "$LAZY"],
  ["m.room.history_visibility", ""],
  ["m.room.pinned_events", ""],
  ["im.ponies.room_emotes", "*"],
];

const syncPath = "/_matrix/client/unstable/org.matrix.simplified_msc3575/sync";
const cachedEvents = 60;

let session: Session;
let renewing: Promise<MatrixError | undefined> | undefined;
let openRoom: string | undefined;
let callRoom: string | undefined;
let callTimer: ReturnType<typeof setTimeout> | undefined;
const callExpiries = new Map<string, number>();
let controller: AbortController | undefined;
let profile: Member = {};
let direct: Record<string, string[]> = {};
let directRooms = new Set<string>();
let userPack: Pack | undefined;
let emoteRooms: Record<string, Record<string, unknown>> = {};
const globalPacks = new Map<string, Pack>();
let cacheTimer: ReturnType<typeof setTimeout> | undefined;
let cacheDelay = 2000;
let olm: typeof import("./crypto") | undefined;
let olmReady: Promise<void> = Promise.resolve();
const roomStates = new Map<string, RoomState>();
const rooms = new Map<string, Room>();
const timelines = new Map<string, Timeline>();
const members = new Map<string, Map<string, Member>>();
const receipts = new Map<string, Map<string, Receipt>>();
const lateKeys = new Map<string, Map<string, number>>();
const lateness = 120_000;
const loadingOlder = new Set<string>();
const pins = new Map<string, number>();
const presences = new Map<string, Presence>();
let presenceUsers: string[] = [];
let presenceSupported = true;
let presenceTimer: ReturnType<typeof setTimeout> | undefined;
const memberships = new Map<string, RoomMembership>();
let clock = 0;
let syncing = 0;
const markedUnread = new Set<string>();
let alerts: (() => void)[] | undefined;
const readTargets = new Map<string, { eventId: string; hidden: boolean }>();
const readSending = new Set<string>();
const markedUnreadTypes = new Set(["m.marked_unread", "com.famedly.marked_unread"]);
const accountData = new Map<string, Map<string, Record<string, any>>>();
let syncedOnce: () => void;
const firstSync = new Promise<void>((resolve) => (syncedOnce = resolve));
const uploads = new Map<string, XMLHttpRequest>();
const cancelled = new Set<string>();

const post = (event: WorkerEvent) => postMessage(event);
const encode = encodeURIComponent;
const stateKey = (type: string, key = "") => `${type}\u0000${key}`;
const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;
const cacheKey = (...path: string[]) => [session.userId, session.deviceId, ...path];
const visible = (roomId: string) => ["join", "invite"].includes(view(memberships.get(roomId)));
const ownMembership = (data: SyncRoom) =>
  [...(data.invite_state ?? []), ...(data.required_state ?? []), ...(data.timeline ?? [])].findLast(
    (event) => event.type === "m.room.member" && event.state_key === session.userId,
  )?.content?.membership;

const expired = (error: unknown) => error instanceof MatrixError && error.errcode === "M_UNKNOWN_TOKEN";

function renew() {
  renewing ??= (async () => {
    for (let delay = 1000; ; delay = Math.min(delay * 2, 30000)) {
      try {
        session = await refreshSession(session);
        post({ type: "session", session });
        return undefined;
      } catch (error) {
        if (error instanceof MatrixError && error.status !== 429 && error.status < 500) return error;
        setStatus("offline");
        await sleep((error instanceof MatrixError && error.retryAfterMs) || delay);
      }
    }
  })().finally(() => (renewing = undefined));
  return renewing;
}

const expiring = () => !!session.refreshToken && !!session.expiresAt && session.expiresAt - Date.now() < 30_000;

async function withSession<T>(run: () => Promise<T>): Promise<T> {
  if (expiring()) await renew();
  const used = session.accessToken;
  try {
    return await run();
  } catch (error) {
    if (!expired(error)) throw error;
    if (session.accessToken === used) {
      if (!session.refreshToken) throw error;
      const failure = await renew();
      if (failure) throw expired(failure) ? failure : error;
    }
    return run();
  }
}

const api = <T>(path: string, init: RequestInit = {}) => withSession(() => authed(session)<T>(path, init));

let status: Status | undefined;
let wake = () => {};
let woken = new Promise<void>((resolve) => (wake = resolve));

const setStatus = (next: Status) => {
  if (next === "live" && status !== "live") {
    wake();
    woken = new Promise<void>((resolve) => (wake = resolve));
  }
  status = next;
  post({ type: "status", status: next });
};

const transient = (error: unknown) =>
  error instanceof TypeError || (error instanceof MatrixError && (error.status === 429 || error.status >= 500));

async function retrying<T>(attempt: () => Promise<T>): Promise<T> {
  for (let delay = 1000; ; delay = Math.min(delay * 2, 30000)) {
    try {
      return await attempt();
    } catch (error) {
      if (!transient(error)) throw error;
      const wait = (error instanceof MatrixError && error.retryAfterMs) || delay;
      await Promise.race([sleep(wait), woken]);
    }
  }
}

const normalize = (event: RawEvent): TimelineEvent => ({
  id: event.event_id ?? crypto.randomUUID(),
  txnId: event.unsigned?.transaction_id,
  type: event.type,
  sender: event.sender,
  ts: event.origin_server_ts ?? Date.now(),
  content: event.redacts ? { redacts: event.redacts, ...event.content } : (event.content ?? {}),
  stateKey: event.state_key,
  prev: event.unsigned?.prev_content,
  redacted: event.unsigned?.redacted_because !== undefined || undefined,
  thread: threadSummary(event),
  undecryptable: event.unsigned?.undecryptable,
  replacement: bundledReplacement(event),
});

const bundledReplacement = (event: RawEvent) => {
  const replacement = event.unsigned?.["m.relations"]?.["m.replace"];
  return replacement?.event_id && replacement.content && !replacement.unsigned?.redacted_because && replacement.type !== "m.room.encrypted"
    ? normalize({ ...replacement, unsigned: undefined })
    : undefined;
};

const threadSummary = (event: RawEvent) => {
  const summary = event.unsigned?.["m.relations"]?.["m.thread"];
  return summary
    ? { count: summary.count ?? 0, latest: summary.latest_event ? normalize(summary.latest_event) : undefined }
    : undefined;
};

function cachedTimeline(timeline: Timeline | undefined): Timeline | undefined {
  if (!timeline) return undefined;
  const events = timeline.events.filter((event) => !event.status || durable.has(event.txnId!));
  const trimmed = events.length > cachedEvents;
  return {
    events: events.slice(-cachedEvents).map((event) => event.awaitingSync ? { ...event, awaitingSync: undefined } : event),
    prevBatch: trimmed ? undefined : timeline.prevBatch,
    start: !trimmed && timeline.start,
  };
}

const record = <T>(map: Map<string, T> | undefined) => map && Object.fromEntries(map);

const cached = {
  room: (id: string) => rooms.get(id),
  timeline: (id: string) => cachedTimeline(timelines.get(id)),
  members: (id: string) => record(members.get(id)),
  receipts: (id: string) => record(receipts.get(id)),
};

type Cached = keyof typeof cached;

const kinds = Object.keys(cached) as Cached[];
const dirty = new Map<Cached, Set<string>>();

const mark = (kind: Cached, roomId: string) => dirty.set(kind, (dirty.get(kind) ?? new Set()).add(roomId));

function flushCache() {
  const flushing = [...dirty].flatMap(([kind, ids]) => [...ids].map((id) => [kind, id] as const));
  dirty.clear();
  cacheTimer = undefined;
  void updateCache(
    flushing.map(([kind, id]) => [cacheKey(kind, id), rooms.has(id) ? cached[kind](id) : undefined]),
  ).then(
    () => (cacheDelay = 2000),
    () => {
      cacheDelay = Math.min(cacheDelay * 2, 60000);
      for (const [kind, id] of flushing) mark(kind, id);
    },
  );
}

function touch(kind: Cached, roomId: string) {
  mark(kind, roomId);
  cacheTimer ??= setTimeout(flushCache, cacheDelay);
}

function publish(changed: Room[], removed: string[] = []) {
  for (const room of changed) {
    rooms.set(room.id, room);
    touch("room", room.id);
  }
  for (const id of removed) {
    rooms.delete(id);
    lateKeys.delete(id);
    for (const kind of kinds) touch(kind, id);
  }
  post({ type: "rooms", rooms: changed.filter((room) => visible(room.id)), removed });
  expireCalls();
}

function expireCalls() {
  clearTimeout(callTimer);
  for (const id of callExpiries.keys()) if (!roomStates.has(id)) callExpiries.delete(id);
  if (!callExpiries.size) return;
  const next = Math.min(...callExpiries.values());
  callTimer = setTimeout(
    () => publish([...callExpiries].filter(([, at]) => at <= Date.now()).map(([id]) => buildRoom(id, roomStates.get(id)!))),
    Math.min(Math.max(next - Date.now(), 0) + 1000, 2 ** 31 - 1),
  );
}

function refresh(roomId: string) {
  const state = roomStates.get(roomId);
  if (state && rooms.has(roomId)) publish([buildRoom(roomId, state)]);
}

function track(roomId: string, event: MembershipEvent) {
  const { room, action } = reduce(memberships.get(roomId), event);
  memberships.set(roomId, room);
  return action;
}

function update(roomId: string, event: MembershipEvent) {
  const action = track(roomId, event);
  const state = roomStates.get(roomId);
  const cached = rooms.get(roomId);
  const invite = view(memberships.get(roomId)) === "invite";
  const room = action === "show" && (state ? buildRoom(roomId, state) : cached && { ...cached, invite });
  if (room) publish([room]);
  if (action === "hide") post({ type: "rooms", rooms: [], removed: [roomId] });
  if (action === "delete") publish([], [roomId]);
}

function applyOp(roomId: string, op: TimelineOp) {
  timelines.set(roomId, applyTimeline(timelines.get(roomId), op));
  post({ type: "timeline", roomId, op });
  touch("timeline", roomId);
}

function updateMembers(roomId: string, events: RawEvent[]) {
  const map = members.get(roomId) ?? new Map<string, Member>();
  const changed: Record<string, Member> = {};
  for (const event of events) {
    if (event.type !== "m.room.member" || !event.state_key) continue;
    const known = map.get(event.state_key);
    const membership: string | undefined = event.content?.membership ?? known?.membership;
    const member: Member =
      membership === "leave" || membership === "ban"
        ? { ...known, membership }
        : { name: event.content?.displayname, avatar: event.content?.avatar_url, membership };
    if (!known || known.name !== member.name || known.avatar !== member.avatar || known.membership !== membership)
      changed[event.state_key] = member;
  }
  if (!Object.keys(changed).length) return;
  for (const [userId, member] of Object.entries(changed)) map.set(userId, member);
  members.set(roomId, map);
  post({ type: "members", roomId, members: changed });
  touch("members", roomId);
}

function fillMembers(roomId: string, events: RawEvent[]) {
  const known = members.get(roomId);
  const latest = new Map<string, RawEvent>();
  for (const event of events) {
    if (event.type !== "m.room.member" || !event.state_key || known?.has(event.state_key)) continue;
    const seen = latest.get(event.state_key);
    if (!seen || (event.origin_server_ts ?? 0) > (seen.origin_server_ts ?? 0)) latest.set(event.state_key, event);
  }
  updateMembers(
    roomId,
    [...latest.values()].map((event) => ({ ...event, content: { ...event.content, membership: undefined } })),
  );
}

const senderLookups = new Set<string>();

async function loadSenders(roomId: string, events: { sender: string }[]) {
  const known = members.get(roomId);
  const missing = [...new Set(events.map((event) => event.sender))].filter(
    (userId) => !known?.has(userId) && !senderLookups.has(`${roomId} ${userId}`),
  );
  for (const userId of missing) senderLookups.add(`${roomId} ${userId}`);
  for (let index = 0; index < missing.length; index += 8) {
    const found = await Promise.all(
      missing.slice(index, index + 8).map((userId) =>
        api<Profile>(`/_matrix/client/v3/rooms/${encode(roomId)}/state/m.room.member/${encode(userId)}`).then(
          (profile) => memberEvent(userId, profile),
          () => undefined,
        ),
      ),
    );
    updateMembers(roomId, found.filter((event) => event !== undefined));
  }
}

function later(roomId: string, next: Receipt, current: Receipt | undefined) {
  if (!current) return true;
  const [from, to] = [position(roomId, current.eventId), position(roomId, next.eventId)];
  return from === to ? next.ts >= current.ts : to > from;
}

function setReceipts(roomId: string, incoming: [string, Receipt][]) {
  const map = receipts.get(roomId) ?? new Map<string, Receipt>();
  receipts.set(roomId, map);
  const latest = incoming.reduce(
    (latest, [userId, receipt]) => (later(roomId, receipt, latest.get(userId)) ? latest.set(userId, receipt) : latest),
    new Map<string, Receipt>(),
  );
  const changed = [...latest].filter(([userId, receipt]) => later(roomId, receipt, map.get(userId)));
  if (!changed.length) return;
  for (const [userId, receipt] of changed) map.set(userId, receipt);
  post({ type: "receipts", roomId, receipts: Object.fromEntries(changed) });
  touch("receipts", roomId);
  if (changed.some(([userId]) => userId === session.userId)) refresh(roomId);
}

function applyReceipts(rooms: Record<string, RawEvent>) {
  for (const [roomId, event] of Object.entries(rooms)) {
    const content = (event.content ?? {}) as Record<string, Record<string, Record<string, ReadReceipt>>>;
    const incoming = Object.entries(content).flatMap(([eventId, types]) =>
      Object.entries({ ...types["m.read"], ...types["m.read.private"] })
        .filter(([, receipt]) => !receipt.thread_id || receipt.thread_id === "main")
        .map(([userId, receipt]): [string, Receipt] => [userId, { eventId, ts: receipt.ts ?? 0 }]),
    );
    setReceipts(roomId, incoming);
  }
}

function applyTyping(rooms: Record<string, RawEvent>) {
  for (const [roomId, event] of Object.entries(rooms)) {
    const userIds = (event.content?.user_ids ?? []) as string[];
    post({ type: "typing", roomId, userIds: userIds.filter((id) => id !== session.userId) });
  }
}

function powerOf(room: RoomState) {
  const levels = room.state.get(stateKey("m.room.power_levels"))?.content;
  const create = room.state.get(stateKey("m.room.create"));
  if (!levels && !create) return undefined;
  const creators =
    Number(create?.content?.room_version) >= 12
      ? [create!.sender, ...(create!.content.additional_creators ?? [])].map((id: string) => [id, Infinity])
      : [];
  return {
    users: { ...(levels?.users ?? (create ? { [create.sender]: 100 } : {})), ...Object.fromEntries(creators) },
    usersDefault: levels?.users_default ?? 0,
    events: levels?.events ?? {},
    eventsDefault: levels?.events_default ?? 0,
    redact: levels?.redact ?? 50,
    stateDefault: levels?.state_default ?? (levels ? 50 : 0),
    notifications: levels?.notifications,
  };
}

function buildRoom(id: string, room: RoomState): Room {
  const highlights = room.highlights + hiddenMentions(id, room);
  const content = (type: string, key = "") => room.state.get(stateKey(type, key))?.content;
  const others = room.heroes.filter((hero) => hero.user_id !== session.userId);
  const invite = view(memberships.get(id)) === "invite";
  const inviter = invite ? room.state.get(stateKey("m.room.member", session.userId))?.sender : undefined;
  const inviterName = inviter
    ? room.state.get(stateKey("m.room.member", inviter))?.content?.displayname || localpart(inviter)
    : undefined;
  const heroNames = others.map((hero) => hero.displayname || localpart(hero.user_id));
  const children = [...room.state.values()]
    .filter((event) => event.type === "m.space.child" && event.content?.via?.length)
    .toSorted(bySpaceOrder)
    .map((event) => event.state_key!);
  const call = callMembers([...room.calls.values()], Date.now(), (userId) =>
    ["leave", "ban"].includes(members.get(id)?.get(userId)?.membership ?? ""),
  );
  if (call.expires) callExpiries.set(id, call.expires);
  else callExpiries.delete(id);
  return {
    id,
    name:
      room.name ||
      content("m.room.name")?.name ||
      content("m.room.canonical_alias")?.alias ||
      heroNames.join(", ") ||
      inviterName ||
      "Empty room",
    avatar:
      content("m.room.avatar")?.url ||
      (content("m.room.name")?.name || content("m.room.canonical_alias")?.alias ? undefined : room.avatar) ||
      ((room.dm || directRooms.has(id)) && others.length === 1 ? others[0]!.avatar_url : undefined),
    topic: content("m.room.topic")?.topic,
    power: powerOf(room),
    alias: content("m.room.canonical_alias")?.alias,
    pinnedEvents: content("m.room.pinned_events")?.pinned,
    replacement: content("m.room.tombstone")?.replacement_room,
    predecessor: content("m.room.create")?.predecessor?.room_id,
    invite,
    dm: room.dm || directRooms.has(id),
    dmUser: (room.dm || directRooms.has(id)) && others.length === 1 ? others[0]!.user_id : undefined,
    pinned: pins.get(id),
    spaceOrder: validOrder(accountData.get(id)?.get(spaceOrderType)?.order),
    space: content("m.room.create")?.type === "m.space",
    voice: content("m.room.create")?.type === callRoomType,
    call: call.users.length ? call.users : undefined,
    encrypted: content("m.room.encryption") !== undefined,
    children,
    unread: Math.max(room.unread, highlights, markedUnread.has(id) ? 1 : 0),
    highlights,
    bump: room.bump,
    joined: room.joined,
  };
}

function applyRoom(id: string, data: SyncRoom): Room | undefined {
  const room: RoomState = (!data.initial && roomStates.get(id)) || {
    state: new Map(),
    calls: new Map(),
    heroes: [],
    dm: false,
    bump: 0,
    stamped: false,
    unread: 0,
    highlights: 0,
    joined: 0,
  };
  roomStates.set(id, room);
  const timeline = data.timeline ?? [];
  const stateEvents = [
    ...(data.invite_state ?? []),
    ...(data.required_state ?? []),
    ...timeline.filter((event) => event.state_key !== undefined),
  ];
  for (const event of stateEvents) {
    if (event.type === callMemberType) room.calls.set(event.state_key!, event);
    else room.state.set(stateKey(event.type, event.state_key), event);
  }
  if (data.heroes) room.heroes = data.heroes;
  if (data.name !== undefined) room.name = data.name;
  if (data.avatar !== undefined) room.avatar = data.avatar;
  if (data.is_dm !== undefined) room.dm = data.is_dm;
  if (data.bump_stamp !== undefined) Object.assign(room, { bump: data.bump_stamp, stamped: true });
  else if (!room.stamped) room.bump = Math.max(room.bump, ...timeline.map((event) => event.origin_server_ts ?? 0));
  if (data.notification_count !== undefined) room.unread = data.notification_count;
  if (data.highlight_count !== undefined) room.highlights = data.highlight_count;
  if (data.joined_count !== undefined) room.joined = data.joined_count;

  const membership = room.state.get(stateKey("m.room.member", session.userId))?.content?.membership;
  if (membership === "leave" || membership === "ban") return undefined;

  updateMembers(id, stateEvents);
  if (data.heroes)
    updateMembers(
      id,
      data.heroes.map((hero) => memberEvent(hero.user_id, { ...hero, membership: "join" })),
    );
  if (data.limited) rosters.delete(id);

  const loaded = timelines.get(id);
  const known = new Set(loaded?.events.map((event) => event.id));
  const invited = view(memberships.get(id)) === "invite";
  if (timeline.length && !invited) {
    const events = timeline.map(normalize);
    const contiguous = loaded && (known.has(events[0]!.id) || (!data.limited && !data.initial));
    applyOp(id, contiguous ? { mode: "tail", events } : { mode: "reset", events, prevBatch: data.prev_batch });
  }

  const live = timeline.slice(Math.max(0, timeline.length - (data.num_live ?? (data.initial ? 0 : timeline.length))));
  const arrived = live.filter((event) => !known.has(event.event_id!));
  if (!invited && arrived.length) alert(() => notify(id, arrived));
  if (id === callRoom) {
    const events = [...(data.initial ? [] : (data.required_state ?? [])), ...live];
    if (events.length) post({ type: "rtc", roomId: id, events: events.map((event) => ({ ...event, room_id: id })) });
  }
  const built = buildRoom(id, room);
  if (stateEvents.some((event) => event.type === packType)) postRoomPacks(id, room, built.name);
  return built;
}

const packType = "im.ponies.room_emotes";

function toPack(id: string, content: Record<string, any>, fallbackName: string): Pack {
  const packUsage: string[] | undefined = content.pack?.usage;
  const images: Record<string, any> = content.images ?? content.emoticons ?? {};
  const order: unknown[] = Array.isArray(content.pack?.["mattress.order"]) ? content.pack["mattress.order"] : [];
  const rank = (shortcode: string) => (order.includes(shortcode) ? order.indexOf(shortcode) : order.length);
  const emotes = Object.entries(images)
    .filter(([, image]) => typeof image?.url === "string")
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([shortcode, image]): Emote => {
      const usage: string[] = image.usage ?? packUsage ?? [];
      const known = (["emoticon", "sticker"] as const).filter((kind) => usage.includes(kind));
      return {
        shortcode: shortcode.replace(/^:|:$/g, ""),
        url: image.url,
        label: image.body,
        usage: known.length ? known : ["emoticon", "sticker"],
        info: image.info,
      };
    });
  return {
    id,
    name: content.pack?.display_name || fallbackName,
    avatar: content.pack?.avatar_url ?? emotes[0]?.url,
    emotes,
  };
}

const postGlobalPacks = () =>
  post({ type: "packs", scope: "", packs: [...(userPack ? [userPack] : []), ...globalPacks.values()] });

function postRoomPacks(roomId: string, room: RoomState, name: string) {
  const packs = [...room.state.values()]
    .filter((event) => event.type === packType)
    .map((event) => toPack(`${roomId}/${event.state_key}`, event.content ?? {}, event.state_key || name));
  post({ type: "packs", scope: roomId, packs });
  const keys = Object.keys(emoteRooms[roomId] ?? {});
  if (!keys.length) return;
  for (const key of keys) {
    const pack = packs.find((candidate) => candidate.id === `${roomId}/${key}`);
    if (pack) globalPacks.set(pack.id, pack);
  }
  postGlobalPacks();
}

async function loadGlobalPacks(next: Record<string, Record<string, unknown>>) {
  emoteRooms = next;
  const wanted = Object.entries(next).flatMap(([roomId, keys]) =>
    Object.keys(keys ?? {}).map((key) => ({ roomId, key, id: `${roomId}/${key}` })),
  );
  const loaded = await Promise.all(
    wanted.map(async ({ roomId, key, id }) => {
      const local = roomStates.get(roomId)?.state.get(stateKey(packType, key))?.content;
      const content =
        local ??
        (await api<Record<string, any>>(`/_matrix/client/v3/rooms/${encode(roomId)}/state/${packType}/${encode(key)}`).catch(
          () => undefined,
        ));
      return content ? toPack(id, content, rooms.get(roomId)?.name ?? key) : undefined;
    }),
  );
  if (emoteRooms !== next) return;
  globalPacks.clear();
  for (const pack of loaded) if (pack) globalPacks.set(pack.id, pack);
  postGlobalPacks();
}

function applyUserPacks(events: RawEvent[]) {
  const user = events.findLast((event) => event.type === "im.ponies.user_emotes")?.content;
  const enabled = events.findLast((event) => event.type === "im.ponies.emote_rooms")?.content;
  if (user) userPack = toPack("user", user, "Personal");
  if (enabled) void loadGlobalPacks(enabled.rooms ?? {});
  else if (user) postGlobalPacks();
}

async function uploadOnly(id: number, file: File) {
  try {
    const [size, { content_uri }] = await Promise.all([
      file.type.startsWith("image/") ? dimensions(file) : {},
      api<{ content_uri: string }>(`/_matrix/media/v3/upload?${new URLSearchParams({ filename: file.name })}`, {
        method: "POST",
        body: file,
        headers: { "Content-Type": file.type || "application/octet-stream" },
      }),
    ]);
    post({ type: "requested", id, result: { url: content_uri, info: { mimetype: file.type || undefined, size: file.size, ...size } } });
  } catch (error) {
    post({ type: "requested", id, ...failure(error, "Upload failed") });
  }
}

function applyIgnored(events: RawEvent[]) {
  const content = events.findLast((event) => event.type === "m.ignored_user_list")?.content;
  if (content) post({ type: "ignored", users: Object.keys(content.ignored_users ?? {}) });
}

function applyDirect(events: RawEvent[]) {
  const content = events.findLast((event) => event.type === "m.direct")?.content;
  if (!content) return false;
  direct = content as Record<string, string[]>;
  directRooms = new Set(Object.values(direct).flat());
  return true;
}

const pushRules = () => accountData.get("")?.get("m.push_rules")?.global as Partial<Ruleset> | undefined;

function applyPushRules(events: RawEvent[]) {
  if (events.some((event) => event.type === "m.push_rules")) post({ type: "pushRules", rules: pushRules() ?? {} });
}

function applyRoomAccountData(accountData: Record<string, RawEvent[]>) {
  const tagged: string[] = [];
  for (const [id, events] of Object.entries(accountData)) {
    const tags = events.findLast((event) => event.type === "m.tag")?.content?.tags;
    const marked = events.findLast((event) => markedUnreadTypes.has(event.type))?.content;
    const ordered = events.some((event) => event.type === spaceOrderType);
    if (!tags && !marked && !ordered) continue;
    if (tags) {
      const favourite = tags["m.favourite"];
      if (favourite) pins.set(id, typeof favourite.order === "number" ? favourite.order : 0.5);
      else pins.delete(id);
    }
    if (marked?.unread) markedUnread.add(id);
    else if (marked) markedUnread.delete(id);
    tagged.push(id);
  }
  return tagged;
}

function storeAccountData(roomId: string, events: RawEvent[]) {
  if (!events.length) return;
  const map = accountData.get(roomId) ?? new Map<string, Record<string, any>>();
  for (const event of events) map.set(event.type, event.content);
  accountData.set(roomId, map);
}

async function decryptSync(response: SyncResponse) {
  if (!olm) return;
  const toDevice = await olm.receiveSync(response.extensions?.e2ee, response.extensions?.to_device);
  if (callRoom && toDevice.length) post({ type: "toDevice", events: toDevice });
  olm.receiveAccountData(response.extensions?.account_data?.global ?? []);
  for (const [id, data] of Object.entries(response.rooms ?? {})) {
    if (data.limited || data.timeline?.some((event) => event.type === "m.room.member")) olm.membersChanged(id);
    if (data.timeline) data.timeline = await olm.decryptAll(id, data.timeline);
    if (data.timeline) await olm.receiveRoomEvents(id, data.timeline, data.initial);
  }
}

const toRaw = (event: TimelineEvent): RawEvent => ({
  event_id: event.id,
  type: event.type,
  sender: event.sender,
  origin_server_ts: event.ts,
  content: event.content,
  unsigned: { transaction_id: event.txnId },
});

async function retryDecryption(roomId: string, sessions?: Set<string>) {
  const pending = (timelines.get(roomId)?.events ?? []).filter(
    (event) => event.type === "m.room.encrypted" && (!sessions || sessions.has(event.content.session_id)),
  );
  if (!olm || !pending.length) return;
  const before = new Map(pending.map((event) => [event.id, event.undecryptable]));
  const decrypted = (await olm.decryptAll(roomId, pending.map(toRaw))).filter(
    (event) =>
      timelines.get(roomId)?.events.some((item) => item.id === event.event_id && item.type === "m.room.encrypted") &&
      (event.type !== "m.room.encrypted" || event.unsigned?.undecryptable !== before.get(event.event_id!)),
  );
  if (!decrypted.length) return;
  applyOp(roomId, { mode: "append", events: decrypted.map(normalize) });
  refresh(roomId);
  void olm.receiveRoomEvents(roomId, decrypted.filter((event) => event.type !== "m.room.encrypted"));
  const waiting = lateKeys.get(roomId);
  const late = decrypted.filter(
    (event) => event.type !== "m.room.encrypted" && Date.now() - (waiting?.get(event.event_id!) ?? 0) < lateness,
  );
  for (const event of late) waiting?.delete(event.event_id!);
  if (late.length) alert(() => notify(roomId, late));
}

async function retryStrays(roomId: string, sessions?: Set<string>) {
  const known = strays.get(roomId);
  const pending = [...(known?.values() ?? [])].filter(
    (event) => !sessions || sessions.has(event.content?.session_id),
  );
  if (!olm || !known || !pending.length) return;
  const changed = (await olm.decryptAll(roomId, pending)).filter((event) => {
    const id = event.event_id!;
    const previous = known.get(id)?.unsigned?.undecryptable;
    if (event.type === "m.room.encrypted") known.set(id, event);
    else known.delete(id);
    return event.type !== "m.room.encrypted" || event.unsigned?.undecryptable !== previous;
  });
  if (changed.length) post({ type: "decrypted", roomId, events: changed.map(normalize) });
}

async function loadOlm() {
  try {
    const module = await import("./crypto");
    await module.start(session, api, {
      waitingForKey: (roomId, sessionId) =>
        roomId === openRoom && !!timelines.get(roomId)?.events.some(
          (event) => event.type === "m.room.encrypted" && event.content.session_id === sessionId,
        ),
      keys: (roomId, sessions) => {
        void retryDecryption(roomId, sessions);
        void retryStrays(roomId, sessions);
      },
      status: (status) => post({ type: "crypto", status }),
      verification: (verification) => post({ type: "verification", verification }),
      trust: (trust) => post({ type: "trust", trust }),
      roomMessage: async (roomId, type, content, txnId) => {
        const [sentType, body] = await encryptFor(roomId, type, content);
        return api(`/_matrix/client/v3/rooms/${encode(roomId)}/send/${encode(sentType)}/${encode(txnId)}`, {
          method: "PUT",
          body: JSON.stringify(body),
        });
      },
    });
    olm = module;
    for (const roomId of timelines.keys()) void retryDecryption(roomId);
  } catch (error) {
    console.error("Encryption is unavailable", error);
  }
}

function handleSync(response: SyncResponse, seen: Set<string>) {
  const changed: string[] = [];
  const removed: string[] = [];
  storeAccountData("", response.extensions?.account_data?.global ?? []);
  for (const [id, events] of Object.entries(response.extensions?.account_data?.rooms ?? {})) {
    storeAccountData(id, events);
  }
  const tagged = applyRoomAccountData(response.extensions?.account_data?.rooms ?? {});
  applyUserPacks(response.extensions?.account_data?.global ?? []);
  applyIgnored(response.extensions?.account_data?.global ?? []);
  applyPushRules(response.extensions?.account_data?.global ?? []);
  const direct = applyDirect(response.extensions?.account_data?.global ?? []);
  for (const [id, data] of Object.entries(response.rooms ?? {})) {
    seen.add(id);
    const action = track(id, { type: "synced", sync: syncing, membership: ownMembership(data) });
    const room = applyRoom(id, data);
    if (!room) roomStates.delete(id);
    if (action === "show" && room) changed.push(id);
    if (action === "delete") removed.push(id);
  }
  for (const id of direct ? rooms.keys() : tagged) {
    const state = roomStates.get(id);
    if (state && rooms.has(id) && !response.rooms?.[id]) changed.push(id);
  }
  applyReceipts(response.extensions?.receipts?.rooms ?? {});
  const decided = alerts ?? [];
  alerts = undefined;
  for (const decide of decided) decide();
  applyTyping(response.extensions?.typing?.rooms ?? {});
  if (changed.length || removed.length) publish(changed.map((id) => buildRoom(id, roomStates.get(id)!)), removed);
  if (openRoom && response.rooms?.[openRoom]) void loadSenders(openRoom, timelines.get(openRoom)?.events ?? []);
}

function pruneUnseen(seen: Set<string>) {
  for (const id of roomStates.keys()) if (!seen.has(id)) roomStates.delete(id);
  const removed = [...rooms.keys()].filter(
    (id) => !seen.has(id) && track(id, { type: "gone", sync: syncing }) === "delete",
  );
  for (const id of removed) timelines.delete(id);
  if (removed.length) publish([], removed);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function syncLoop() {
  let pos: string | undefined;
  let range = 19;
  let backoff = 1000;
  let fresh = true;
  let pruned = false;
  let failures = 0;
  let listed = 0;
  const seen = new Set<string>();
  const restart = () => {
    pos = undefined;
    fresh = true;
    pruned = false;
    seen.clear();
    rosters.clear();
    void olm?.resync().catch(() => {});
  };
  setStatus("connecting");
  await olmReady;
  void olm?.resync().catch(() => {});

  while (true) {
    controller = new AbortController();
    const body = {
      conn_id: "mattress",
      lists: { all: { ranges: [[0, range]], timeline_limit: 1, required_state: listState(session.userId) } },
      room_subscriptions: {
        ...(callRoom && { [callRoom]: { timeline_limit: 1, required_state: roomState(session.userId) } }),
        ...(openRoom && { [openRoom]: { timeline_limit: 30, required_state: roomState(session.userId) } }),
      },
      extensions: {
        account_data: { enabled: true, lists: ["*"], rooms: ["*"] },
        receipts: { enabled: true, lists: ["all"], rooms: ["*"] },
        typing: { enabled: true, lists: ["all"], rooms: ["*"] },
        ...olm?.extensions(),
      },
    };
    const query = new URLSearchParams({ timeout: fresh || !pos ? "0" : "30000" });
    if (pos) query.set("pos", pos);
    syncing = ++clock;
    try {
      const response = await api<SyncResponse>(`${syncPath}?${query}`, {
        method: "POST",
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const tolerate = (error: unknown) => {
        if (++failures < 3) throw error;
        console.error(error);
      };
      alerts ??= [];
      await decryptSync(response).catch(tolerate);
      try {
        handleSync(response, seen);
      } catch (error) {
        tolerate(error);
      }
      failures = 0;
      pos = response.pos;
      syncedOnce();
      setStatus("live");
      backoff = 1000;
      const count = response.lists?.all?.count ?? listed;
      const dropped = pruned && count < listed;
      listed = count;
      if (dropped) {
        restart();
        continue;
      }
      fresh = range < count - 1;
      if (fresh) range = Math.min(count - 1, (range + 1) * 4 - 1);
      else if (!pruned) {
        pruned = true;
        pruneUnseen(seen);
        post({ type: "loaded" });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        fresh = true;
        continue;
      }
      if (expired(error)) {
        post({ type: "signedOut", soft: (error as MatrixError).softLogout });
        return;
      }
      if (error instanceof MatrixError && error.errcode === "M_UNKNOWN_POS") {
        restart();
        continue;
      }
      setStatus("offline");
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 30000);
    }
  }
}

const strays = new Map<string, Map<string, RawEvent>>();

async function decrypted(roomId: string, events: RawEvent[]) {
  await olmReady;
  if (!olm) return events;
  const result = await olm.decryptAll(roomId, events);
  const failed = result.filter((event) => event.type === "m.room.encrypted" && event.event_id);
  if (failed.length) {
    const known = strays.get(roomId) ?? new Map<string, RawEvent>();
    for (const event of failed) known.set(event.event_id!, event);
    strays.set(roomId, known);
  }
  return result;
}

async function messages(roomId: string, from: string | undefined, dir: "b" | "f") {
  const query = new URLSearchParams({ dir, limit: "50", filter: JSON.stringify({ lazy_load_members: true }) });
  if (from) query.set("from", from);
  const response = await api<{ chunk: RawEvent[]; state?: RawEvent[]; end?: string }>(
    `/_matrix/client/v3/rooms/${encode(roomId)}/messages?${query}`,
  );
  fillMembers(roomId, [...(response.state ?? []), ...response.chunk]);
  void loadSenders(roomId, response.chunk);
  const chunk = await decrypted(roomId, response.chunk);
  void olm?.receiveRoomEvents(roomId, chunk, true);
  return { ...response, chunk };
}

async function pageThrough(roomId: string, from: string | undefined, dir: "b" | "f") {
  for (let cursor = from, attempt = 0; ; attempt++) {
    const response = await messages(roomId, cursor, dir);
    const end = response.end === cursor ? undefined : response.end;
    if (response.chunk.length || !end || attempt === 4) return { ...response, end };
    cursor = end;
  }
}

async function loadOlder(roomId: string) {
  const timeline = timelines.get(roomId);
  if (timeline?.start || loadingOlder.has(roomId)) return;
  loadingOlder.add(roomId);
  try {
    const from = timeline?.prevBatch;
    const before = new Set(timeline?.events.map((event) => event.id));
    const response = await pageThrough(roomId, from, "b");
    const events = response.chunk.map(normalize).reverse();
    const prevBatch = response.end ?? null;
    const current = timelines.get(roomId);
    if (from) {
      if (current?.prevBatch === from) applyOp(roomId, { mode: "prepend", events, prevBatch });
      return;
    }
    const fetched = new Set(events.map((event) => event.id));
    const arrived = (current?.events ?? []).filter(
      (event) => !event.status && !before.has(event.id) && !fetched.has(event.id),
    );
    applyOp(roomId, { mode: "reset", events: [...events, ...arrived], prevBatch });
  } finally {
    loadingOlder.delete(roomId);
  }
}

const paging = new Set<string>();

async function loadContext(roomId: string, eventId: string): Promise<HistoryOp> {
  const query = new URLSearchParams({ limit: "40", filter: JSON.stringify({ lazy_load_members: true }) });
  const response = await api<{
    event: RawEvent;
    events_before?: RawEvent[];
    events_after?: RawEvent[];
    state?: RawEvent[];
    start?: string;
    end?: string;
  }>(`/_matrix/client/v3/rooms/${encode(roomId)}/context/${encode(eventId)}?${query}`);
  const raw = [...(response.events_before ?? []).reverse(), response.event, ...(response.events_after ?? [])];
  fillMembers(roomId, [...(response.state ?? []), ...raw]);
  void loadSenders(roomId, raw);
  const events = await decrypted(roomId, raw);
  return {
    mode: "reset",
    events: events.map(normalize),
    before: response.start ?? null,
    after: response.events_after?.length ? response.end : null,
  };
}

async function page(roomId: string, from: string, dir: "b" | "f", generation: number) {
  const key = `${roomId} ${dir} ${from} ${generation}`;
  if (paging.has(key)) return;
  paging.add(key);
  try {
    const response = await pageThrough(roomId, from, dir);
    const events = response.chunk.map(normalize);
    const done = !response.end;
    post({
      type: "history",
      roomId,
      generation,
      op:
        dir === "b"
          ? { mode: "prepend", events: events.reverse(), before: done ? null : response.end }
          : { mode: "append", events, after: done ? null : response.end },
    });
  } finally {
    paging.delete(key);
  }
}

async function pinEvents(roomId: string, pinned: string[]) {
  const state = roomStates.get(roomId);
  const key = stateKey("m.room.pinned_events");
  const previous = state?.state.get(key);
  const show = (event: RawEvent | undefined) => {
    if (!state) return;
    if (event) state.state.set(key, event);
    else state.state.delete(key);
    refresh(roomId);
  };
  show({ type: "m.room.pinned_events", sender: session.userId, state_key: "", content: { pinned } });
  await api(`/_matrix/client/v3/rooms/${encode(roomId)}/state/m.room.pinned_events`, {
    method: "PUT",
    body: JSON.stringify({ pinned }),
  }).catch(() => show(previous));
}

async function loadRelations(roomId: string, rootId: string, relation: "m.thread" | "m.replace") {
  const seen = new Set<string>();
  const chunk: RawEvent[] = [];
  let from: string | undefined;
  do {
    const query = new URLSearchParams({ limit: "100", dir: "b" });
    if (from) {
      seen.add(from);
      query.set("from", from);
    }
    const response = await api<{ chunk: RawEvent[]; next_batch?: string }>(
      `/_matrix/client/v1/rooms/${encode(roomId)}/relations/${encode(rootId)}/${relation}?${query}`,
    );
    chunk.push(...response.chunk);
    from = response.next_batch;
  } while (from && !seen.has(from));
  return chunk;
}

async function loadThread(roomId: string, rootId: string) {
  const chunk = await loadRelations(roomId, rootId, "m.thread");
  fillMembers(roomId, chunk);
  void loadSenders(roomId, chunk);
  const events = await decrypted(roomId, chunk);
  post({ type: "thread", roomId, rootId, events: events.map(normalize).reverse() });
}

const previews = new Map<string, Promise<void>>();

function loadPreview(url: string) {
  if (previews.has(url)) return;
  const query = new URLSearchParams({ url });
  const result = api<Record<string, any>>(`/_matrix/client/v1/media/preview_url?${query}`)
    .then((data) =>
      post({
        type: "preview",
        url,
        preview: {
          title: data["og:title"],
          description: data["og:description"],
          site: data["og:site_name"],
          image: data["og:image"],
          width: data["og:image:width"],
          height: data["og:image:height"],
        },
      }),
    )
    .catch(() => post({ type: "preview", url, preview: null }));
  previews.set(url, result);
}

const roomEncryption = (roomId: string) => {
  const state = roomStates.get(roomId)?.state;
  return {
    encryption: state?.get(stateKey("m.room.encryption"))?.content ?? {},
    visibility: state?.get(stateKey("m.room.history_visibility"))?.content?.history_visibility,
  };
};

const encryptionChecks = new Map<string, Promise<Record<string, unknown> | undefined>>();

function encryptionOf(roomId: string) {
  const known = roomStates.get(roomId)?.state.get(stateKey("m.room.encryption"))?.content;
  if (known) return Promise.resolve(known as Record<string, unknown>);
  const pending = encryptionChecks.get(roomId);
  if (pending) return pending;
  const check = api<Record<string, unknown>>(`/_matrix/client/v3/rooms/${encode(roomId)}/state/m.room.encryption/`).then(
    (content) => content,
    (error) => {
      if (error instanceof MatrixError && error.status === 404 && !rooms.get(roomId)?.encrypted) return undefined;
      encryptionChecks.delete(roomId);
      throw error;
    },
  );
  encryptionChecks.set(roomId, check);
  return check;
}

async function encryptFor(
  roomId: string,
  type: string,
  content: Record<string, unknown>,
): Promise<[string, Record<string, unknown>]> {
  if (type === "m.reaction") return reactionForSend(content);
  const encryption = await encryptionOf(roomId);
  if (!encryption) return [type, content];
  await olmReady;
  if (!olm) throw new Error("Encryption is unavailable");
  return ["m.room.encrypted", await olm.encrypt(roomId, type, content, { ...roomEncryption(roomId), encryption })];
}

async function prepareEncryption(roomId: string) {
  const encryption = await encryptionOf(roomId);
  if (!encryption) return;
  await olmReady;
  await olm?.prepare(roomId, { ...roomEncryption(roomId), encryption });
}

const setTyping = (roomId: string, typing: boolean) =>
  api(`/_matrix/client/v3/rooms/${encode(roomId)}/typing/${encode(session.userId)}`, {
    method: "PUT",
    body: JSON.stringify(typing ? { typing, timeout: 30000 } : { typing }),
  });

const sendQueues = new Map<string, Promise<unknown>>();
const retries = new Map<string, () => void>();
const durable = new Set<string>();
const unordered = new Set(["m.reaction", "m.room.redaction"]);
const deliveries = new Map<string, Promise<{ event_id: string }>>();
const deliveredId = async (roomId: string, id: string) =>
  (await deliveries.get(id))?.event_id ?? timelines.get(roomId)?.events.find((event) => event.txnId === id)?.id ?? id;

function queued<T>(roomId: string, task: () => Promise<T>) {
  const run = (sendQueues.get(roomId) ?? Promise.resolve()).catch(() => {}).then(task);
  sendQueues.set(roomId, run);
  return run;
}

function settle(roomId: string, txnId: string, change: Partial<TimelineEvent>) {
  const events = timelines.get(roomId)?.events ?? [];
  const echo = events.find((event) => event.txnId === txnId && event.status);
  if (!echo) return;
  const delivered = change.id ? events.find((event) => event.id === change.id) : undefined;
  const awaitingSync = !!change.id && !delivered;
  applyOp(roomId, { mode: "append", events: [{ ...echo, ...delivered, ...change, txnId, awaitingSync }] });
}

const putEvent = async (roomId: string, txnId: string, type: string, content: Record<string, unknown>) => {
  const redacts = type === "m.room.redaction" ? await deliveredId(roomId, String(content.redacts)) : undefined;
  return retrying(async () => {
    const [sentType, body] = redacts ? [type, {}] : await encryptFor(roomId, type, content);
    const target = redacts ? `redact/${encode(redacts)}` : `send/${encode(sentType)}`;
    return api<{ event_id: string }>(`/_matrix/client/v3/rooms/${encode(roomId)}/${target}/${encode(txnId)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  });
};

function remember(roomId: string, echo: TimelineEvent) {
  durable.add(echo.txnId!);
  retries.set(echo.txnId!, () => {
    applyOp(roomId, { mode: "remove", events: [echo] });
    void deliver(roomId, { ...echo, ts: Date.now() });
  });
}

async function deliver(roomId: string, echo: TimelineEvent) {
  const txnId = echo.txnId!;
  remember(roomId, echo);
  applyOp(roomId, { mode: "append", events: [{ ...echo, status: "sending" }] });
  const attempt = () => putEvent(roomId, txnId, echo.type, echo.content);
  const delivery = unordered.has(echo.type) ? attempt() : queued(roomId, attempt);
  deliveries.set(txnId, delivery);
  try {
    const { event_id } = await delivery;
    retries.delete(txnId);
    durable.delete(txnId);
    settle(roomId, txnId, { id: event_id, status: undefined });
  } catch {
    settle(roomId, txnId, { status: "failed" });
  } finally {
    deliveries.delete(txnId);
  }
}

const send = (roomId: string, txnId: string, type: string, content: Record<string, unknown>) =>
  deliver(roomId, { id: txnId, txnId, type, sender: session.userId, ts: Date.now(), content, status: "sending" });

function discard(roomId: string, txnId: string) {
  const echo = timelines.get(roomId)?.events.find((event) => event.txnId === txnId && event.status === "failed");
  if (!echo) return;
  retries.delete(txnId);
  durable.delete(txnId);
  applyOp(roomId, { mode: "remove", events: [echo] });
}

const msgtypeFor = (mime: string) =>
  ["image", "video", "audio"].includes(mime.split("/")[0]!) ? `m.${mime.split("/")[0]}` : "m.file";

const dimensions = (file: File) =>
  createImageBitmap(file)
    .then((bitmap) => {
      const size = { w: bitmap.width, h: bitmap.height };
      bitmap.close();
      return size;
    })
    .catch(() => ({}));

const cancelledError = () => new DOMException("Upload cancelled", "AbortError");

async function download(source: RemoteFile) {
  const response = await fetch(source.url);
  if (!response.ok) throw new Error("Download failed");
  return new File([await response.blob()], source.name, { type: source.type });
}

function uploadMedia(txnId: string, file: File, onProgress: (progress: number) => void) {
  return new Promise<string>((resolve, reject) => {
    if (cancelled.has(txnId)) return reject(cancelledError());
    const request = new XMLHttpRequest();
    uploads.set(txnId, request);
    const query = file.name ? `?${new URLSearchParams({ filename: file.name })}` : "";
    request.open("POST", `${session.homeserver}/_matrix/media/v3/upload${query}`);
    request.setRequestHeader("Authorization", `Bearer ${session.accessToken}`);
    request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    request.responseType = "json";
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    request.onload = () => {
      const body = request.response ?? {};
      if (request.status < 300 && body.content_uri) return resolve(body.content_uri);
      reject(new MatrixError(request.status, body.errcode ?? "", body.error ?? "Upload failed", body.retry_after_ms, body.soft_logout === true));
    };
    request.onerror = () => reject(new TypeError("Upload failed"));
    request.onabort = () => reject(cancelledError());
    request.send(file);
  }).finally(() => uploads.delete(txnId));
}

async function upload(roomId: string, txnId: string, source: File | RemoteFile, extra: Record<string, unknown>) {
  const local = source instanceof File ? source : undefined;
  const msgtype = msgtypeFor(source.type);
  const known = local ? {} : { w: (source as RemoteFile).w, h: (source as RemoteFile).h };
  const contentOf = (size: { w?: number; h?: number }) => ({
    msgtype,
    body: source.name,
    filename: source.name,
    info: { mimetype: source.type || undefined, size: source.size, ...size },
    ...extra,
  });
  const content = local && msgtype === "m.image" ? dimensions(local).then(contentOf) : Promise.resolve(contentOf(known));
  const uploaded = content.then(async (content) => {
    let shown = 0;
    const file = local ?? (await retrying(() => download(source as RemoteFile)));
    const sealed = (await retrying(() => encryptionOf(roomId)))
      ? await encryptAttachment(await file.arrayBuffer())
      : undefined;
    const payload = sealed ? new File([sealed.data], "", { type: "application/octet-stream" }) : file;
    const url = await retrying(() =>
      withSession(() =>
        uploadMedia(txnId, payload, (progress) => {
          if (progress - shown < 0.02 && progress < 1) return;
          shown = progress;
          settle(roomId, txnId, { progress });
        }),
      ),
    );
    return sealed ? { ...content, file: { ...sealed.file, url } } : { ...content, url };
  });
  const sent = queued(roomId, async () => {
    const final = await uploaded;
    if (cancelled.has(txnId)) throw cancelledError();
    return [final, await putEvent(roomId, txnId, "m.room.message", final)] as const;
  });
  const echo: TimelineEvent = {
    id: txnId,
    txnId,
    type: "m.room.message",
    sender: session.userId,
    ts: Date.now(),
    content: contentOf(known),
    status: "sending",
    progress: 0,
  };
  retries.set(txnId, () => {
    applyOp(roomId, { mode: "remove", events: [echo] });
    void upload(roomId, txnId, source, extra);
  });
  applyOp(roomId, { mode: "append", events: [echo] });
  void content.then((content) => settle(roomId, txnId, { content }));
  try {
    const [final, { event_id }] = await sent;
    retries.delete(txnId);
    settle(roomId, txnId, { id: event_id, content: final, status: undefined, progress: undefined });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      retries.delete(txnId);
      const current = timelines.get(roomId)?.events.find((event) => event.txnId === txnId && event.status);
      if (current) applyOp(roomId, { mode: "remove", events: [current] });
    } else settle(roomId, txnId, { status: "failed", progress: undefined });
  } finally {
    cancelled.delete(txnId);
  }
}

async function fetchEvent(roomId: string, eventId: string) {
  const event = await api<RawEvent>(`/_matrix/client/v3/rooms/${encode(roomId)}/event/${encode(eventId)}`)
    .then(async (raw) => (await decrypted(roomId, [raw]))[0]!)
    .then(normalize)
    .catch(() => null);
  post({ type: "event", roomId, eventId, event });
}

async function markUnread(roomId: string) {
  markedUnread.add(roomId);
  refresh(roomId);
  await setMarkedUnread(roomId, true);
}

const setMarkedUnread = (roomId: string, unread: boolean) =>
  api(`/_matrix/client/v3/user/${encode(session.userId)}/rooms/${encode(roomId)}/account_data/m.marked_unread`, {
    method: "PUT",
    body: JSON.stringify({ unread }),
  }).catch(() => {});

async function markRead(roomId: string, eventId: string, hidden = false) {
  if (markedUnread.delete(roomId)) void setMarkedUnread(roomId, false);
  setReceipts(roomId, [[session.userId, { eventId, ts: Date.now() }]]);
  const state = roomStates.get(roomId);
  if (state) {
    state.unread = 0;
    state.highlights = 0;
  }
  refresh(roomId);
  readTargets.set(roomId, { eventId, hidden });
  if (readSending.has(roomId)) return;
  readSending.add(roomId);
  void (async () => {
    for (let target = readTargets.get(roomId); target; target = readTargets.get(roomId)) {
      const { eventId, hidden } = target;
      await retrying(() =>
        api(`/_matrix/client/v3/rooms/${encode(roomId)}/read_markers`, {
          method: "POST",
          body: JSON.stringify({ "m.fully_read": eventId, [hidden ? "m.read.private" : "m.read"]: eventId }),
        }),
      );
      if (readTargets.get(roomId) === target) readTargets.delete(roomId);
    }
  })()
    .catch(() => {})
    .finally(() => readSending.delete(roomId));
}

const position = (roomId: string, eventId: string | undefined) =>
  timelines.get(roomId)?.events.findIndex((event) => event.id === eventId) ?? -1;

function actionsFor(roomId: string, event: RawEvent) {
  const room = roomStates.get(roomId);
  return pushActions(pushRules(), event, {
    roomId,
    userId: session.userId,
    name: room?.state.get(stateKey("m.room.member", session.userId))?.content?.displayname ?? profile.name,
    members: room?.joined ?? 0,
    power: room && powerOf(room),
  });
}

function alert(decide: () => void) {
  if (alerts) alerts.push(decide);
  else decide();
}

function unread(roomId: string) {
  const events = (timelines.get(roomId)?.events ?? []).filter((event) => !event.status);
  const receipt = receipts.get(roomId)?.get(session.userId);
  if (!receipt) return events;
  const read = events.findIndex((event) => event.id === receipt.eventId);
  return read >= 0 ? events.slice(read + 1) : events.filter((event) => event.ts > receipt.ts);
}

function hiddenMentions(roomId: string, room: RoomState) {
  if (!room.state.has(stateKey("m.room.encryption"))) return 0;
  return unread(roomId)
    .filter((event) => event.stateKey === undefined)
    .map(toRaw)
    .filter(
      (event) =>
        actionsFor(roomId, event).highlight &&
        !actionsFor(roomId, { ...event, type: "m.room.encrypted", content: {} }).highlight,
    ).length;
}

function notify(roomId: string, events: RawEvent[]) {
  keepMentions(roomId, events);
  const fresh = new Set(unread(roomId).map(({ id }) => id));
  const checked = events
    .filter((event) => fresh.has(event.event_id!))
    .map((event) => ({ event, actions: actionsFor(roomId, event) }));
  const now = Date.now();
  const locked = checked
    .filter(({ event, actions }) => event.type === "m.room.encrypted" && !actions.notify)
    .map(({ event }) => [event.event_id!, now] as const);
  const waiting = [...(lateKeys.get(roomId) ?? []), ...locked].filter(([, at]) => now - at < lateness);
  if (waiting.length) lateKeys.set(roomId, new Map(waiting));
  else lateKeys.delete(roomId);
  const ringing = checked.filter(({ actions }) => actions.notify);
  const last = ringing.at(-1);
  if (!last) return;
  post({
    type: "notify",
    roomId,
    event: normalize(last.event),
    highlight: ringing.some(({ actions }) => actions.highlight),
    sound: ringing.some(({ actions }) => actions.sound),
  });
}

const localMentions: Mention[] = [];

function mentionOf(roomId: string, event: RawEvent, senders: Map<string, string>): Mention | undefined {
  if (event.type !== "m.room.message" || event.sender === session.userId) return undefined;
  const normalized = normalize(event);
  const highlight = actionsFor(roomId, event).highlight;
  const replied = senders.get(replyId(normalized) ?? "") === session.userId;
  return highlight || replied ? { roomId, event: normalized, read: false, highlight } : undefined;
}

function keepMentions(roomId: string, events: RawEvent[]) {
  const redacted = new Set(
    events.filter((event) => event.type === "m.room.redaction").map((event) => event.redacts ?? event.content?.redacts),
  );
  for (const [index, item] of localMentions.entries())
    if (redacted.has(item.event.id))
      localMentions[index] = { ...item, event: { ...item.event, content: {}, redacted: true } };
  const senders = new Map(timelines.get(roomId)?.events.map((event) => [event.id, event.sender]));
  const found = events
    .map((event) => mentionOf(roomId, event, senders))
    .filter((item) => item !== undefined)
    .filter((item) => !localMentions.some((other) => other.event.id === item.event.id));
  localMentions.unshift(...found.reverse());
  localMentions.splice(200);
}

async function scanRoom(roomId: string) {
  const events: RawEvent[] = [];
  for (let page = 0, from: string | undefined; page < 3; page++) {
    const query = new URLSearchParams({ dir: "b", limit: "100", filter: JSON.stringify({ lazy_load_members: true }) });
    if (from) query.set("from", from);
    const response = await api<{ chunk: RawEvent[]; state?: RawEvent[]; end?: string }>(
      `/_matrix/client/v3/rooms/${encode(roomId)}/messages?${query}`,
    );
    fillMembers(roomId, response.state ?? []);
    events.push(...(await decrypted(roomId, response.chunk)));
    if (!response.end || response.end === from) break;
    from = response.end;
  }
  return events;
}

async function scanMentions() {
  await firstSync;
  const candidates = [...rooms.values()]
    .filter((room) => !room.invite && !room.space)
    .sort((a, b) => b.bump - a.bump)
    .slice(0, 25);
  const batches = await Promise.all(
    candidates.map(async (room) => {
      const events = await scanRoom(room.id).catch(() => [] as RawEvent[]);
      const senders = new Map(events.map((event) => [event.event_id ?? "", event.sender]));
      return events
        .map((event) => mentionOf(room.id, event, senders))
        .filter((item) => item !== undefined)
        .map((item, index) => ({ ...item, read: index >= room.highlights }));
    }),
  );
  const local = localMentions.map((item) => ({
    ...item,
    read: !unread(item.roomId).some((event) => event.id === item.event.id),
  }));
  const scanned = batches.flat().filter((item) => !local.some((other) => other.event.id === item.event.id));
  post({
    type: "mentions",
    reset: true,
    items: [...local, ...scanned].sort((a, b) => b.event.ts - a.event.ts).slice(0, 100),
  });
}

async function loadMentions(from?: string) {
  const query = new URLSearchParams({ limit: "30" });
  if (from) query.set("from", from);
  const response = await api<{
    notifications: { room_id: string; event: RawEvent; read: boolean; actions: unknown[] }[];
    next_token?: string;
  }>(`/_matrix/client/v3/notifications?${query}`);
  const items = await Promise.all(
    response.notifications.map(async (item) => {
      const [event] = await decrypted(item.room_id, [item.event]);
      return {
        roomId: item.room_id,
        event: normalize(event!),
        read: item.read,
        highlight: highlights(item.actions) || actionsFor(item.room_id, event!).highlight,
      };
    }),
  );
  post({
    type: "mentions",
    reset: !from,
    next: response.next_token,
    items: items.filter((item) => item.highlight || replyId(item.event)),
  });
}

async function search(generation: number, term: string, roomId?: string, from?: string) {
  if (roomId && rooms.get(roomId)?.encrypted !== false) throw new Error("Room requires local search");
  const response = await api<{
    search_categories: {
      room_events: {
        count?: number;
        next_batch?: string;
        results?: {
          result: RawEvent & { room_id: string };
          context?: { profile_info?: Record<string, { displayname?: string; avatar_url?: string }> };
        }[];
      };
    };
  }>(`/_matrix/client/v3/search${from ? `?next_batch=${encode(from)}` : ""}`, {
    method: "POST",
    body: JSON.stringify({
      search_categories: {
        room_events: {
          search_term: term,
          keys: ["content.body"],
          order_by: "recent",
          filter: roomId ? { rooms: [roomId] } : {},
          event_context: { before_limit: 0, after_limit: 0, include_profile: true },
        },
      },
    }),
  });
  const events = response.search_categories.room_events;
  const results = events.results ?? [];
  for (const { result, context } of results)
    updateMembers(
      result.room_id,
      Object.entries(context?.profile_info ?? {})
        .filter(([userId]) => !members.get(result.room_id)?.has(userId))
        .map(([userId, profile]) => memberEvent(userId, profile)),
    );
  post({
    type: "search",
    generation,
    reset: !from,
    count: events.count ?? results.length,
    next: events.next_batch,
    items: results.map(({ result }) => ({ roomId: result.room_id, event: normalize(result) })),
  });
  const roomIds = new Set(results.map(({ result }) => result.room_id));
  await Promise.all(
    [...roomIds].map((roomId) =>
      loadSenders(
        roomId,
        results.filter(({ result }) => result.room_id === roomId).map(({ result }) => result),
      ),
    ),
  );
}

type Profile = { displayname?: string; avatar_url?: string; membership?: string };

const memberEvent = (userId: string, profile: Profile): RawEvent => ({
  type: "m.room.member",
  sender: userId,
  state_key: userId,
  content: { displayname: profile.displayname, avatar_url: profile.avatar_url, membership: profile.membership },
});

const rosters = new Map<string, Promise<void>>();

function loadMembers(roomId: string) {
  const loading = rosters.get(roomId) ?? fetchRoster(roomId);
  rosters.set(roomId, loading);
  loading.catch(() => rosters.get(roomId) === loading && rosters.delete(roomId));
  return loading;
}

async function fetchRoster(roomId: string) {
  const { chunk } = await api<{ chunk: RawEvent[] }>(
    `/_matrix/client/v3/rooms/${encode(roomId)}/members?not_membership=leave`,
  );
  const known = members.get(roomId);
  updateMembers(
    roomId,
    chunk.map((event) => {
      const member = known?.get(event.state_key ?? "");
      return {
        ...event,
        content: {
          ...event.content,
          displayname: event.content?.displayname ?? member?.name,
          avatar_url: event.content?.avatar_url ?? member?.avatar,
        },
      };
    }),
  );
}

async function pin(roomId: string, order: number | undefined) {
  if (order !== undefined) pins.set(roomId, order);
  else pins.delete(roomId);
  refresh(roomId);
  const path = `/_matrix/client/v3/user/${encode(session.userId)}/rooms/${encode(roomId)}/tags/m.favourite`;
  await api(path, order !== undefined ? { method: "PUT", body: JSON.stringify({ order }) } : { method: "DELETE" }).catch(
    () => {},
  );
}

async function setSpaceOrder(roomId: string, order: string) {
  const data = accountData.get(roomId) ?? new Map<string, Record<string, any>>();
  const previous = data.get(spaceOrderType);
  accountData.set(roomId, data.set(spaceOrderType, { order }));
  refresh(roomId);
  await api(`/_matrix/client/v3/user/${encode(session.userId)}/rooms/${encode(roomId)}/account_data/${spaceOrderType}`, {
    method: "PUT",
    body: JSON.stringify({ order }),
  }).catch((error) => {
    if (previous) data.set(spaceOrderType, previous);
    else data.delete(spaceOrderType);
    refresh(roomId);
    throw error;
  });
}

function successor(roomId: string, seen = new Set<string>()): string | undefined {
  const room = rooms.get(roomId);
  if (seen.has(roomId)) return undefined;
  seen.add(roomId);
  if (!room) return seen.size > 1 ? roomId : undefined;
  return room.replacement ? successor(room.replacement, seen) : roomId;
}

async function addDirect(userId: string, roomId: string) {
  if (direct[userId]?.includes(roomId)) return;
  direct = { ...direct, [userId]: [...(direct[userId] ?? []), roomId] };
  directRooms.add(roomId);
  refresh(roomId);
  await api(`/_matrix/client/v3/user/${encode(session.userId)}/account_data/m.direct`, {
    method: "PUT",
    body: JSON.stringify(direct),
  }).catch(() => {});
}

const encryptionState = { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } };

async function directRoom(userId: string) {
  const existing = (direct[userId] ?? []).map((id) => successor(id)).findLast((id) => id !== undefined);
  if (existing) {
    const joined =
      (rooms.has(existing) && visible(existing)) ||
      (await membership(existing, "join").then(() => true, () => false));
    if (joined) return existing;
  }
  await olmReady;
  const encrypted = await olm?.hasDevices(userId).catch(() => false);
  const { room_id } = await api<{ room_id: string }>("/_matrix/client/v3/createRoom", {
    method: "POST",
    body: JSON.stringify({
      preset: "trusted_private_chat",
      is_direct: true,
      invite: [userId],
      initial_state: encrypted ? [encryptionState] : [],
    }),
  });
  await addDirect(userId, room_id);
  controller?.abort();
  return room_id;
}

const openDirect = (userId: string) =>
  directRoom(userId).then(
    (roomId) => post({ type: "dm", userId, roomId }),
    () => post({ type: "dm", userId }),
  );

async function requestVerification(userId: string, content: Record<string, unknown>) {
  const roomId = await directRoom(userId);
  const txnId = crypto.randomUUID();
  await send(roomId, txnId, "m.room.message", content);
  const eventId = await deliveredId(roomId, txnId);
  if (eventId === txnId) throw new Error("The request was not sent");
  return { roomId, eventId };
}

const roomEventLevels = {
  "m.room.name": 50,
  "m.room.power_levels": 100,
  "m.room.history_visibility": 100,
  "m.room.canonical_alias": 50,
  "m.room.avatar": 50,
  "m.room.tombstone": 100,
  "m.room.server_acl": 100,
  "m.room.encryption": 100,
  [callMemberType]: 0,
};

async function createRoom(room: NewRoom) {
  const server = session.userId.slice(session.userId.indexOf(":") + 1);
  const encrypted = !room.public && !room.space;
  const { room_id } = await api<{ room_id: string }>("/_matrix/client/v3/createRoom", {
    method: "POST",
    body: JSON.stringify({
      name: room.name,
      topic: room.topic || undefined,
      preset: room.public ? "public_chat" : "private_chat",
      visibility: room.public ? "public" : "private",
      room_alias_name: room.public ? room.alias : undefined,
      creation_content: room.space ? { type: "m.space" } : room.voice ? { type: callRoomType } : undefined,
      power_level_content_override: room.space ? { events_default: 100 } : { events: roomEventLevels },
      initial_state: [
        ...(encrypted ? [encryptionState] : []),
        ...(room.parent
          ? [{ type: "m.space.parent", state_key: room.parent, content: { via: [server], canonical: true } }]
          : []),
      ],
    }),
  });
  if (room.parent)
    await api(`/_matrix/client/v3/rooms/${encode(room.parent)}/state/m.space.child/${encode(room_id)}`, {
      method: "PUT",
      body: JSON.stringify({ via: [server] }),
    });
  controller?.abort();
  return room_id;
}

async function join(target: string, via: string[]) {
  const query = new URLSearchParams(via.flatMap((server) => [["via", server], ["server_name", server]]));
  const { room_id } = await api<{ room_id: string }>(
    `/_matrix/client/v3/join/${encode(target)}${via.length ? `?${query}` : ""}`,
    { method: "POST", body: "{}" },
  );
  const id = ++clock;
  update(room_id, { type: "request", id, intent: "join" });
  update(room_id, { type: "succeeded", id, at: ++clock });
  controller?.abort();
  return room_id;
}

const failure = (error: unknown, fallback = String(error)): Failure => ({
  error: error instanceof Error ? error.message : fallback,
  ...(error instanceof MatrixError && { status: error.status, errcode: error.errcode }),
});

async function request(id: number, method: string, path: string, body: unknown) {
  try {
    const result = await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    post({ type: "requested", id, result });
  } catch (error) {
    post({ type: "requested", id, ...failure(error, "Request failed") });
  }
}

async function fetchJson(id: number, url: string) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new MatrixError(response.status, "M_UNKNOWN", `Request failed (${response.status})`);
    post({ type: "requested", id, result: await response.json() });
  } catch (error) {
    post({ type: "requested", id, ...failure(error, "Request failed") });
  }
}

async function membership(roomId: string, intent: Intent) {
  const invite =
    intent === "join" && view(memberships.get(roomId)) === "invite"
      ? roomStates.get(roomId)?.state.get(stateKey("m.room.member", session.userId))
      : undefined;
  const id = ++clock;
  update(roomId, { type: "request", id, intent });
  try {
    await api(`/_matrix/client/v3/rooms/${encode(roomId)}/${intent}`, { method: "POST", body: "{}" });
    update(roomId, { type: "succeeded", id, at: ++clock });
    if (invite?.content?.is_direct) void addDirect(invite.sender, roomId);
  } catch (error) {
    update(roomId, { type: "failed", id });
    throw error;
  } finally {
    controller?.abort();
  }
}

async function needOlm() {
  await olmReady;
  if (!olm) throw new Error("Encryption is unavailable");
  return olm;
}

function setProfile(next: Member) {
  profile = next;
  post({ type: "profile", profile });
  void writeCache(cacheKey("profile"), profile).catch(() => {});
}

const profilePath = (field: string) => `/_matrix/client/v3/profile/${encode(session.userId)}/${field}`;

type PresenceStatus = { presence: Presence["presence"]; status_msg?: string; currently_active?: boolean };

async function fetchPresence(userIds: string[]) {
  const changed: Record<string, Presence> = {};
  for (let index = 0; index < userIds.length && presenceSupported; index += 8) {
    await Promise.all(
      userIds.slice(index, index + 8).map(async (userId) => {
        const result = await api<PresenceStatus>(`/_matrix/client/v3/presence/${encode(userId)}/status`).catch(
          (error) => {
            if (error instanceof MatrixError && ["M_FORBIDDEN", "M_UNRECOGNIZED"].includes(error.errcode) && userId === session.userId)
              presenceSupported = false;
            return undefined;
          },
        );
        if (!result) return;
        const next: Presence = { presence: result.presence, status: result.status_msg || undefined, active: result.currently_active };
        if (JSON.stringify(next) !== JSON.stringify(presences.get(userId))) changed[userId] = next;
        presences.set(userId, next);
      }),
    );
  }
  post({ type: "presence", presence: changed, supported: presenceSupported });
}

function pollPresence() {
  clearTimeout(presenceTimer);
  if (!presenceSupported) return;
  presenceTimer = setTimeout(pollPresence, 60_000);
  void fetchPresence(presenceUsers);
}

const presencePending = new Set<string>();

function watchPresence(userIds: string[]) {
  presenceUsers = [...new Set([session.userId, ...userIds])].slice(0, 300);
  const fresh = presenceUsers.filter((userId) => !presences.has(userId) && !presencePending.has(userId));
  if (!presenceTimer) return pollPresence();
  if (!fresh.length) return;
  for (const userId of fresh) presencePending.add(userId);
  void fetchPresence(fresh).finally(() => fresh.forEach((userId) => presencePending.delete(userId)));
}

const calls: Calls = {
  async addStickers(uploads) {
    const type = "im.ponies.user_emotes";
    const path = `/_matrix/client/v3/user/${encode(session.userId)}/account_data/${type}`;
    const current = await api<PackContent>(path).catch((error) => {
      if (error instanceof MatrixError && error.errcode === "M_NOT_FOUND") return {};
      throw error;
    });
    const content = addStickers(current, uploads);
    await api(path, { method: "PUT", body: JSON.stringify(content) });
    const event = { type, content, sender: session.userId };
    storeAccountData("", [event]);
    applyUserPacks([event]);
  },
  loadOlder,
  membership,
  setSpaceOrder,
  createRoom,
  join,
  context: loadContext,
  async edits(roomId, eventId) {
    const chunk = await loadRelations(roomId, eventId, "m.replace");
    return (await decrypted(roomId, chunk)).map(normalize);
  },
  async devices() {
    const [{ devices }, verified] = await Promise.all([
      api<{ devices: { device_id: string; display_name?: string; last_seen_ts?: number; last_seen_ip?: string }[] }>(
        "/_matrix/client/v3/devices",
      ),
      needOlm()
        .then((module) => module.verifiedDevices())
        .catch(() => new Set<string>()),
    ]);
    return devices.map((device) => ({
      id: device.device_id,
      name: device.display_name,
      lastSeen: device.last_seen_ts,
      ip: device.last_seen_ip,
      verified: verified.has(device.device_id),
    }));
  },
  async renameDevice(deviceId, name) {
    await api(`/_matrix/client/v3/devices/${encode(deviceId)}`, {
      method: "PUT",
      body: JSON.stringify({ display_name: name }),
    });
  },
  async signOutDevices(devices, password) {
    await api("/_matrix/client/v3/delete_devices", {
      method: "POST",
      body: JSON.stringify({ devices, auth: passwordAuth(session.userId, password) }),
    });
  },
  async setDisplayName(name) {
    await api(profilePath("displayname"), { method: "PUT", body: JSON.stringify({ displayname: name }) });
    setProfile({ ...profile, name });
  },
  async api(path, method = "GET", body) {
    return api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  },
  async upload(file) {
    const { content_uri } = await api<{ content_uri: string }>("/_matrix/media/v3/upload", {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    });
    return content_uri;
  },
  async setAvatar(file) {
    const content_uri = await calls.upload(file);
    await api(profilePath("avatar_url"), { method: "PUT", body: JSON.stringify({ avatar_url: content_uri }) });
    setProfile({ ...profile, avatar: content_uri });
  },
  async widgetSend(roomId, type, content, stateKey, delay) {
    const room = `/_matrix/client/v3/rooms/${encode(roomId)}`;
    const query = delay === undefined ? "" : `?org.matrix.msc4140.delay=${delay}`;
    const [target, body] =
      stateKey !== undefined
        ? [`state/${encode(type)}/${encode(stateKey)}`, content]
        : type === "m.room.redaction"
          ? [`redact/${encode(String(content.redacts))}/${crypto.randomUUID()}`, {}]
          : await encryptFor(roomId, type, content).then(([sentType, sent]) => [
              `send/${encode(sentType)}/${crypto.randomUUID()}`,
              sent,
            ]);
    return api(`${room}/${target}${query}`, { method: "PUT", body: JSON.stringify(body) });
  },
  async sendToDevice(roomId, type, encrypted, messages) {
    const members = new Set(rooms.get(roomId)?.call);
    const recipients = Object.fromEntries(Object.entries(messages).filter(([userId]) => members.has(userId)));
    if (!Object.keys(recipients).length) return;
    const body = encrypted ? await (await needOlm()).encryptToDevice(type, recipients) : recipients;
    const sentType = encrypted ? "m.room.encrypted" : type;
    await api(`/_matrix/client/v3/sendToDevice/${encode(sentType)}/${crypto.randomUUID()}`, {
      method: "PUT",
      body: JSON.stringify({ messages: body }),
    });
  },
  setupRecovery: async (password, reset) => (await needOlm()).setupRecovery(password, reset),
  exportKeys: async (passphrase) => (await needOlm()).exportKeys(passphrase),
  importKeys: async (data, passphrase) => (await needOlm()).importKeys(data, passphrase),
  recover: async (secret) => (await needOlm()).recover(secret),
  setPresence: async (presence, status) => {
    if (status === undefined && !presences.has(session.userId)) await fetchPresence([session.userId]);
    await api(`/_matrix/client/v3/presence/${encode(session.userId)}/status`, {
      method: "PUT",
      body: JSON.stringify({ presence, status_msg: status ?? presences.get(session.userId)?.status ?? "" }),
    });
    void fetchPresence([session.userId]);
  },
};

async function call(id: number, name: keyof Calls, args: unknown[]) {
  try {
    const value = await (calls[name] as (...args: unknown[]) => Promise<unknown>)(...args);
    post({ type: "reply", id, value });
  } catch (error) {
    post({ type: "reply", id, ...failure(error) });
  }
}

const readCached = <T>(kind: Cached) => readCacheEntries<T>(cacheKey(kind)).catch((): [string, T][] => []);

function snapshotEntries(snapshot: Snapshot): [IDBValidKey, unknown][] {
  try {
    return [
      [cacheKey("profile"), snapshot.profile],
      ...snapshot.rooms.filter((room) => typeof room.id === "string").flatMap((room): [string[], unknown][] => [
        [cacheKey("room", room.id), room],
        [cacheKey("timeline", room.id), snapshot.timelines[room.id]],
        [cacheKey("members", room.id), snapshot.members[room.id]],
        [cacheKey("receipts", room.id), snapshot.receipts?.[room.id]],
      ]),
    ];
  } catch {
    return [];
  }
}

async function migrateSnapshot(key: string) {
  const snapshot = await readCache<Snapshot>(key);
  if (snapshot) await migrateCache(key, snapshotEntries(snapshot));
}

async function start(next: Session) {
  session = next;
  const legacy = `state:${session.userId}:${session.deviceId}`;
  await migrateSnapshot(legacy).catch(() => {});
  const [cachedRooms, cachedTimelines, cachedMembers, cachedReceipts, cachedProfile] = await Promise.all([
    readCached<Room>("room"),
    readCached<Timeline>("timeline"),
    readCached<Record<string, Member>>("members"),
    readCached<Record<string, Receipt>>("receipts"),
    readCache<Member>(cacheKey("profile")).catch(() => undefined),
  ]);
  if (cachedRooms.length || cachedProfile) {
    for (const [id, room] of cachedRooms) {
      rooms.set(id, room);
      track(id, { type: "synced", sync: syncing, membership: room.invite ? "invite" : "join" });
    }
    for (const [id, timeline] of cachedTimelines) timelines.set(id, timeline);
    for (const [id, map] of cachedMembers) members.set(id, new Map(Object.entries(map)));
    for (const [id, map] of cachedReceipts) receipts.set(id, new Map(Object.entries(map)));
    profile = cachedProfile ?? {};
    post({
      type: "snapshot",
      rooms: [...rooms.values()],
      timelines: Object.fromEntries(cachedTimelines),
      members: Object.fromEntries(cachedMembers),
      receipts: Object.fromEntries(cachedReceipts),
      profile,
    });
  }
  olmReady = loadOlm();
  for (const [roomId, timeline] of timelines)
    for (const event of timeline.events)
      if (event.status === "sending") void deliver(roomId, event);
      else if (event.status === "failed") remember(roomId, event);
  void api<{ displayname?: string; avatar_url?: string }>(
    `/_matrix/client/v3/profile/${encode(session.userId)}`,
  )
    .then((result) => setProfile({ name: result.displayname, avatar: result.avatar_url }))
    .catch(() => {});
  void syncLoop();
}

onmessage = (event: MessageEvent<WorkerCommand>) => {
  const command = event.data;
  if (command.type === "start") void start(command.session);
  if (command.type === "open" && command.roomId !== openRoom) {
    openRoom = command.roomId;
    if (openRoom) void retryDecryption(openRoom);
    controller?.abort();
  }
  if (command.type === "rtc" && command.roomId !== callRoom) {
    callRoom = command.roomId;
    controller?.abort();
  }
  if (command.type === "older") void loadOlder(command.roomId).catch(() => {});
  if (command.type === "typing") void setTyping(command.roomId, command.typing).catch(() => {});
  if (command.type === "prepare") void prepareEncryption(command.roomId).catch(() => {});
  if (command.type === "send") {
    const { roomId, txnId, eventType, content } = command;
    void send(roomId, txnId, eventType, content);
  }
  if (command.type === "redact") {
    const { roomId, txnId, eventId } = command;
    void send(roomId, txnId, "m.room.redaction", { redacts: eventId });
  }
  if (command.type === "fetch") void fetchEvent(command.roomId, command.eventId);
  if (command.type === "markUnread") void markUnread(command.roomId);
  if (command.type === "page") void page(command.roomId, command.from, command.dir, command.generation).catch(() => {});
  if (command.type === "pinEvents") void pinEvents(command.roomId, command.pinned);
  if (command.type === "thread") void loadThread(command.roomId, command.rootId).catch(() => {});
  if (command.type === "preview") loadPreview(command.url);
  if (command.type === "read") void markRead(command.roomId, command.eventId, command.private);
  if (command.type === "upload") void upload(command.roomId, command.txnId, command.file, command.content);
  if (command.type === "cancel") {
    cancelled.add(command.txnId);
    uploads.get(command.txnId)?.abort();
  }
  if (command.type === "retry") retries.get(command.txnId)?.();
  if (command.type === "discard") discard(command.roomId, command.txnId);
  if (command.type === "download") void fetchJson(command.id, command.url);
  if (command.type === "media") void uploadOnly(command.id, command.file);
  if (command.type === "members") void loadMembers(command.roomId).catch(() => {});
  if (command.type === "dm") void openDirect(command.userId);
  if (command.type === "request") void request(command.id, command.method, command.path, command.body);
  if (command.type === "pin") void pin(command.roomId, command.order);
  if (command.type === "accountData") {
    const data = Object.fromEntries(accountData.get(command.roomId ?? "") ?? []);
    post({ type: "accountData", roomId: command.roomId, data });
  }
  if (command.type === "mentions") {
    void loadMentions(command.from).catch((error) =>
      error instanceof MatrixError && error.errcode === "M_UNRECOGNIZED" && !command.from
        ? scanMentions()
        : post({ type: "mentions", reset: !command.from, items: [] }),
    );
  }
  if (command.type === "search") {
    void search(command.generation, command.query, command.roomId, command.from).catch(() =>
      post({ type: "search", generation: command.generation, reset: !command.from, count: 0, items: [], failed: true }),
    );
  }
  if (command.type === "verification") void olm?.verification(command.action).catch((error) => console.error(error));
  if (command.type === "verifyUser") {
    void olm?.verifyUser(command.userId, (content) => requestVerification(command.userId, content));
  }
  if (command.type === "answerVerification") {
    void olm?.answer(command.userId, command.flowId, command.accept).catch((error) => console.error(error));
  }
  if (command.type === "verifyDevice") void olm?.verifyDevice(command.deviceId).catch((error) => console.error(error));
  if (command.type === "scanQr") void olm?.scanQr(command.data).catch((error) => console.error(error));
  if (command.type === "identity") void olm?.settleIdentity(command.userId, command.withdraw).catch(() => {});
  if (command.type === "trust") void olmReady.then(() => olm?.trust(command.userIds)).catch(() => {});
  if (command.type === "presence") watchPresence(command.userIds);
  if (command.type === "call") void call(command.id, command.name, command.args);
};
