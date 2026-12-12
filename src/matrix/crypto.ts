import {
  BackupDecryptionKey,
  DecryptionErrorCode,
  DecryptionSettings,
  DeviceId,
  DeviceLists,
  EncryptionSettings,
  EventId,
  getVersions,
  HistoryVisibility,
  initAsync,
  KeysBackupRequest,
  KeysClaimRequest,
  KeysQueryRequest,
  KeysUploadRequest,
  MegolmDecryptionError,
  OlmMachine,
  OtherUserIdentity,
  OwnUserIdentity,
  ProcessedToDeviceEventType,
  Qr,
  QrCodeScan,
  QrState,
  RoomId,
  RoomMessageRequest,
  Sas,
  SignatureUploadRequest,
  ToDeviceRequest,
  TrustRequirement,
  UserId,
  VerificationMethod,
  type VerificationRequest,
} from "@matrix-org/matrix-sdk-crypto-wasm";
import { type authed, MatrixError, passwordAuth, type Session } from "./api";
import { cryptoStoreName, readCache, writeCache } from "./cache";
import { keyRecovery } from "./keyRecovery";
import {
  decodeRecoveryKey,
  decryptSecret,
  encodeRecoveryKey,
  encryptSecret,
  keyCheck,
  matchesKey,
  passphraseKey,
  randomBytes,
  type Bytes,
  type EncryptedSecret,
  type SecretKeyInfo,
} from "./secrets";
import type { CryptoStatus, RawEvent, Trust, Undecryptable, Verification, VerificationAction } from "./types";

type Api = ReturnType<typeof authed>;

type Outgoing =
  | KeysUploadRequest
  | KeysQueryRequest
  | KeysClaimRequest
  | ToDeviceRequest
  | SignatureUploadRequest
  | RoomMessageRequest
  | KeysBackupRequest;

type Hooks = {
  keys: (roomId: string, sessions: Set<string>) => void;
  waitingForKey: (roomId: string, sessionId: string) => boolean;
  status: (status: CryptoStatus) => void;
  verification: (verification?: Verification) => void;
  trust: (trust: Record<string, Trust>) => void;
  roomMessage: (roomId: string, type: string, content: Record<string, unknown>, txnId: string) => Promise<unknown>;
};

export type E2ee = {
  device_lists?: { changed?: string[]; left?: string[] };
  device_one_time_keys_count?: Record<string, number>;
  device_unused_fallback_key_types?: string[];
};

export type ToDevice = { next_batch?: string; events?: RawEvent[] };

export type RoomEncryption = { encryption: Record<string, any>; visibility?: string };

type BackupInfo = { version: string; algorithm: string; auth_data: { public_key: string } };

type SessionData = { ephemeral: string; mac: string; ciphertext: string };

const secretNames = {
  master: "m.cross_signing.master",
  selfSigning: "m.cross_signing.self_signing",
  userSigning: "m.cross_signing.user_signing",
  backup: "m.megolm_backup.v1",
};

const encode = encodeURIComponent;
const methods = [
  VerificationMethod.SasV1,
  VerificationMethod.QrCodeShowV1,
  VerificationMethod.QrCodeScanV1,
  VerificationMethod.ReciprocateV1,
];
const keysTimeout = 10000;
const sessionsTimeout = 5000;
const refreshCooldown = 60000;
const requestLifetime = 600000;
const visibilities: Record<string, HistoryVisibility> = {
  invited: HistoryVisibility.Invited,
  joined: HistoryVisibility.Joined,
  shared: HistoryVisibility.Shared,
  world_readable: HistoryVisibility.WorldReadable,
};

let machine: OlmMachine;
let api: Api;
let session: Session;
let hooks: Hooks;
let since: string | undefined;
let queue = Promise.resolve();
let waiting: Promise<void> | undefined;
let backupQueue = Promise.resolve();
let backupScheduled = false;
const recovery = keyRecovery(downloadSession, (roomId, sessionId) => hooks.waitingForKey(roomId, sessionId));
let request: VerificationRequest | undefined;
let sas: Sas | undefined;
let qr: Qr | undefined;
let qrCode: number[] | undefined;
let qrTried = false;
let scanError = false;
let accepted = false;
let attempt = 0;
let lastStatus = "";
let knownSince: number | undefined;
const watched = new Set<string>();
const roomQueues = new Map<string, Promise<unknown>>();
const roomUsers = new Map<string, Map<string, string>>();
const memberGenerations = new Map<string, number>();
let claims = Promise.resolve();
const refreshed = new Map<string, number>();
const outdated = new Set<string>();
const looked = new Set<string>();
const lookups = new Map<string, Promise<unknown>>();
const queries = new Set<{ users: Set<string>; done: Promise<void> }>();
const stale = new Set<string>();
const accountData = new Map<string, Record<string, any>>();

const me = () => new UserId(session.userId);
const sinceKey = () => `todevice:${session.userId}:${session.deviceId}`;
const knownKey = () => `devices:${session.userId}:${session.deviceId}`;
const decryption = () => new DecryptionSettings(TrustRequirement.Untrusted);
const accountPath = (type: string) => `/_matrix/client/v3/user/${encode(session.userId)}/account_data/${encode(type)}`;
const within = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);

