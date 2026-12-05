/// <reference lib="webworker" />
import { authed, MatrixError, type Session } from "./api";
import { readCache, writeCache } from "./cache";
import { applyTimeline } from "./timeline";
import type {
  Emote,
  Member,
  Pack,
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

type RawEvent = {
  event_id?: string;
  type: string;
  sender: string;
  origin_server_ts?: number;
  content: Record<string, any>;
  state_key?: string;
  unsigned?: { transaction_id?: string; redacted_because?: unknown; prev_content?: Record<string, any> };
};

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
  extensions?: { account_data?: { global?: RawEvent[] } };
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

const roomState = [...listState, ["m.room.member", "$LAZY"], ["m.room.power_levels", ""], ["im.ponies.room_emotes", "*"]];

const syncPath = "/_matrix/client/unstable/org.matrix.simplified_msc3575/sync";
const cachedEvents = 60;

let session: Session;
let api: ReturnType<typeof authed>;
let openRoom: string | undefined;
let controller: AbortController | undefined;
let profile: Member = {};
let direct: Record<string, string[]> = {};
let directRooms = new Set<string>();
let userPack: Pack | undefined;
let emoteRooms: Record<string, Record<string, unknown>> = {};
const globalPacks = new Map<string, Pack>();
let cacheTimer: ReturnType<typeof setTimeout> | undefined;
const roomStates = new Map<string, RoomState>();
const rooms = new Map<string, Room>();
const timelines = new Map<string, Timeline>();
const members = new Map<string, Map<string, Member>>();
const loadingOlder = new Set<string>();
const uploadQueues = new Map<string, Promise<unknown>>();
const uploadEchoes = new Map<string, Promise<unknown>>();
const uploads = new Map<string, XMLHttpRequest>();
const cancelled = new Set<string>();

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
    stateDefault: levels?.state_default ?? (levels ? 50 : 0),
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
    alias: content("m.room.canonical_alias")?.alias,
    invite: room.invite,
    dm: room.dm || directRooms.has(id),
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
    post({ type: "called", id, result: { url: content_uri, info: { mimetype: file.type || undefined, size: file.size, ...size } } });
  } catch (error) {
    post({ type: "called", id, error: error instanceof Error ? error.message : "Upload failed" });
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

function handleSync(response: SyncResponse, seen: Set<string>) {
  const changed: Room[] = [];
  const removed: string[] = [];
  applyUserPacks(response.extensions?.account_data?.global ?? []);
  applyIgnored(response.extensions?.account_data?.global ?? []);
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
      extensions: { account_data: { enabled: true } },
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
    const { event_id } = await api<{ event_id: string }>(
      `/_matrix/client/v3/rooms/${encode(roomId)}/send/m.room.message/${encode(txnId)}`,
      { method: "PUT", body: JSON.stringify(content) },
    );
    const current = pending();
    if (current) applyOp(roomId, { mode: "append", events: [{ ...current, id: event_id, status: undefined }] });
  } catch {
    const current = pending();
    if (current) applyOp(roomId, { mode: "append", events: [{ ...current, status: "failed" }] });
  }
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
    if (cancelled.delete(txnId)) return reject(cancelledError());
    const request = new XMLHttpRequest();
    uploads.set(txnId, request);
    request.open("POST", `${session.homeserver}/_matrix/media/v3/upload?${new URLSearchParams({ filename: file.name })}`);
    request.setRequestHeader("Authorization", `Bearer ${session.accessToken}`);
    request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    request.responseType = "json";
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    request.onload = () =>
      request.status < 300 && request.response?.content_uri
        ? resolve(request.response.content_uri)
        : reject(new Error(request.response?.error ?? "Upload failed"));
    request.onerror = () => reject(new Error("Upload failed"));
    request.onabort = () => reject(cancelledError());
    request.send(file);
  }).finally(() => uploads.delete(txnId));
}

