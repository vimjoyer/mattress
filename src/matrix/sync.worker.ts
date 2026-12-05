/// <reference lib="webworker" />
import { authed, MatrixError, type Session } from "./api";
import { readCache, writeCache } from "./cache";
import { applyTimeline } from "./timeline";
import type {
  Member,
  Receipt,
  Room,
  Snapshot,
  Status,
  Timeline,
  TimelineEvent,
  TimelineOp,
  WorkerCommand,
  WorkerEvent,
} from "./types";

type RawEvent = {
  event_id?: string;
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
    "m.relations"?: { "m.thread"?: { count?: number; latest_event?: RawEvent } };
  };
};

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
};

type SyncResponse = {
  pos: string;
  lists?: Record<string, { count: number }>;
  rooms?: Record<string, SyncRoom>;
  extensions?: {
    account_data?: { global?: RawEvent[] };
    receipts?: { rooms?: Record<string, RawEvent> };
    typing?: { rooms?: Record<string, RawEvent> };
  };
};

type RoomState = {
  state: Map<string, RawEvent>;
  heroes: Hero[];
  name?: string;
  avatar?: string;
  dm: boolean;
  invite: boolean;
  bump: number;
  unread: number;
  highlights: number;
  joined: number;
};

const listState = [
  ["m.room.create", ""],
  ["m.room.name", ""],
  ["m.room.avatar", ""],
  ["m.room.canonical_alias", ""],
  ["m.room.topic", ""],
  ["m.room.encryption", ""],
  ["m.room.member", "$ME"],
  ["m.space.child", "*"],
];

const roomState = [
  ...listState,
  ["m.room.member", "$LAZY"],
  ["m.room.power_levels", ""],
  ["m.room.pinned_events", ""],
  ["m.room.tombstone", ""],
];

const syncPath = "/_matrix/client/unstable/org.matrix.simplified_msc3575/sync";
const cachedEvents = 60;

let session: Session;
let api: ReturnType<typeof authed>;
let openRoom: string | undefined;
let controller: AbortController | undefined;
let profile: Member = {};
let direct = new Set<string>();
let cacheTimer: ReturnType<typeof setTimeout> | undefined;
const roomStates = new Map<string, RoomState>();
const rooms = new Map<string, Room>();
const timelines = new Map<string, Timeline>();
const members = new Map<string, Map<string, Member>>();
const receipts = new Map<string, Map<string, Receipt>>();
const loadingOlder = new Set<string>();

const post = (event: WorkerEvent) => postMessage(event);
const encode = encodeURIComponent;
const stateKey = (type: string, key = "") => `${type}\u0000${key}`;
const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;
const cacheKey = () => `state:${session.userId}:${session.deviceId}`;

const setStatus = (status: Status) => post({ type: "status", status });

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
});

const threadSummary = (event: RawEvent) => {
  const summary = event.unsigned?.["m.relations"]?.["m.thread"];
  return summary
    ? { count: summary.count ?? 0, latest: summary.latest_event ? normalize(summary.latest_event) : undefined }
    : undefined;
};

function scheduleCache() {
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => {
    const snapshot: Snapshot = {
      rooms: [...rooms.values()],
      profile,
      members: Object.fromEntries([...members].map(([id, map]) => [id, Object.fromEntries(map)])),
      receipts: Object.fromEntries([...receipts].map(([id, map]) => [id, Object.fromEntries(map)])),
      timelines: Object.fromEntries(
        [...timelines].map(([id, timeline]) => {
          const events = timeline.events.filter((event) => !event.status);
          const trimmed = events.length > cachedEvents;
          return [
            id,
            {
              events: events.slice(-cachedEvents),
              prevBatch: trimmed ? undefined : timeline.prevBatch,
              start: !trimmed && timeline.start,
            },
          ];
        }),
      ),
    };
    void writeCache(cacheKey(), snapshot).catch(() => {});
  }, 2000);
}

function applyOp(roomId: string, op: TimelineOp) {
  timelines.set(roomId, applyTimeline(timelines.get(roomId), op));
  post({ type: "timeline", roomId, op });
  scheduleCache();
}