async function keysChanged(infos: { roomId: RoomId; sessionId: string }[]) {
  const rooms = new Map<string, Set<string>>();
  for (const info of infos) {
    const roomId = info.roomId.toString();
    recovery.cancel(roomId, info.sessionId);
    rooms.set(roomId, (rooms.get(roomId) ?? new Set()).add(info.sessionId));
  }
  for (const [roomId, sessions] of rooms) hooks.keys(roomId, sessions);
}

export async function start(next: Session, nextApi: Api, nextHooks: Hooks) {
  session = next;
  api = nextApi;
  hooks = nextHooks;
  await initAsync();
  machine = await OlmMachine.initialize(me(), new DeviceId(session.deviceId), cryptoStoreName(session));
  since = await readCache<string>(sinceKey()).catch(() => undefined);
  knownSince = await readCache<number>(knownKey()).catch(() => undefined);
  machine.registerRoomKeyUpdatedCallback(keysChanged);
  machine.registerRoomKeysWithheldCallback(keysChanged);
  machine.registerUserIdentityUpdatedCallback(async (userId) => {
    const id = userId.toString();
    if (id === session.userId) {
      void refreshStatus();
      void pushTrust([...watched]);
    } else if (watched.has(id)) void pushTrust([id]);
    if (id === request?.otherUserId.toString()) void update();
  });
  machine.registerDevicesUpdatedCallback(async (userIds) => {
    if (userIds.includes(session.userId)) {
      if (knownSince === undefined) {
        knownSince = Date.now();
        void writeCache(knownKey(), knownSince);
      }
      void refreshStatus();
    }
    const changed = userIds.filter((id) => watched.has(id));
    if (changed.length) void pushTrust(changed);
    const recipients = userIds.filter((id) => [...roomUsers.values()].some((members) => members.has(id)));
    if (recipients.length) void claimSessions(recipients.map((id) => new UserId(id))).catch(() => {});
  });
  machine.registerReceiveSecretCallback(async (name, value) => {
    if (name === secretNames.backup) await useBackupKey(value).catch(() => {});
  });
  await machine.updateTrackedUsers([me()]);
}

export const extensions = () => ({
  e2ee: { enabled: true },
  to_device: since ? { enabled: true, since } : { enabled: true },
});

const querying = (id: string) => [...queries].some((query) => query.users.has(id));

function stamp(users: string[]) {
  const now = Date.now();
  for (const id of users) {
    outdated.delete(id);
    refreshed.set(id, now);
  }
}

function due(changed: string[]) {
  const now = Date.now();
  for (const id of changed) (querying(id) ? stale : outdated).add(id);
  const ready = [...outdated].filter(
    (id) => id === session.userId || now - (refreshed.get(id) ?? 0) >= refreshCooldown,
  );
  stamp(ready);
  return ready;
}

function refresh(users: string[]) {
  stamp(users);
  return send(machine.queryKeysForUsers(users.map((id) => new UserId(id))));
}

async function settled(users: string[]): Promise<void> {
  const pending = [...queries].filter((query) => users.some((id) => query.users.has(id)));
  if (!pending.length) return;
  await Promise.all(pending.map((query) => query.done));
  await settled(users);
}

function catchUp(users: string[]) {
  const idle = users.filter((id) => outdated.has(id) && !querying(id));
  if (idle.length) void refresh(idle).catch(() => {});
  return within(settled(users), sessionsTimeout);
}

export async function receiveSync(e2ee: E2ee = {}, toDevice: ToDevice = {}) {
  const lists = new DeviceLists(
    due(e2ee.device_lists?.changed ?? []).map((id) => new UserId(id)),
    e2ee.device_lists?.left?.map((id) => new UserId(id)),
  );
  const fallback = e2ee.device_unused_fallback_key_types;
  const processed = await machine.receiveSyncChangesMsc4186(
    JSON.stringify(toDevice.events ?? []),
    lists,
    new Map(Object.entries(e2ee.device_one_time_keys_count ?? {})),
    fallback ? new Set(fallback) : undefined,
    decryption(),
  );
  const events = processed
    .filter(({ type }) => type === ProcessedToDeviceEventType.Decrypted || type === ProcessedToDeviceEventType.PlainText)
    .map(({ type, rawEvent }) => ({
      event: JSON.parse(rawEvent) as RawEvent,
      encrypted: type === ProcessedToDeviceEventType.Decrypted,
    }));
  for (const { event } of events) void noticeRequest(event).catch(() => {});
  if (request && events.some(({ event }) => event.type.startsWith("m.key.verification."))) void update();
  if (toDevice.next_batch && toDevice.next_batch !== since) {
    since = toDevice.next_batch;
    void writeCache(sinceKey(), since).catch(() => {});
  }
  void flush();
  return events;
}

export function receiveAccountData(events: RawEvent[]) {
  for (const event of events) accountData.set(event.type, event.content);
  if (events.some((event) => event.type.startsWith("m.secret_storage") || event.type.startsWith("m.cross_signing"))) {
    void refreshStatus();
  }
}

export async function decrypt(roomId: string, event: RawEvent): Promise<RawEvent> {
  if (event.type !== "m.room.encrypted" || !event.content?.ciphertext) return event;
  try {
    const result = await machine.decryptRoomEvent(
      JSON.stringify({ ...event, room_id: roomId }),
      new RoomId(roomId),
      decryption(),
    );
    const clear = JSON.parse(result.event) as { type: string; content: Record<string, any> };
    return { ...event, type: clear.type, content: clear.content };
  } catch (error) {
    const reason = undecryptable(error);
    if ((reason === "missing" || reason === "partial") && typeof event.content.session_id === "string")
      void recovery.recover(roomId, event.content.session_id);
    return { ...event, unsigned: { ...event.unsigned, undecryptable: reason } };
  }
}