async function upload(roomId: string, txnId: string, source: File | RemoteFile, extra: Record<string, unknown>) {
  const local = source instanceof File ? source : undefined;
  const msgtype = msgtypeFor(source.type);
  const measured = Promise.all([
    uploadEchoes.get(roomId),
    local && msgtype === "m.image" ? dimensions(local) : { w: (source as RemoteFile).w, h: (source as RemoteFile).h },
  ]);
  uploadEchoes.set(roomId, measured);
  const [, size] = await measured;
  const content = {
    msgtype,
    body: source.name,
    filename: source.name,
    info: { mimetype: source.type || undefined, size: source.size, ...size },
    ...extra,
  };
  const echo: TimelineEvent = {
    id: txnId,
    txnId,
    type: "m.room.message",
    sender: session.userId,
    ts: Date.now(),
    content,
    status: "sending",
    progress: 0,
  };
  applyOp(roomId, { mode: "append", events: [echo] });
  const update = (change: Partial<TimelineEvent>) => {
    const current = timelines.get(roomId)?.events.find((event) => event.txnId === txnId && event.status === "sending");
    if (current) applyOp(roomId, { mode: "append", events: [{ ...current, ...change }] });
  };
  const previous = uploadQueues.get(roomId);
  const sent = (async () => {
    let shown = 0;
    const file = local ?? (await download(source as RemoteFile));
    const url = await uploadMedia(txnId, file, (progress) => {
      if (progress - shown < 0.02 && progress < 1) return;
      shown = progress;
      update({ progress });
    });
    await previous?.catch(() => {});
    const final = { ...content, url };
    const { event_id } = await api<{ event_id: string }>(
      `/_matrix/client/v3/rooms/${encode(roomId)}/send/m.room.message/${encode(txnId)}`,
      { method: "PUT", body: JSON.stringify(final) },
    );
    update({ id: event_id, content: final, status: undefined, progress: undefined });
  })();
  uploadQueues.set(roomId, sent);
  await sent.catch((error) =>
    error instanceof DOMException && error.name === "AbortError"
      ? timelines.get(roomId)?.events.some((event) => event.id === echo.id) &&
        applyOp(roomId, { mode: "remove", events: [echo] })
      : update({ status: "failed", progress: undefined }),
  );
  cancelled.delete(txnId);
}

async function markRead(roomId: string, eventId: string) {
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

async function openDirect(userId: string) {
  const existing = (direct[userId] ?? []).findLast((id) => rooms.has(id));
  if (existing) return post({ type: "dm", userId, roomId: existing });
  try {
    const { room_id } = await api<{ room_id: string }>("/_matrix/client/v3/createRoom", {
      method: "POST",
      body: JSON.stringify({ preset: "trusted_private_chat", is_direct: true, invite: [userId] }),
    });
    direct = { ...direct, [userId]: [...(direct[userId] ?? []), room_id] };
    directRooms.add(room_id);
    await api(`/_matrix/client/v3/user/${encode(session.userId)}/account_data/m.direct`, {
      method: "PUT",
      body: JSON.stringify(direct),
    }).catch(() => {});
    post({ type: "dm", userId, roomId: room_id });
    controller?.abort();
  } catch {
    post({ type: "dm", userId });
  }
}

async function call(id: number, method: string, path: string, body: unknown) {
  try {
    const result = await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    post({ type: "called", id, result });
  } catch (error) {
    post({ type: "called", id, error: error instanceof Error ? error.message : "Request failed" });
  }
}

async function fetchJson(id: number, url: string) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    post({ type: "called", id, result: await response.json() });
  } catch (error) {
    post({ type: "called", id, error: error instanceof Error ? error.message : "Request failed" });
  }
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
  if (command.type === "send") void send(command.roomId, command.txnId, command.content);
  if (command.type === "upload") void upload(command.roomId, command.txnId, command.file, command.content);
  if (command.type === "cancel") {
    const request = uploads.get(command.txnId);
    if (request) request.abort();
    else cancelled.add(command.txnId);
  }
  if (command.type === "fetch") void fetchJson(command.id, command.url);
  if (command.type === "media") void uploadOnly(command.id, command.file);
  if (command.type === "read") void markRead(command.roomId, command.eventId);
  if (command.type === "members") void loadMembers(command.roomId).catch(() => {});
  if (command.type === "dm") void openDirect(command.userId);
  if (command.type === "call") void call(command.id, command.method, command.path, command.body);
  if (command.type === "join") void membership(command.roomId, "join");
  if (command.type === "leave") void membership(command.roomId, "leave");
};
