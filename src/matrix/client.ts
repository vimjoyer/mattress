import { createStore, produce, reconcile } from "solid-js/store";
import type { Session } from "./api";
import { sendReadReceipts } from "../settings";
import { saveSession } from "./session";
import { applyTimeline } from "./timeline";
import type {
  Calls,
  CryptoStatus,
  Member,
  Presence,
  Room,
  Status,
  Timeline,
  Trust,
  Verification,
  VerificationAction,
  WorkerCommand,
  WorkerEvent,
} from "./types";

type State = {
  rooms: Record<string, Room>;
  timelines: Record<string, Timeline>;
  members: Record<string, Record<string, Member>>;
  profile: Member;
  status: Status;
  crypto: CryptoStatus;
  verification?: Verification;
  trust: Record<string, Trust>;
  presence: Record<string, Presence>;
  presenceSupported: boolean;
};

const empty = (): State => ({
  rooms: {},
  timelines: {},
  members: {},
  profile: {},
  status: "connecting",
  crypto: { ready: false, identity: false, verified: false, recovery: false, backup: false, keys: { total: 0, backedUp: 0 } },
  trust: {},
  presence: {},
  presenceSupported: true,
});

const [state, setState] = createStore<State>(empty());
let worker: Worker | undefined;
const readUpTo = new Map<string, string>();
const replies = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
let lastCall = 0;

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
      for (const room of event.rooms) setState("rooms", room.id, reconcile(room));
      break;
    case "timeline":
      setState("timelines", event.roomId, (timeline) => applyTimeline(timeline, event.op));
      break;
    case "members":
      setState("members", event.roomId, (members) => ({ ...members, ...event.members }));
      break;
    case "profile":
      setState("profile", reconcile(event.profile));
      break;
    case "status":
      setState("status", event.status);
      break;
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
      else reply?.reject(new Error(event.error));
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
  replies.clear();
  setState(reconcile(empty()));
}

export const openRoom = (roomId: string | undefined) => command({ type: "open", roomId });

export const loadOlder = (roomId: string) => command({ type: "older", roomId });

export const loadMembers = (roomId: string) => command({ type: "members", roomId });

export const sendMessage = (roomId: string, content: Record<string, unknown>) =>
  command({ type: "send", roomId, txnId: `m${Date.now()}.${Math.random().toString(36).slice(2)}`, content });

export function markRead(roomId: string, eventId: string) {
  if (!eventId.startsWith("$") || readUpTo.get(roomId) === eventId) return;
  readUpTo.set(roomId, eventId);
  command({ type: "read", roomId, eventId, private: !sendReadReceipts() });
}

export const memberOf = (roomId: string, userId: string): Member =>
  state.members[roomId]?.[userId] ?? {};

export const joinRoom = (roomId: string) => command({ type: "join", roomId });

export const leaveRoom = (roomId: string) => command({ type: "leave", roomId });

export function pinRoom(roomId: string, order: number | undefined) {
  setState("rooms", roomId, "pinned", order);
  command({ type: "pin", roomId, order });
}

export const verify = (action: VerificationAction) => command({ type: "verification", action });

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