async function downloadSession(roomId: string, sessionId: string) {
  const keys = await machine.getBackupKeys();
  const version = keys.backupVersion;
  if (!keys.decryptionKey || !version) return;
  const { session_data: data } = await api<{ session_data: SessionData }>(
    `/_matrix/client/v3/room_keys/keys/${encode(roomId)}/${encode(sessionId)}?version=${encode(version)}`,
    { signal: AbortSignal.timeout(keysTimeout) },
  );
  const session = JSON.parse(keys.decryptionKey.decryptV1(data.ephemeral, data.mac, data.ciphertext));
  await machine.importBackedUpRoomKeys(new Map([[new RoomId(roomId), new Map([[sessionId, session]])]]), () => {}, version);
}

const withheldReasons: [RegExp, Undecryptable][] = [
  [/unverified/i, "unverified"],
  [/blacklist|blocked/i, "blocked"],
  [/unauthori[sz]ed|not authori[sz]ed/i, "unauthorised"],
];

function undecryptable(error: unknown): Undecryptable {
  if (!(error instanceof MegolmDecryptionError)) return "unavailable";
  const withheld = error.maybe_withheld;
  if (withheld) return withheldReasons.find(([pattern]) => pattern.test(withheld))?.[1] ?? "unavailable";
  if (error.code === DecryptionErrorCode.UnknownMessageIndex) return "partial";
  if (error.code === DecryptionErrorCode.MissingRoomKey) return "missing";
  return "unavailable";
}

async function decryptBundled(roomId: string, event: RawEvent): Promise<RawEvent> {
  const result = await decrypt(roomId, event);
  const relations = result.unsigned?.["m.relations"];
  if (relations?.["m.replace"]?.type !== "m.room.encrypted") return result;
  const replacement = await decrypt(roomId, relations["m.replace"]);
  return { ...result, unsigned: { ...result.unsigned, "m.relations": { ...relations, "m.replace": replacement } } };
}

export async function decryptAll(roomId: string, events: RawEvent[]) {
  const result = await Promise.all(events.map((event) => decryptBundled(roomId, event)));
  const missing = (event?: RawEvent) =>
    event?.unsigned?.undecryptable === "missing" || event?.unsigned?.undecryptable === "partial";
  if (result.some((event) => missing(event) || missing(event.unsigned?.["m.relations"]?.["m.replace"]))) void flush();
  return result;
}

export function encrypt(roomId: string, type: string, content: Record<string, unknown>, room: RoomEncryption) {
  const next = (roomQueues.get(roomId) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      await shareRoomKey(roomId, room);
      return JSON.parse(
        await machine.encryptRoomEvent(new RoomId(roomId), type, JSON.stringify(content)),
      ) as Record<string, unknown>;
    });
  roomQueues.set(roomId, next);
  return next;
}

export function prepare(roomId: string, room: RoomEncryption) {
  const next = (roomQueues.get(roomId) ?? Promise.resolve()).catch(() => {}).then(() => shareRoomKey(roomId, room));
  roomQueues.set(roomId, next);
  return next;
}

export function membersChanged(roomId: string) {
  roomUsers.delete(roomId);
  memberGenerations.set(roomId, (memberGenerations.get(roomId) ?? 0) + 1);
}

async function roomMembers(roomId: string, visibility?: string) {
  const generation = memberGenerations.get(roomId) ?? 0;
  const memberships: Map<string, string> =
    roomUsers.get(roomId) ??
    (await api<{ chunk: RawEvent[] }>(`/_matrix/client/v3/rooms/${encode(roomId)}/members?not_membership=leave`).then(
      ({ chunk }) =>
        new Map(chunk.filter((event) => event.state_key).map((event) => [event.state_key!, String(event.content?.membership)])),
    ));
  if ((memberGenerations.get(roomId) ?? 0) === generation) roomUsers.set(roomId, memberships);
  const allowed = visibility === "joined" ? ["join"] : ["join", "invite"];
  return [...memberships].filter(([, membership]) => allowed.includes(membership)).map(([userId]) => userId);
}

function claimSessions(ids: UserId[]) {
  const run = claims.then(async () => {
    const claim = await machine.getMissingSessions(ids);
    if (claim) await send(claim);
  });
  claims = run.catch(() => {});
  return run;
}

async function deviceless(users: string[]) {
  const counts = await Promise.all(
    users.map(async (id) => {
      const devices = (await machine.getUserDevices(new UserId(id))).devices();
      return devices.filter((device) => id !== session.userId || device.deviceId.toString() !== session.deviceId).length;
    }),
  );
  return users.filter((_, index) => !counts[index]);
}

async function withDevices(users: string[]) {
  const empty = await deviceless(users);
  const unknown = empty.filter((id) => id !== session.userId && !looked.has(id));
  const fresh = unknown.filter((id) => !lookups.has(id));
  if (fresh.length) {
    const lookup = within(send(machine.queryKeysForUsers(fresh.map((id) => new UserId(id)))), sessionsTimeout);
    for (const id of fresh) lookups.set(id, lookup);
  }
  await Promise.all(unknown.map((id) => lookups.get(id)));
  const missing = new Set(unknown.length ? await deviceless(empty) : empty);
  return users.filter((id) => !missing.has(id));
}

