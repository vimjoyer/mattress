import { createStore, produce, reconcile } from "solid-js/store";
import type { Session } from "./api";
import { saveSession } from "./session";
import { applyTimeline } from "./timeline";
import type { Member, Pack, RemoteFile, Room, Status, Timeline, WorkerCommand, WorkerEvent } from "./types";

type State = {
  rooms: Record<string, Room>;
  timelines: Record<string, Timeline>;
  members: Record<string, Record<string, Member>>;
  profile: Member;
  status: Status;
  packs: Record<string, Pack[]>;
  ignored: string[];
};

const empty = (): State => ({ rooms: {}, timelines: {}, members: {}, profile: {}, status: "connecting", packs: {}, ignored: [] });

const [state, setState] = createStore<State>(empty());
let worker: Worker | undefined;
const readUpTo = new Map<string, string>();
const directWaiters = new Map<string, (roomId?: string) => void>();
const calls = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
let nextCall = 0;
const previews = new Map<string, { roomId: string; url: string }>();

export { state };

export const sortedRooms = () => Object.values(state.rooms).sort((a, b) => b.bump - a.bump);

const command = (message: WorkerCommand) => worker?.postMessage(message);

function handle(event: WorkerEvent) {
  switch (event.type) {
    case "snapshot":
      setState({
        rooms: Object.fromEntries(event.rooms.map((room) => [room.id, room])),
        timelines: event.timelines,
        members: event.members,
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
      setState("timelines", event.roomId, (timeline) => applyTimeline(timeline, event.op));
      if (event.op.mode === "remove") for (const removed of event.op.events) releasePreview(removed.txnId);
      break;
    case "members":
      setState("members", event.roomId, (members) => ({ ...members, ...event.members }));
      break;
    case "profile":
      setState("profile", reconcile(event.profile));
      break;
    case "ignored":
      setState("ignored", event.users);
      break;
    case "packs":
      setState("packs", event.scope, event.packs);
      break;
    case "status":
      setState("status", event.status);
      break;
    case "dm":
      directWaiters.get(event.userId)?.(event.roomId);
      directWaiters.delete(event.userId);
      break;
    case "called": {
      const pending = calls.get(event.id);
      calls.delete(event.id);
      if (event.error === undefined) pending?.resolve(event.result);
      else pending?.reject(new Error(event.error));
      break;
    }
    case "signedOut":
      saveSession(undefined);
      break;
  }
}

export function startClient(session: Session) {
  worker = new Worker(new URL("./sync.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<WorkerEvent>) => handle(event.data);
  command({ type: "start", session });
}

export function stopClient() {
  worker?.terminate();
  worker = undefined;
  readUpTo.clear();
  releasePreviews(() => true);
  setState(reconcile(empty()));
}

export const openRoom = (roomId: string | undefined) => command({ type: "open", roomId });

export const loadOlder = (roomId: string) => command({ type: "older", roomId });

export const loadMembers = (roomId: string) => command({ type: "members", roomId });

const newTxnId = () => `m${Date.now()}.${Math.random().toString(36).slice(2)}`;

export const sendMessage = (roomId: string, content: Record<string, unknown>) =>
  command({ type: "send", roomId, txnId: newTxnId(), content });

export function uploadFile(roomId: string, file: File, content: Record<string, unknown> = {}) {
  const txnId = newTxnId();
  const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined;
  if (preview) previews.set(txnId, { roomId, url: preview });
  command({ type: "upload", roomId, txnId, file, content });
}

export function sendRemoteFile(roomId: string, file: RemoteFile, preview: string, content: Record<string, unknown> = {}) {
  const txnId = newTxnId();
  previews.set(txnId, { roomId, url: preview });
  command({ type: "upload", roomId, txnId, file, content });
}

export const cancelUpload = (txnId: string) => command({ type: "cancel", txnId });

export const previewFor = (txnId?: string) => (txnId ? previews.get(txnId)?.url : undefined);

export function releasePreview(txnId?: string) {
  const preview = txnId ? previews.get(txnId) : undefined;
  if (!preview) return;
  URL.revokeObjectURL(preview.url);
  previews.delete(txnId!);
}

function releasePreviews(matches: (preview: { roomId: string; url: string }) => boolean) {
  for (const [txnId, preview] of previews) if (matches(preview)) releasePreview(txnId);
}

export function markRead(roomId: string, eventId: string) {
  if (!eventId.startsWith("$") || readUpTo.get(roomId) === eventId) return;
  readUpTo.set(roomId, eventId);
  command({ type: "read", roomId, eventId });
}

export const memberOf = (roomId: string, userId: string): Member =>
  state.members[roomId]?.[userId] ?? {};

export const joinRoom = (roomId: string) => command({ type: "join", roomId });

export const leaveRoom = (roomId: string) => command({ type: "leave", roomId });

export const openDirect = (userId: string) =>
  new Promise<string | undefined>((resolve) => {
    directWaiters.set(userId, resolve);
    command({ type: "dm", userId });
  });

const request = <T>(message: (id: number) => WorkerCommand) =>
  new Promise<T>((resolve, reject) => {
    const id = ++nextCall;
    calls.set(id, { resolve: resolve as (result: unknown) => void, reject });
    command(message(id));
  });

export const call = <T = unknown>(method: string, path: string, body?: unknown) =>
  request<T>((id) => ({ type: "call", id, method, path, body }));

export const uploadMedia = (file: File) =>
  request<{ url: string; info: Record<string, unknown> }>((id) => ({ type: "media", id, file }));

export const fetchJson = <T = unknown>(url: string) => request<T>((id) => ({ type: "fetch", id, url }));