function updateMembers(roomId: string, events: RawEvent[]) {
  const map = members.get(roomId) ?? new Map<string, Member>();
  const changed: Record<string, Member> = {};
  for (const event of events) {
    if (event.type !== "m.room.member" || !event.state_key) continue;
    const member = { name: event.content?.displayname, avatar: event.content?.avatar_url };
    const known = map.get(event.state_key);
    if (known?.name !== member.name || known?.avatar !== member.avatar) changed[event.state_key] = member;
  }
  if (!Object.keys(changed).length) return;
  for (const [userId, member] of Object.entries(changed)) map.set(userId, member);
  members.set(roomId, map);
  post({ type: "members", roomId, members: changed });
}

function setReceipts(roomId: string, incoming: [string, Receipt][]) {
  const map = receipts.get(roomId) ?? new Map<string, Receipt>();
  receipts.set(roomId, map);
  const changed = incoming.filter(([userId, receipt]) => receipt.ts >= (map.get(userId)?.ts ?? 0));
  if (!changed.length) return;
  for (const [userId, receipt] of changed) map.set(userId, receipt);
  post({ type: "receipts", roomId, receipts: Object.fromEntries(changed) });
  scheduleCache();
}

function applyReceipts(rooms: Record<string, RawEvent>) {
  for (const [roomId, event] of Object.entries(rooms)) {
    const content = (event.content ?? {}) as Record<string, { "m.read"?: Record<string, ReadReceipt> }>;
    const incoming = Object.entries(content).flatMap(([eventId, types]) =>
      Object.entries(types["m.read"] ?? {})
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
  };
}

function buildRoom(id: string, room: RoomState): Room {
  const content = (type: string, key = "") => room.state.get(stateKey(type, key))?.content;
  const others = room.heroes.filter((hero) => hero.user_id !== session.userId);
  const heroNames = others.map((hero) => hero.displayname || localpart(hero.user_id));
  const children = [...room.state.values()]
    .filter((event) => event.type === "m.space.child" && event.content?.via?.length)
    .map((event) => event.state_key!);
  return {
    id,
    name:
      room.name ||
      content("m.room.name")?.name ||
      content("m.room.canonical_alias")?.alias ||
      heroNames.join(", ") ||
      "Empty room",
    avatar:
      room.avatar ||
      content("m.room.avatar")?.url ||
      (others.length === 1 ? others[0]!.avatar_url : undefined),
    topic: content("m.room.topic")?.topic,
    power: powerOf(room),
    pinned: content("m.room.pinned_events")?.pinned,
    replacement: content("m.room.tombstone")?.replacement_room,
    predecessor: content("m.room.create")?.predecessor?.room_id,
    invite: room.invite,
    dm: room.dm || direct.has(id),
    space: content("m.room.create")?.type === "m.space",
    encrypted: content("m.room.encryption") !== undefined,
    children,
    unread: room.unread,
    highlights: room.highlights,
    bump: room.bump,
    joined: room.joined,
  };
}

function applyRoom(id: string, data: SyncRoom): Room | undefined {
  const room: RoomState = roomStates.get(id) ?? {
    state: new Map(),
    heroes: [],
    dm: false,
    invite: false,
    bump: 0,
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
  for (const event of stateEvents) room.state.set(stateKey(event.type, event.state_key), event);
  if (data.invite_state) room.invite = true;
  if (data.heroes) room.heroes = data.heroes;
  if (data.name !== undefined) room.name = data.name;
  if (data.avatar !== undefined) room.avatar = data.avatar;
  if (data.is_dm !== undefined) room.dm = data.is_dm;
  if (data.bump_stamp !== undefined) room.bump = data.bump_stamp;
  if (data.notification_count !== undefined) room.unread = data.notification_count;
  if (data.highlight_count !== undefined) room.highlights = data.highlight_count;
  if (data.joined_count !== undefined) room.joined = data.joined_count;

  const membership = room.state.get(stateKey("m.room.member", session.userId))?.content?.membership;
  if (membership === "join") room.invite = false;
  if (membership === "leave" || membership === "ban") return undefined;

  updateMembers(id, stateEvents);
  if (data.heroes) {
    updateMembers(
      id,
      data.heroes.map((hero) => ({
        type: "m.room.member",
        sender: hero.user_id,
        state_key: hero.user_id,
        content: { displayname: hero.displayname, avatar_url: hero.avatar_url },
      })),
    );
  }

  if (timeline.length && !room.invite) {
    const events = timeline.map(normalize);
    const loaded = timelines.get(id);
    const known = new Set(loaded?.events.map((event) => event.id));
    const contiguous = loaded && (known.has(events[0]!.id) || (!data.limited && !data.initial));
    applyOp(
      id,
      contiguous ? { mode: "append", events } : { mode: "reset", events, prevBatch: data.prev_batch },
    );
  }

  return buildRoom(id, room);
}

function applyDirect(events: RawEvent[]) {
  const content = events.findLast((event) => event.type === "m.direct")?.content;
  if (!content) return false;
  direct = new Set(Object.values(content).flat() as string[]);
  return true;
}

function handleSync(response: SyncResponse, seen: Set<string>) {
  const changed: Room[] = [];
  const removed: string[] = [];
  if (applyDirect(response.extensions?.account_data?.global ?? [])) {
    for (const [id, state] of roomStates) changed.push(buildRoom(id, state));
  }
  for (const [id, data] of Object.entries(response.rooms ?? {})) {
    seen.add(id);
    const room = applyRoom(id, data);
    if (room) {
      rooms.set(id, room);
      changed.push(room);
    } else if (rooms.delete(id)) {
      removed.push(id);
    }
  }
  applyReceipts(response.extensions?.receipts?.rooms ?? {});
  applyTyping(response.extensions?.typing?.rooms ?? {});
  if (changed.length || removed.length) {
    post({ type: "rooms", rooms: changed, removed });
    scheduleCache();
  }
}

function pruneUnseen(seen: Set<string>) {
  const removed = [...rooms.keys()].filter((id) => !seen.has(id));
  if (!removed.length) return;
  for (const id of removed) {
    rooms.delete(id);
    timelines.delete(id);
  }
  post({ type: "rooms", rooms: [], removed });
  scheduleCache();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function syncLoop() {
  let pos: string | undefined;
  let range = 19;
  let backoff = 1000;
  let fresh = true;
  let pruned = false;
  const seen = new Set<string>();
  setStatus("connecting");

  while (true) {
    controller = new AbortController();
    const body = {
      conn_id: "mattress",
      lists: { all: { ranges: [[0, range]], timeline_limit: 1, required_state: listState } },
      room_subscriptions: openRoom
        ? { [openRoom]: { timeline_limit: 30, required_state: roomState } }
        : {},
      extensions: {
        account_data: { enabled: true },
        receipts: { enabled: true, lists: ["all"], rooms: ["*"] },
        typing: { enabled: true, lists: ["all"], rooms: ["*"] },
      },
    };
    const query = new URLSearchParams({ timeout: fresh || !pos ? "0" : "30000" });
    if (pos) query.set("pos", pos);
    try {
      const response = await api<SyncResponse>(`${syncPath}?${query}`, {
        method: "POST",
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      pos = response.pos;
      handleSync(response, seen);
      setStatus("live");
      backoff = 1000;
      const count = response.lists?.all?.count ?? 0;
      fresh = range < count - 1;
      if (fresh) range = Math.min(count - 1, (range + 1) * 4 - 1);
      else if (!pruned) {
        pruned = true;
        pruneUnseen(seen);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        fresh = true;
        continue;
      }
      if (error instanceof MatrixError && error.errcode === "M_UNKNOWN_TOKEN") {
        post({ type: "signedOut" });
        return;
      }
      if (error instanceof MatrixError && error.errcode === "M_UNKNOWN_POS") {
        pos = undefined;
        continue;
      }
      setStatus("offline");
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 30000);
    }
  }
}

async function loadOlder(roomId: string) {
  const timeline = timelines.get(roomId);
  if (timeline?.start || loadingOlder.has(roomId)) return;
  loadingOlder.add(roomId);
  try {
    const query = new URLSearchParams({
      dir: "b",
      limit: "50",
      filter: JSON.stringify({ lazy_load_members: true }),
    });
    if (timeline?.prevBatch) query.set("from", timeline.prevBatch);
    const response = await api<{ chunk: RawEvent[]; state?: RawEvent[]; end?: string }>(
      `/_matrix/client/v3/rooms/${encode(roomId)}/messages?${query}`,
    );
    updateMembers(roomId, [...(response.state ?? []), ...response.chunk]);
    const events = response.chunk.map(normalize).reverse();
    applyOp(roomId, {
      mode: timeline?.prevBatch ? "prepend" : "reset",
      events,
      prevBatch: response.end ?? null,
    });
  } finally {
    loadingOlder.delete(roomId);
  }
}

const paging = new Set<string>();

async function messages(roomId: string, from: string | undefined, dir: "b" | "f") {
  const query = new URLSearchParams({ dir, limit: "50", filter: JSON.stringify({ lazy_load_members: true }) });
  if (from) query.set("from", from);
  const response = await api<{ chunk: RawEvent[]; state?: RawEvent[]; end?: string }>(
    `/_matrix/client/v3/rooms/${encode(roomId)}/messages?${query}`,
  );
  updateMembers(roomId, [...(response.state ?? []), ...response.chunk]);
  return response;
}

async function loadContext(roomId: string, eventId: string) {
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
  updateMembers(roomId, [...(response.state ?? []), ...raw]);
  post({
    type: "history",
    roomId,
    op: {
      mode: "reset",
      events: raw.map(normalize),
      before: response.events_before?.length ? response.start : null,
      after: response.events_after?.length ? response.end : null,
    },
  });
}

async function page(roomId: string, from: string, dir: "b" | "f") {
  const key = `${roomId}${dir}${from}`;
  if (paging.has(key)) return;
  paging.add(key);
  try {
    const response = await messages(roomId, from, dir);
    const events = response.chunk.map(normalize);
    const done = !response.end || !response.chunk.length;
    post({
      type: "history",
      roomId,
      op:
        dir === "b"
          ? { mode: "prepend", events: events.reverse(), before: done ? null : response.end }
          : { mode: "append", events, after: done ? null : response.end },
    });
  } finally {
    paging.delete(key);
  }
}

async function pin(roomId: string, pinned: string[]) {
  const state = roomStates.get(roomId);
  const key = stateKey("m.room.pinned_events");
  const previous = state?.state.get(key);
  const publish = (event: RawEvent | undefined) => {
    if (!state) return;
    if (event) state.state.set(key, event);
    else state.state.delete(key);
    const room = buildRoom(roomId, state);
    rooms.set(roomId, room);
    post({ type: "rooms", rooms: [room], removed: [] });
  };
  publish({ type: "m.room.pinned_events", sender: session.userId, state_key: "", content: { pinned } });
  await api(`/_matrix/client/v3/rooms/${encode(roomId)}/state/m.room.pinned_events`, {
    method: "PUT",
    body: JSON.stringify({ pinned }),
  }).catch(() => publish(previous));
}

async function loadThread(roomId: string, rootId: string) {
  const response = await api<{ chunk: RawEvent[] }>(
    `/_matrix/client/v1/rooms/${encode(roomId)}/relations/${encode(rootId)}/m.thread?limit=100&dir=b`,
  );
  updateMembers(roomId, response.chunk);
  post({ type: "thread", roomId, rootId, events: response.chunk.map(normalize).reverse() });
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

async function send(roomId: string, txnId: string, type: string, content: Record<string, unknown>, path: string) {
  const echo: TimelineEvent = {
    id: txnId,
    txnId,
    type,
    sender: session.userId,
    ts: Date.now(),
    content,
    status: "sending",
  };
  applyOp(roomId, { mode: "append", events: [echo] });
  const pending = () =>
    timelines.get(roomId)?.events.find((event) => event.txnId === txnId && event.status === "sending");
  try {
    const { event_id } = await api<{ event_id: string }>(`/_matrix/client/v3/rooms/${encode(roomId)}/${path}`, {
      method: "PUT",
      body: JSON.stringify(path.startsWith("redact/") ? {} : content),
    });
    const current = pending();
    if (current) applyOp(roomId, { mode: "append", events: [{ ...current, id: event_id, status: undefined }] });
  } catch {
    const current = pending();
    if (current) applyOp(roomId, { mode: "append", events: [{ ...current, status: "failed" }] });
  }
}

async function fetchEvent(roomId: string, eventId: string) {
  const event = await api<RawEvent>(`/_matrix/client/v3/rooms/${encode(roomId)}/event/${encode(eventId)}`)
    .then(normalize)
    .catch(() => null);
  post({ type: "event", roomId, eventId, event });
}

const markedUnread = new Set<string>();

async function markUnread(roomId: string) {
  const state = roomStates.get(roomId);
  if (state) {
    state.unread = Math.max(state.unread, 1);
    const room = buildRoom(roomId, state);
    rooms.set(roomId, room);
    post({ type: "rooms", rooms: [room], removed: [] });
  }
  markedUnread.add(roomId);
  await setMarkedUnread(roomId, true);
}

const setMarkedUnread = (roomId: string, unread: boolean) =>
  api(`/_matrix/client/v3/user/${encode(session.userId)}/rooms/${encode(roomId)}/account_data/m.marked_unread`, {
    method: "PUT",
    body: JSON.stringify({ unread }),
  }).catch(() => {});

async function markRead(roomId: string, eventId: string) {
  if (markedUnread.delete(roomId)) void setMarkedUnread(roomId, false);
  setReceipts(roomId, [[session.userId, { eventId, ts: Date.now() }]]);
  const state = roomStates.get(roomId);
  if (state) {
    state.unread = 0;
    state.highlights = 0;
    const room = buildRoom(roomId, state);
    rooms.set(roomId, room);
    post({ type: "rooms", rooms: [room], removed: [] });
  }
  await api(`/_matrix/client/v3/rooms/${encode(roomId)}/read_markers`, {
    method: "POST",
    body: JSON.stringify({ "m.fully_read": eventId, "m.read": eventId }),
  }).catch(() => {});
}

async function loadMembers(roomId: string) {
  const { joined } = await api<{
    joined: Record<string, { display_name?: string; avatar_url?: string }>;
  }>(`/_matrix/client/v3/rooms/${encode(roomId)}/joined_members`);
  updateMembers(
    roomId,
    Object.entries(joined).map(([userId, member]) => ({
      type: "m.room.member",
      sender: userId,
      state_key: userId,
      content: { displayname: member.display_name, avatar_url: member.avatar_url },
    })),
  );
  scheduleCache();
}

async function membership(roomId: string, action: "join" | "leave") {
  await api(`/_matrix/client/v3/rooms/${encode(roomId)}/${action}`, { method: "POST", body: "{}" }).catch(
    () => {},
  );
  controller?.abort();
}

async function start(next: Session) {
  session = next;
  api = authed(session);
  const cached = await readCache<Snapshot>(cacheKey()).catch(() => undefined);
  if (cached) {
    for (const room of cached.rooms) rooms.set(room.id, room);
    for (const [id, timeline] of Object.entries(cached.timelines)) timelines.set(id, timeline);
    for (const [id, map] of Object.entries(cached.members)) members.set(id, new Map(Object.entries(map)));
    for (const [id, map] of Object.entries(cached.receipts ?? {})) receipts.set(id, new Map(Object.entries(map)));
    profile = cached.profile;
    post({ type: "snapshot", ...cached });
  }
  void api<{ displayname?: string; avatar_url?: string }>(
    `/_matrix/client/v3/profile/${encode(session.userId)}`,
  )
    .then((result) => {
      profile = { name: result.displayname, avatar: result.avatar_url };
      post({ type: "profile", profile });
    })
    .catch(() => {});
  void syncLoop();
}

onmessage = (event: MessageEvent<WorkerCommand>) => {
  const command = event.data;
  if (command.type === "start") void start(command.session);
  if (command.type === "open" && command.roomId !== openRoom) {
    openRoom = command.roomId;
    controller?.abort();
  }
  if (command.type === "older") void loadOlder(command.roomId).catch(() => {});
  if (command.type === "send") {
    const { roomId, txnId, eventType, content } = command;
    void send(roomId, txnId, eventType, content, `send/${encode(eventType)}/${encode(txnId)}`);
  }
  if (command.type === "redact") {
    const { roomId, txnId, eventId } = command;
    void send(roomId, txnId, "m.room.redaction", { redacts: eventId }, `redact/${encode(eventId)}/${encode(txnId)}`);
  }
  if (command.type === "fetch") void fetchEvent(command.roomId, command.eventId);
  if (command.type === "markUnread") void markUnread(command.roomId);
  if (command.type === "context") void loadContext(command.roomId, command.eventId).catch(() => {});
  if (command.type === "page") void page(command.roomId, command.from, command.dir).catch(() => {});
  if (command.type === "pin") void pin(command.roomId, command.pinned);
  if (command.type === "thread") void loadThread(command.roomId, command.rootId).catch(() => {});
  if (command.type === "preview") loadPreview(command.url);
  if (command.type === "read") void markRead(command.roomId, command.eventId);
  if (command.type === "members") void loadMembers(command.roomId).catch(() => {});
  if (command.type === "join") void membership(command.roomId, "join");
  if (command.type === "leave") void membership(command.roomId, "leave");
};