export async function hasDevices(userId: string) {
  await machine.updateTrackedUsers([new UserId(userId)]);
  return (await withDevices([userId])).length > 0;
}

async function ensureSessions(users: string[]) {
  await machine.updateTrackedUsers(users.map((id) => new UserId(id)));
  void flush();
  const known = await withDevices(users);
  await within(claimSessions(known.map((id) => new UserId(id))), sessionsTimeout);
}

async function shareRoomKey(roomId: string, room: RoomEncryption) {
  const users = await roomMembers(roomId, room.visibility);
  const ids = () => users.map((id) => new UserId(id));
  await ensureSessions(users);
  const settings = new EncryptionSettings();
  settings.historyVisibility = visibilities[room.visibility ?? "shared"] ?? HistoryVisibility.Shared;
  if (room.encryption.rotation_period_ms) settings.rotationPeriod = BigInt(room.encryption.rotation_period_ms * 1000);
  if (room.encryption.rotation_period_msgs) settings.rotationPeriodMessages = BigInt(room.encryption.rotation_period_msgs);
  await Promise.all((await machine.shareRoomKey(new RoomId(roomId), ids(), settings)).map(send));
}

export async function encryptToDevice(type: string, messages: Record<string, Record<string, object>>) {
  const recipients = Object.keys(messages);
  await catchUp(recipients);
  await ensureSessions(recipients);
  const encryptFor = async (userId: string, deviceId: string, content: object) => {
    const device = await machine.getDevice(new UserId(userId), new DeviceId(deviceId));
    return device ? [[deviceId, JSON.parse(await device.encryptToDeviceEvent(type, content))]] : [];
  };
  const users = await Promise.all(
    Object.entries(messages).map(async ([userId, devices]) => {
      const encrypted = await Promise.all(
        Object.entries(devices).map(([deviceId, content]) => encryptFor(userId, deviceId, content)),
      );
      return [userId, Object.fromEntries(encrypted.flat())];
    }),
  );
  return Object.fromEntries(users) as Record<string, Record<string, object>>;
}

function deliver(outgoing: Outgoing) {
  const post = (path: string) => api(`/_matrix/client/v3${path}`, { method: "POST", body: outgoing.body });
  const put = (path: string) => api(`/_matrix/client/v3${path}`, { method: "PUT", body: outgoing.body });
  const federated = (path: string) =>
    api(`/_matrix/client/v3${path}`, {
      method: "POST",
      body: JSON.stringify({ timeout: keysTimeout, ...JSON.parse(outgoing.body) }),
      signal: AbortSignal.timeout(keysTimeout + 5000),
    });
  if (outgoing instanceof KeysUploadRequest) return post("/keys/upload");
  if (outgoing instanceof KeysQueryRequest) return federated("/keys/query");
  if (outgoing instanceof KeysClaimRequest) return federated("/keys/claim");
  if (outgoing instanceof SignatureUploadRequest) return post("/keys/signatures/upload");
  if (outgoing instanceof ToDeviceRequest) {
    return put(`/sendToDevice/${encode(outgoing.event_type)}/${encode(outgoing.txn_id)}`);
  }
  if (outgoing instanceof RoomMessageRequest) {
    return hooks.roomMessage(outgoing.room_id, outgoing.event_type, JSON.parse(outgoing.body), outgoing.txn_id);
  }
  return put(`/room_keys/keys?version=${encode(outgoing.version)}`);
}

async function transmit(outgoing: Outgoing) {
  const response = await deliver(outgoing);
  if (outgoing.id) await machine.markRequestAsSent(outgoing.id, outgoing.type, JSON.stringify(response));
}

function query(users: string[], sent: Promise<void>) {
  const pending = { users: new Set(users), done: sent.catch(() => {}) };
  queries.add(pending);
  void pending.done.then(() => {
    queries.delete(pending);
    for (const id of users) looked.add(id);
    const again = users.filter((id) => !querying(id) && stale.delete(id));
    if (again.length) void refresh(again).catch(() => {});
  });
}

async function send(outgoing: Outgoing | undefined) {
  if (!outgoing) return;
  const sent = transmit(outgoing);
  if (outgoing instanceof KeysQueryRequest) query(Object.keys(JSON.parse(outgoing.body).device_keys), sent);
  await sent;
  if (outgoing instanceof SignatureUploadRequest) await refresh(Object.keys(JSON.parse(outgoing.body)));
}

async function backupKeys(): Promise<void> {
  const backup = await machine.backupRoomKeys();
  if (!backup) return;
  await send(backup);
  await backupKeys();
}

async function sendOutgoing() {
  const requests = (await machine.outgoingRequests()) as Outgoing[];
  const results = await Promise.allSettled(requests.map(send));
  if (requests.some((request, index) => request instanceof KeysClaimRequest && results[index]?.status === "fulfilled")) {
    const pending = (await machine.outgoingRequests()) as Outgoing[];
    await Promise.allSettled(pending.filter((request) => request instanceof ToDeviceRequest).map(send));
  }
}

