/// <reference lib="webworker" />
import { authed, MatrixError, passwordAuth, type Session } from "./api";
import { readCache, writeCache } from "./cache";
import type { E2ee, ToDevice } from "./crypto";
import { applyTimeline } from "./timeline";
import type {
  Calls,
  Member,
  Presence,
  RawEvent,
  Room,
  Snapshot,
  Status,
  Timeline,
  TimelineEvent,
  TimelineOp,
  WorkerCommand,
  WorkerEvent,
} from "./types";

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
    account_data?: { global?: RawEvent[]; rooms?: Record<string, RawEvent[]> };
    e2ee?: E2ee;
    to_device?: ToDevice;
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
  ["m.room.history_visibility", ""],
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
let olm: typeof import("./crypto") | undefined;
let olmReady: Promise<void> = Promise.resolve();
const roomStates = new Map<string, RoomState>();
const rooms = new Map<string, Room>();
const timelines = new Map<string, Timeline>();
const members = new Map<string, Map<string, Member>>();
const loadingOlder = new Set<string>();
const pins = new Map<string, number>();
const presences = new Map<string, Presence>();
let presenceUsers: string[] = [];
let presenceSupported = true;
let presenceTimer: ReturnType<typeof setTimeout> | undefined;
const joining = new Set<string>();
const leaving = new Set<string>();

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
  content: event.content ?? {},
  stateKey: event.state_key,
  prev: event.unsigned?.prev_content,
  redacted: event.unsigned?.redacted_because !== undefined || undefined,
});

