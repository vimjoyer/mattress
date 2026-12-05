import { createStore, produce, reconcile } from "solid-js/store";
import type { Session } from "./api";
import { saveSession } from "./session";
import { applyHistory, applyTimeline } from "./timeline";
import type { History, LinkPreview, Member, Receipt, Room, Status, Timeline, TimelineEvent, WorkerCommand, WorkerEvent } from "./types";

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
});

const [state, setState] = createStore<State>(empty());
let worker: Worker | undefined;
const readUpTo = new Map<string, string>();
const fetched = new Set<string>();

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
        receipts: event.receipts ?? {},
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
      for (const room of event.rooms) setState("rooms", room.id, reconcile(room));
      break;
    case "timeline":
      setState("timelines", event.roomId, (timeline) => applyTimeline(timeline, event.op));
      break;
    case "members":
      setState("members", event.roomId, (members) => ({ ...members, ...event.members }));
      break;
    case "event":
      setState("events", event.eventId, event.event);
      break;
    case "receipts":
      setState("receipts", event.roomId, (receipts) => ({ ...receipts, ...event.receipts }));
      break;
    case "history":
      setState("history", event.roomId, (history) => applyHistory(history, event.op));
      break;
    case "thread":
      setState("threads", event.rootId, event.events);
      break;
    case "preview":
      setState("previews", event.url, event.preview);
      break;
    case "typing":
      setState("typing", event.roomId, event.userIds);
      break;
    case "profile":
      setState("profile", reconcile(event.profile));
      break;
    case "status":
      setState("status", event.status);
      break;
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
  fetched.clear();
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

export const cancelUpload = (_txnId: string) => {};

export const markUnread = (roomId: string) => command({ type: "markUnread", roomId });

export const loadContext = (roomId: string, eventId: string) => command({ type: "context", roomId, eventId });

export const loadPage = (roomId: string, from: string, dir: "b" | "f") => command({ type: "page", roomId, from, dir });

export const leaveHistory = (roomId: string) => setState("history", roomId, undefined);

export const setPinned = (roomId: string, pinned: string[]) => command({ type: "pin", roomId, pinned });

export const loadThread = (roomId: string, rootId: string) => command({ type: "thread", roomId, rootId });

const previewRequests = new Set<string>();

export function loadPreview(url: string) {
  if (previewRequests.has(url)) return;
  previewRequests.add(url);
  command({ type: "preview", url });
}

export function fetchEvent(roomId: string, eventId: string) {
  if (fetched.has(eventId)) return;
  fetched.add(eventId);
  command({ type: "fetch", roomId, eventId });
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