function backupLater() {
  if (backupScheduled) return backupQueue;
  backupScheduled = true;
  backupQueue = backupQueue
    .then(async () => {
      backupScheduled = false;
      await backupKeys().catch(async (error) => {
        if (error instanceof MatrixError && error.errcode === "M_WRONG_ROOM_KEYS_VERSION") await machine.disableBackup();
      });
      await refreshStatus();
    })
    .catch(() => {});
  return backupQueue;
}

export function flush() {
  if (!waiting) {
    waiting = queue.then(() => {
      waiting = undefined;
      return sendOutgoing();
    });
    queue = waiting.catch(() => {});
    void queue.then(backupLater);
  }
  return queue;
}

export async function resync() {
  await machine.markAllTrackedUsersAsDirty();
  await flush();
}

async function settle() {
  await flush();
  await backupLater();
}

export async function refreshStatus() {
  const [identity, device, devices, counts, backup] = await Promise.all([
    machine.getIdentity(me()),
    machine.getDevice(me(), new DeviceId(session.deviceId)),
    machine.getUserDevices(me()),
    machine.roomKeyCounts(),
    machine.isBackupEnabled(),
  ]);
  const status: CryptoStatus = {
    ready: true,
    identity: identity !== undefined,
    verified: device?.isCrossSigningTrusted() ?? false,
    recovery: accountData.get("m.secret_storage.default_key")?.key !== undefined,
    backup,
    keys: { total: counts.total, backedUp: counts.backedUp },
    sessionKey: machine.identityKeys.ed25519.toBase64(),
    version: getVersions().matrix_sdk_crypto,
    newDevices: devices
      .devices()
      .filter(
        (other) =>
          knownSince !== undefined &&
          other.deviceId.toString() !== session.deviceId &&
          !other.isDeleted() &&
          !other.isVerified() &&
          Number(other.firstTimeSeen()) > knownSince,
      )
      .map((other) => ({ id: other.deviceId.toString(), name: other.displayName })),
  };
  const serialized = JSON.stringify(status);
  if (serialized === lastStatus) return;
  lastStatus = serialized;
  hooks.status(status);
}

async function trustOf(userId: string): Promise<Trust> {
  const user = new UserId(userId);
  const [identity, devices] = await Promise.all([machine.getIdentity(user), machine.getUserDevices(user)]);
  if (!identity) return "unverified";
  if (identity instanceof OtherUserIdentity && identity.hasVerificationViolation()) return "changed";
  if (identity instanceof OtherUserIdentity && identity.identityNeedsUserApproval()) return "reset";
  if (!identity.isVerified()) return "unverified";
  const unsigned = devices.devices().some((device) => !device.isDeleted() && !device.isCrossSignedByOwner());
  return unsigned ? "warning" : "verified";
}

async function pushTrust(userIds: string[]) {
  if (!userIds.length) return;
  const entries = await Promise.all(userIds.map(async (userId) => [userId, await trustOf(userId)] as const));
  hooks.trust(Object.fromEntries(entries));
}

export async function trust(userIds: string[]) {
  const fresh = userIds.filter((userId) => !watched.has(userId));
  for (const userId of fresh) watched.add(userId);
  if (fresh.length) {
    await machine.updateTrackedUsers(fresh.map((userId) => new UserId(userId)));
    void flush();
  }
  await pushTrust(userIds);
}

export async function verifiedDevices() {
  const devices = await machine.getUserDevices(me());
  return new Set(devices.devices().filter((device) => device.isCrossSigningTrusted()).map((device) => device.deviceId.toString()));
}

async function readAccountData(type: string) {
  const known = accountData.get(type);
  if (known) return known;
  const content = await api<Record<string, any>>(accountPath(type)).catch(() => undefined);
  if (content) accountData.set(type, content);
  return content;
}

async function writeAccountData(type: string, content: Record<string, unknown>) {
  await api(accountPath(type), { method: "PUT", body: JSON.stringify(content) });
  accountData.set(type, content);
}

async function secretStorageKey(input: string) {
  const id = (await readAccountData("m.secret_storage.default_key"))?.key as string | undefined;
  const info = id ? ((await readAccountData(`m.secret_storage.key.${id}`)) as SecretKeyInfo | undefined) : undefined;
  if (!id || !info) throw new Error("This account has no recovery set up");
  const key = await Promise.resolve()
    .then(() => decodeRecoveryKey(input))
    .catch(() => {
      if (!info.passphrase) throw new Error("That recovery key is not valid");
      return passphraseKey(input, info.passphrase);
    });
  if (!(await matchesKey(key, info))) throw new Error("That recovery key does not match");
  return { id, key };
}

async function readSecret(id: string, key: Bytes, name: string) {
  const secret = (await readAccountData(name))?.encrypted?.[id] as EncryptedSecret | undefined;
  return secret ? decryptSecret(key, name, secret) : undefined;
}

export async function recover(input: string) {
  const { id, key } = await secretStorageKey(input.trim());
  const [master, selfSigning, userSigning, backup] = await Promise.all(
    Object.values(secretNames).map((name) => readSecret(id, key, name)),
  );
  if (!master && !backup) throw new Error("This recovery key holds no keys");
  if (master) {
    await machine.importCrossSigningKeys(master, selfSigning, userSigning);
    const device = await machine.getDevice(me(), new DeviceId(session.deviceId));
    if (device) await send(await device.verify());
    await machine.updateTrackedUsers([me()]);
    await send(machine.queryKeysForUsers([me()]));
  }
  if (backup) await useBackupKey(backup);
  await settle();
}