function scheduleCache() {
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => {
    const snapshot: Snapshot = {
      rooms: [...rooms.values()],
      profile,
      members: Object.fromEntries([...members].map(([id, map]) => [id, Object.fromEntries(map)])),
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
  const changed: Record<string, Member> = {};
  for (const event of events) {
    if (event.type !== "m.room.member" || !event.state_key) continue;
    changed[event.state_key] = { name: event.content?.displayname, avatar: event.content?.avatar_url };
  }
  if (!Object.keys(changed).length) return;
  const map = members.get(roomId) ?? new Map<string, Member>();
  for (const [userId, member] of Object.entries(changed)) map.set(userId, member);
  members.set(roomId, map);
  post({ type: "members", roomId, members: changed });
}

function buildRoom(id: string, room: RoomState): Room {
  const content = (type: string, key = "") => room.state.get(stateKey(type, key))?.content;
  const others = room.heroes.filter((hero) => hero.user_id !== session.userId);
  const inviter = room.invite ? room.state.get(stateKey("m.room.member", session.userId))?.sender : undefined;
  const inviterName = inviter
    ? room.state.get(stateKey("m.room.member", inviter))?.content?.displayname || localpart(inviter)
    : undefined;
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
      inviterName ||
      "Empty room",
    avatar:
      room.avatar ||
      content("m.room.avatar")?.url ||
      ((room.dm || direct.has(id)) && others.length === 1 ? others[0]!.avatar_url : undefined),
    topic: content("m.room.topic")?.topic,
    invite: room.invite,
    dm: room.dm || direct.has(id),
    dmUser: (room.dm || direct.has(id)) && others.length === 1 ? others[0]!.user_id : undefined,
    pinned: pins.get(id),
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
  if (data.invite_state && !joining.has(id)) room.invite = true;
  if (data.heroes) room.heroes = data.heroes;
  if (data.name !== undefined) room.name = data.name;
  if (data.avatar !== undefined) room.avatar = data.avatar;
  if (data.is_dm !== undefined) room.dm = data.is_dm;
  if (data.bump_stamp !== undefined) room.bump = data.bump_stamp;
  if (data.notification_count !== undefined) room.unread = data.notification_count;
  if (data.highlight_count !== undefined) room.highlights = data.highlight_count;
  if (data.joined_count !== undefined) room.joined = data.joined_count;

  const membership = room.state.get(stateKey("m.room.member", session.userId))?.content?.membership;
  if (membership === "join") {
    room.invite = false;
    joining.delete(id);
  }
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

function applyTags(accountData: Record<string, RawEvent[]>) {
  const tagged: string[] = [];
  for (const [id, events] of Object.entries(accountData)) {
    const tags = events.findLast((event) => event.type === "m.tag")?.content?.tags;
    if (!tags) continue;
    const favourite = tags["m.favourite"];
    if (favourite) pins.set(id, typeof favourite.order === "number" ? favourite.order : 0.5);
    else pins.delete(id);
    tagged.push(id);
  }
  return tagged;
}

async function decryptSync(response: SyncResponse) {
  if (!olm) return;
  await olm.receiveSync(response.extensions?.e2ee, response.extensions?.to_device);
  olm.receiveAccountData(response.extensions?.account_data?.global ?? []);
  for (const [id, data] of Object.entries(response.rooms ?? {})) {
    const events = [...(data.required_state ?? []), ...(data.timeline ?? [])];
    if (events.some((event) => event.type === "m.room.member")) olm.membersChanged(id);
    if (data.timeline) data.timeline = await olm.decryptAll(id, data.timeline);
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
  const events = (await olm.decryptAll(roomId, pending.map(toRaw)))
    .filter((event) => event.type !== "m.room.encrypted")
    .map(normalize);
  if (events.length) applyOp(roomId, { mode: "append", events });
}

async function loadOlm() {
  try {
    const module = await import("./crypto");
    await module.start(session, api, {
      keys: (roomId, sessions) => void retryDecryption(roomId, sessions),
      status: (status) => post({ type: "crypto", status }),
      verification: (verification) => post({ type: "verification", verification }),
      trust: (trust) => post({ type: "trust", trust }),
    });
    olm = module;
    for (const roomId of timelines.keys()) void retryDecryption(roomId);
  } catch (error) {
    console.error("Encryption is unavailable", error);
  }
}

function handleSync(response: SyncResponse, seen: Set<string>) {
  const changed: Room[] = [];
  const removed: string[] = [];
  const tagged = applyTags(response.extensions?.account_data?.rooms ?? {});
  if (applyDirect(response.extensions?.account_data?.global ?? [])) {
    for (const [id, state] of roomStates) changed.push(buildRoom(id, state));
  }
  for (const [id, data] of Object.entries(response.rooms ?? {})) {
    seen.add(id);
    const room = applyRoom(id, data);
    if (!room) leaving.delete(id);
    if (room && leaving.has(id)) continue;
    if (room) {
      rooms.set(id, room);
      changed.push(room);
    } else if (rooms.delete(id)) {
      removed.push(id);
    }
  }
  for (const id of tagged) {
    const state = roomStates.get(id);
    if (!state || response.rooms?.[id]) continue;
    const room = buildRoom(id, state);
    rooms.set(id, room);
    changed.push(room);
  }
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
  await olmReady;

  while (true) {
    controller = new AbortController();
    const body = {
      conn_id: "mattress",
      lists: { all: { ranges: [[0, range]], timeline_limit: 1, required_state: listState } },
      room_subscriptions: openRoom
        ? { [openRoom]: { timeline_limit: 30, required_state: roomState } }
        : {},
      extensions: { account_data: { enabled: true, lists: ["*"], rooms: ["*"] }, ...olm?.extensions() },
    };
    const query = new URLSearchParams({ timeout: fresh || !pos ? "0" : "30000" });
    if (pos) query.set("pos", pos);
    try {
      const response = await api<SyncResponse>(`${syncPath}?${query}`, {
        method: "POST",
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      await decryptSync(response).catch((error) => console.error(error));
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
    const chunk = olm ? await olm.decryptAll(roomId, response.chunk) : response.chunk;
    const events = chunk.map(normalize).reverse();
    applyOp(roomId, {
      mode: timeline?.prevBatch ? "prepend" : "reset",
      events,
      prevBatch: response.end ?? null,
    });
  } finally {
    loadingOlder.delete(roomId);
  }
}

async function encryptFor(
  roomId: string,
  type: string,
  content: Record<string, unknown>,
): Promise<[string, Record<string, unknown>]> {
  if (!rooms.get(roomId)?.encrypted) return [type, content];
  await olmReady;
  if (!olm) throw new Error("Encryption is unavailable");
  const state = roomStates.get(roomId)?.state;
  const encrypted = await olm.encrypt(roomId, type, content, {
    encryption: state?.get(stateKey("m.room.encryption"))?.content ?? {},
    visibility: state?.get(stateKey("m.room.history_visibility"))?.content?.history_visibility,
  });
  return ["m.room.encrypted", encrypted];
}

async function send(roomId: string, txnId: string, content: Record<string, unknown>) {
  const echo: TimelineEvent = {
    id: txnId,
    txnId,
    type: "m.room.message",
    sender: session.userId,
    ts: Date.now(),
    content,
    status: "sending",
  };
  applyOp(roomId, { mode: "append", events: [echo] });
  const pending = () =>
    timelines.get(roomId)?.events.find((event) => event.txnId === txnId && event.status === "sending");
  try {
    const [type, body] = await encryptFor(roomId, "m.room.message", content);
    const { event_id } = await api<{ event_id: string }>(
      `/_matrix/client/v3/rooms/${encode(roomId)}/send/${encode(type)}/${encode(txnId)}`,
      { method: "PUT", body: JSON.stringify(body) },
    );
    const current = pending();
    if (current) applyOp(roomId, { mode: "append", events: [{ ...current, id: event_id, status: undefined }] });
  } catch {
    const current = pending();
    if (current) applyOp(roomId, { mode: "append", events: [{ ...current, status: "failed" }] });
  }
}

async function markRead(roomId: string, eventId: string, hidden = false) {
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
    body: JSON.stringify({ "m.fully_read": eventId, [hidden ? "m.read.private" : "m.read"]: eventId }),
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

async function pin(roomId: string, order: number | undefined) {
  if (order !== undefined) pins.set(roomId, order);
  else pins.delete(roomId);
  const state = roomStates.get(roomId);
  if (state) {
    const room = buildRoom(roomId, state);
    rooms.set(roomId, room);
    post({ type: "rooms", rooms: [room], removed: [] });
    scheduleCache();
  }
  const path = `/_matrix/client/v3/user/${encode(session.userId)}/rooms/${encode(roomId)}/tags/m.favourite`;
  await api(path, order !== undefined ? { method: "PUT", body: JSON.stringify({ order }) } : { method: "DELETE" }).catch(
    () => {},
  );
}

async function membership(roomId: string, action: "join" | "leave") {
  const state = roomStates.get(roomId);
  (action === "join" ? joining : leaving).add(roomId);
  if (action === "leave" && rooms.delete(roomId)) {
    post({ type: "rooms", rooms: [], removed: [roomId] });
  } else if (state) {
    state.invite = false;
    const room = buildRoom(roomId, state);
    rooms.set(roomId, room);
    post({ type: "rooms", rooms: [room], removed: [] });
  }
  await api(`/_matrix/client/v3/rooms/${encode(roomId)}/${action}`, { method: "POST", body: "{}" }).catch(
    () => {},
  );
  controller?.abort();
}

async function needOlm() {
  await olmReady;
  if (!olm) throw new Error("Encryption is unavailable");
  return olm;
}

function setProfile(next: Member) {
  profile = next;
  post({ type: "profile", profile });
  scheduleCache();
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

function watchPresence(userIds: string[]) {
  const fresh = userIds.filter((userId) => !presences.has(userId));
  presenceUsers = [...new Set([session.userId, ...userIds])].slice(0, 300);
  if (!presenceTimer) pollPresence();
  else if (fresh.length) void fetchPresence(fresh);
}

const calls: Calls = {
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
    post({ type: "reply", id, error: error instanceof Error ? error.message : String(error) });
  }
}

async function start(next: Session) {
  session = next;
  api = authed(session);
  const cached = await readCache<Snapshot>(cacheKey()).catch(() => undefined);
  if (cached) {
    for (const room of cached.rooms) rooms.set(room.id, room);
    for (const [id, timeline] of Object.entries(cached.timelines)) timelines.set(id, timeline);
    for (const [id, map] of Object.entries(cached.members)) members.set(id, new Map(Object.entries(map)));
    profile = cached.profile;
    post({ type: "snapshot", ...cached });
  }
  olmReady = loadOlm();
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
  if (command.type === "send") void send(command.roomId, command.txnId, command.content);
  if (command.type === "read") void markRead(command.roomId, command.eventId, command.private);
  if (command.type === "members") void loadMembers(command.roomId).catch(() => {});
  if (command.type === "join") void membership(command.roomId, "join");
  if (command.type === "leave") void membership(command.roomId, "leave");
  if (command.type === "pin") void pin(command.roomId, command.order);
  if (command.type === "verification") void olm?.verification(command.action).catch((error) => console.error(error));
  if (command.type === "trust") void olmReady.then(() => olm?.trust(command.userIds)).catch(() => {});
  if (command.type === "presence") watchPresence(command.userIds);
  if (command.type === "call") void call(command.id, command.name, command.args);
};
