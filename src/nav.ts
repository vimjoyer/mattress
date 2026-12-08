import { createSignal } from "solid-js";
import { state } from "./matrix/client";
import { phone } from "./panes";

const lastRoomKey = "mattress.room";

const fromHash = () => decodeURIComponent(location.hash.slice(1)) || undefined;

if (!location.hash) {
  const last = localStorage.getItem(lastRoomKey);
  if (last) history.replaceState(null, "", `#${encodeURIComponent(last)}`);
}

if (location.hash && !history.state) {
  const hash = location.hash;
  history.replaceState({}, "", location.pathname);
  history.pushState({}, "", hash);
}

const [roomId, setRoomId] = createSignal(fromHash());
const [spaceId, setSpaceId] = createSignal<string>();

function showRoom(id: string | undefined) {
  setRoomId(id);
  if (id) localStorage.setItem(lastRoomKey, id);
}

const overlays: (() => void)[] = [];
const waiting: (() => void)[] = [];
let traversing: "sync" | "user" | undefined;

const depth = (): number => history.state?.overlays ?? 0;

const traverse = (delta: number, kind: "sync" | "user") => {
  traversing = kind;
  history.go(delta);
};

function syncHistory() {
  if (traversing) return;
  const extra = depth() - overlays.length;
  if (extra > 0) return traverse(-extra, "sync");
  const step = waiting.shift();
  if (step) {
    step();
    return syncHistory();
  }
  for (let next = depth() + 1; next <= overlays.length; next++) history.pushState({ overlays: next }, "");
}

const afterHistory = (step: () => void) => {
  waiting.push(step);
  syncHistory();
};

export function closeOnBack(close: () => void) {
  const entry = () => close();
  overlays.push(entry);
  syncHistory();
  return () => {
    const index = overlays.indexOf(entry);
    if (index < 0) return;
    overlays.splice(index, 1);
    syncHistory();
  };
}

const transients = new Set<() => void>();

export function closeOnNavigate(close: () => void) {
  transients.add(close);
  return () => void transients.delete(close);
}

export const closeTransients = () => [...transients].forEach((close) => close());

export const layered = () => overlays.length > 0;

addEventListener(
  "pointerdown",
  (event) => {
    if (overlays.length && (event.target as Element).closest(".room-back")) event.stopImmediatePropagation();
  },
  true,
);

addEventListener("popstate", () => {
  showRoom(fromHash());
  const closing = traversing === "sync" ? [] : overlays.splice(depth());
  traversing = undefined;
  for (const close of closing.reverse()) close();
  syncHistory();
});

addEventListener("hashchange", () => showRoom(fromHash()));

syncHistory();

export { roomId, setSpaceId, spaceId };

export const roomHref = (id: string) => `#${encodeURIComponent(id)}`;

export const joinedSpace = (id: string | undefined) => !!id && !!state.rooms[id]?.space && !state.rooms[id]!.invite;

export function goToRoom(id: string | undefined) {
  if (joinedSpace(id)) {
    setSpaceId(id);
    if (phone()) goToRoom(undefined);
    return;
  }
  if (id === roomId()) return;
  closeTransients();
  afterHistory(() => {
    history.pushState({}, "", id ? roomHref(id) : location.pathname);
    showRoom(id);
  });
}

export const goBack = () => afterHistory(() => traverse(-1, "user"));

export const forgetLastRoom = () => localStorage.removeItem(lastRoomKey);

export const pages = ["mentions", "search"] as const;

export type Page = (typeof pages)[number];

export const page = () => pages.find((name) => name === roomId());

const [searchScope, setSearchScope] = createSignal<string>();

export { searchScope, setSearchScope };

export function openSearch(roomId?: string) {
  setSearchScope(roomId);
  goToRoom("search");
}