async function useBackupKey(base64: string) {
  const key = BackupDecryptionKey.fromBase64(base64);
  const info = await api<BackupInfo>("/_matrix/client/v3/room_keys/version");
  if (info.auth_data.public_key !== key.megolmV1PublicKey.publicKeyBase64) return;
  await machine.saveBackupDecryptionKey(key, info.version);
  await machine.enableBackupV1(info.auth_data.public_key, info.version);
  const { rooms } = await api<{ rooms: Record<string, { sessions: Record<string, { session_data: SessionData }> }> }>(
    `/_matrix/client/v3/room_keys/keys?version=${encode(info.version)}`,
  );
  const keys = new Map<RoomId, Map<string, unknown>>();
  for (const [roomId, room] of Object.entries(rooms)) {
    const sessions = new Map<string, unknown>();
    for (const [sessionId, { session_data: data }] of Object.entries(room.sessions)) {
      try {
        sessions.set(sessionId, JSON.parse(key.decryptV1(data.ephemeral, data.mac, data.ciphertext)));
      } catch {}
    }
    keys.set(new RoomId(roomId), sessions);
  }
  await machine.importBackedUpRoomKeys(keys, () => {}, info.version);
}

async function createBackup() {
  const backupKey = BackupDecryptionKey.createRandomKey();
  const authData = { public_key: backupKey.megolmV1PublicKey.publicKeyBase64 };
  const signatures = JSON.parse((await machine.sign(JSON.stringify(authData))).asJSON());
  const { version } = await api<{ version: string }>("/_matrix/client/v3/room_keys/version", {
    method: "POST",
    body: JSON.stringify({ algorithm: backupKey.megolmV1PublicKey.algorithm, auth_data: { ...authData, signatures } }),
  });
  await machine.saveBackupDecryptionKey(backupKey, version);
  await machine.enableBackupV1(authData.public_key, version);
  return backupKey;
}

export async function setupRecovery(password: string, reset = false) {
  const crossSigning = await machine.crossSigningStatus();
  const complete = crossSigning.hasMaster && crossSigning.hasSelfSigning && crossSigning.hasUserSigning;
  if (!reset && !complete) {
    await machine.updateTrackedUsers([me()]);
    await send(machine.queryKeysForUsers([me()]));
    if (await machine.getIdentity(me())) throw new Error("Restore with your recovery key or verify this session first");
  }
  const current = await api<BackupInfo>("/_matrix/client/v3/room_keys/version").catch((error) => {
    if (error instanceof MatrixError && error.status === 404) return undefined;
    throw error;
  });
  const saved = await machine.getBackupKeys();
  const reusable =
    current &&
    saved.backupVersion === current.version &&
    saved.decryptionKey?.megolmV1PublicKey.publicKeyBase64 === current.auth_data.public_key
      ? { key: saved.decryptionKey, version: current.version }
      : undefined;
  if (!reset && current && !reusable) throw new Error("Restore with your recovery key first");

  if (reset || !complete) {
    const bootstrap = await machine.bootstrapCrossSigning(true);
    await send(bootstrap.uploadKeysRequest as KeysUploadRequest | undefined);
    await api("/_matrix/client/v3/keys/device_signing/upload", {
      method: "POST",
      body: JSON.stringify({ ...JSON.parse(bootstrap.uploadSigningKeysRequest.body), auth: passwordAuth(session.userId, password) }),
    });
    await send(bootstrap.uploadSignaturesRequest);
  }

  const backupKey = (!reset && reusable?.key) || (await createBackup());

  const key = randomBytes(32);
  const id = [...randomBytes(16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  await writeAccountData(`m.secret_storage.key.${id}`, {
    algorithm: "m.secret_storage.v1.aes-hmac-sha2",
    name: "Recovery key",
    ...(await keyCheck(key)),
  });
  const exported = await machine.exportCrossSigningKeys();
  const secrets: [string, string | undefined][] = [
    [secretNames.master, exported?.masterKey],
    [secretNames.selfSigning, exported?.self_signing_key],
    [secretNames.userSigning, exported?.userSigningKey],
    [secretNames.backup, backupKey.toBase64()],
  ];
  for (const [name, value] of secrets) {
    if (value) await writeAccountData(name, { encrypted: { [id]: await encryptSecret(key, name, value) } });
  }
  await writeAccountData("m.secret_storage.default_key", { key: id });
  await settle();
  return encodeRecoveryKey(key);
}

const busy = () => request && (accepted || request.weStarted()) && !request.isCancelled() && !request.isDone();

const fresh = (timestamp?: number) => Date.now() - (timestamp ?? 0) < requestLifetime;

async function noticeRequest(event: RawEvent, retry = true) {
  if (event.type !== "m.key.verification.request" || event.sender !== session.userId) return;
  if (event.content.from_device === session.deviceId) return;
  if (busy()) return;
  const incoming = machine.getVerificationRequest(me(), event.content.transaction_id);
  if (incoming) return track(incoming);
  if (!retry || !fresh(event.content.timestamp)) return;
  await refresh([session.userId]).catch(() => {});
  await machine.receiveSyncChangesMsc4186(JSON.stringify([event]), new DeviceLists(), new Map(), undefined, decryption());
  await noticeRequest(event, false);
}

const requestEvent = (event: RawEvent) => event.content?.msgtype === "m.key.verification.request";

const verificationEvent = (event: RawEvent) => event.type.startsWith("m.key.verification.") || requestEvent(event);

const receiveVerificationEvent = (roomId: string, event: RawEvent) =>
  machine.receiveVerificationEvent(JSON.stringify({ ...event, room_id: roomId }), new RoomId(roomId)).catch(() => {});

const answeredElsewhere = (event: RawEvent, flowId: string) =>
  event.sender === session.userId &&
  event.content["m.relates_to"]?.event_id === flowId &&
  (event.type === "m.key.verification.cancel" ||
    (event.type === "m.key.verification.ready" && event.content.from_device !== session.deviceId));

export async function receiveRoomEvents(roomId: string, events: RawEvent[], initial = false) {
  if (initial && busy()) return;
  const flows = events.filter(verificationEvent);
  const answered = new Set(flows.map((event) => event.content["m.relates_to"]?.event_id));
  const relevant = initial ? flows.filter((event) => requestEvent(event) && !answered.has(event.event_id)) : flows;
  if (!relevant.length) return;
  for (const event of relevant) await receiveVerificationEvent(roomId, event);
  for (const event of relevant) {
    if (!requestEvent(event) || event.content.to !== session.userId) continue;
    if (!machine.getVerificationRequest(new UserId(event.sender), event.event_id!) && fresh(event.origin_server_ts)) {
      await machine.updateTrackedUsers([new UserId(event.sender)]);
      await refresh([event.sender]).catch(() => {});
      await receiveVerificationEvent(roomId, event);
    }
    const incoming = machine.getVerificationRequest(new UserId(event.sender), event.event_id!);
    if (busy() || !incoming || incoming.timedOut() || incoming.isPassive() || incoming.isCancelled() || incoming.isDone())
      continue;
    track(incoming);
  }
  const current = request;
  if (
    current &&
    !accepted &&
    !current.weStarted() &&
    !current.isCancelled() &&
    relevant.some((event) => answeredElsewhere(event, current.flowId))
  ) {
    reset();
    current.cancel();
    hooks.verification({ ...summary(current), phase: "cancelled", cancel: { code: "m.accepted", byUs: false, reason: "" } });
  }
  if (request) void update();
  void flush();
}

export async function answer(userId: string, flowId: string, accept: boolean) {
  const incoming = machine.getVerificationRequest(new UserId(userId), flowId);
  if (!incoming || incoming.isCancelled() || incoming.isDone()) return;
  if (!accept) return send(incoming.cancel());
  if (request?.flowId !== flowId) {
    if (busy()) await send(request!.cancel()).catch(() => {});
    track(incoming);
  }
  await verification("accept");
}

function follow<T extends Sas | Qr>(flow: T) {
  const owner = request;
  flow.registerChangesCallback(async () => {
    if (request === owner) await update();
  });
  return flow;
}

function reset(next?: VerificationRequest) {
  request = next;
  sas = undefined;
  qr = undefined;
  qrCode = undefined;
  qrTried = false;
  scanError = false;
  accepted = false;
}

function track(next: VerificationRequest) {
  reset(next);
  next.registerChangesCallback(async () => {
    if (request === next) await update();
  });
  void update();
}

async function update() {
  const current = request;
  if (!current) return hooks.verification(undefined);
  const flow = current.getVerification();
  if (flow instanceof Sas) {
    const acceptance = flow.accept();
    if (!sas || acceptance) sas = follow(flow);
    await send(acceptance);
  }
  if (!qr && flow instanceof Qr) qr = follow(flow);
  if (!qrTried && !sas && current.isReady()) {
    qrTried = true;
    const generated = await current.generateQrCode().catch(() => undefined);
    if (generated && request === current && !qr) {
      qr = follow(generated);
      qrCode = [...generated.toQrCode().renderIntoBuffer()];
    }
  }
  if (request !== current) return;
  const verification = describe(current);
  const silent = verification.incoming
    ? !accepted && verification.cancel?.code !== "m.accepted"
    : current.cancelInfo?.cancelCode() === "m.accepted";
  if (verification.phase === "cancelled" && silent) {
    request = undefined;
    return hooks.verification(undefined);
  }
  if (verification.phase !== "done") return hooks.verification(verification);
  await machine.requestMissingSecretsIfNeeded();
  void flush();
  const trust = verification.self ? undefined : await vouched(verification.user, verification.device);
  if (request === current) hooks.verification({ ...verification, trust });
}

async function vouched(userId: string, deviceId?: string) {
  if ((await machine.getIdentity(new UserId(userId)))?.isVerified()) return "verified";
  if (!(await machine.crossSigningStatus()).hasUserSigning) return "unverifiedHere";
  const device = deviceId && (await machine.getDevice(new UserId(userId), new DeviceId(deviceId)));
  return device && device.isCrossSignedByOwner() ? "pending" : "unverifiedThere";
}

const summary = (current: VerificationRequest) => ({
  flowId: current.flowId,
  incoming: !current.weStarted(),
  user: current.otherUserId.toString(),
  self: current.isSelfVerification(),
  device: current.otherDeviceId?.toString(),
  emoji: [],
});

function describe(current: VerificationRequest): Verification {
  const base = summary(current);
  const cancel = sas?.cancelInfo() ?? qr?.cancelInfo() ?? current.cancelInfo;
  if (cancel || current.isCancelled()) {
    return {
      ...base,
      phase: "cancelled",
      cancel: cancel && { code: cancel.cancelCode(), byUs: cancel.cancelledbyUs(), reason: cancel.reason() },
    };
  }
  if (current.isPassive()) return { ...base, phase: "cancelled", cancel: { code: "m.accepted", byUs: false, reason: "" } };
  if (sas?.isDone() || qr?.isDone() || current.isDone()) return { ...base, phase: "done" };
  if (sas?.haveWeConfirmed()) return { ...base, phase: "confirmed" };
  if (sas?.canBePresented()) {
    return {
      ...base,
      phase: "emoji",
      emoji: (sas.emoji() ?? []).map((emoji) => ({ symbol: emoji.symbol, description: emoji.description })),
      decimals: sas.supportsEmoji() ? undefined : [...(sas.decimals() ?? [])],
    };
  }
  if (sas) return { ...base, phase: "starting" };
  const scanned = qr?.state();
  if (scanned === QrState.Scanned) return { ...base, phase: "scanned" };
  if (scanned === QrState.Reciprocated || scanned === QrState.Confirmed) return { ...base, phase: "reciprocated" };
  if (!current.isReady() && !qr) return { ...base, phase: "requested" };
  return {
    ...base,
    phase: "ready",
    qr: qrCode,
    scan: current.theirSupportedMethods?.includes(VerificationMethod.QrCodeShowV1) ?? false,
    scanError,
  };
}

export async function verification(action: VerificationAction) {
  if (action === "start") {
    const identity = await machine.getIdentity(me());
    if (!(identity instanceof OwnUserIdentity)) return;
    const [next, outgoing] = await identity.requestVerification(methods);
    track(next);
    await send(outgoing);
    return;
  }
  if (!request) {
    attempt++;
    return hooks.verification(undefined);
  }
  if (action === "accept") {
    accepted = true;
    await send(request.acceptWithMethods(methods));
  }
  if (action === "emoji") {
    const started = await request.startSas();
    if (started) {
      sas = follow(started[0]);
      await send(started[1]);
    }
  }
  if (action === "confirm") {
    if (sas) for (const outgoing of await sas.confirm()) await send(outgoing);
    else await send(qr?.confirmScanning());
  }
  if (action === "mismatch") {
    await send(sas?.cancelWithCode("m.mismatched_sas") ?? qr?.cancelWithCode("m.key_mismatch") ?? request.cancel());
  }
  if (action === "cancel") await send(request.cancel());
  if (action === "close") {
    if (!request.isDone() && !request.isCancelled()) await send(request.cancel()).catch(() => {});
    reset();
  }
  await update();
  await refreshStatus();
}

export async function verifyDevice(deviceId: string) {
  const lookup = () => machine.getDevice(me(), new DeviceId(deviceId));
  if (!(await lookup())) await refresh([session.userId]);
  const device = await lookup();
  if (!device) return;
  const [next, outgoing] = device.requestVerification(methods);
  track(next);
  await send(outgoing);
}

export async function verifyUser(
  userId: string,
  post: (content: Record<string, unknown>) => Promise<{ roomId: string; eventId: string }>,
) {
  const ticket = ++attempt;
  const pending = { flowId: "", incoming: false, user: userId, self: false, emoji: [] };
  const fail = (code: string) =>
    ticket === attempt && hooks.verification({ ...pending, phase: "cancelled", cancel: { code, byUs: true, reason: "" } });
  reset();
  hooks.verification({ ...pending, phase: "requested" });
  try {
    if (!(await machine.crossSigningStatus()).hasUserSigning) return fail("unverified");
    const user = () => new UserId(userId);
    await machine.updateTrackedUsers([user()]);
    if (!(await machine.getIdentity(user()))) await send(machine.queryKeysForUsers([user()]));
    const identity = await machine.getIdentity(user());
    if (!(identity instanceof OtherUserIdentity)) return fail("no_identity");
    const { roomId, eventId } = await post(JSON.parse(identity.verificationRequestContent(methods)));
    const next = identity.requestVerification(new RoomId(roomId), new EventId(eventId), methods);
    if (ticket === attempt) track(next);
    else await send(next.cancel());
  } catch {
    fail("failed");
  }
}

export async function scanQr(data: Uint8Array) {
  const current = request;
  if (!current) return;
  try {
    const scanned = await current.scanQrCode(QrCodeScan.fromBytes(new Uint8ClampedArray(data)));
    qr = follow(scanned);
    scanError = false;
    await send(scanned.reciprocate());
  } catch {
    scanError = true;
  }
  await update();
}

export async function settleIdentity(userId: string, withdraw: boolean) {
  const identity = await machine.getIdentity(new UserId(userId));
  if (identity instanceof OtherUserIdentity) await (withdraw ? identity.withdrawVerification() : identity.pinCurrentMasterKey());
  await pushTrust([userId]);
}

export async function exportKeys(passphrase: string) {
  return OlmMachine.encryptExportedRoomKeys(await machine.exportRoomKeys(() => true), passphrase, 500000);
}

export async function importKeys(data: string, passphrase: string) {
  const keys = OlmMachine.decryptExportedRoomKeys(data, passphrase);
  const result = await machine.importExportedRoomKeys(keys, () => {});
  await settle();
  return result.importedCount;
}
