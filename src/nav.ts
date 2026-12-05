import { createSignal } from "solid-js";

const lastRoomKey = "mattress.room";

const fromHash = () => decodeURIComponent(location.hash.slice(1)) || undefined;

if (!location.hash) {
  const last = localStorage.getItem(lastRoomKey);
  if (last) history.replaceState(null, "", `#${encodeURIComponent(last)}`);
}

const [roomId, setRoomId] = createSignal(fromHash());
const [spaceId, setSpaceId] = createSignal<string>();

addEventListener("hashchange", () => {
  const id = fromHash();
  setRoomId(id);
  if (id) localStorage.setItem(lastRoomKey, id);
});

export { roomId, setSpaceId, spaceId };

export const roomHref = (id: string) => `#${encodeURIComponent(id)}`;

export function goToRoom(id: string | undefined) {
  if (id === roomId()) return;
  if (id) location.hash = encodeURIComponent(id);
  else history.pushState(null, "", location.pathname);
  setRoomId(id);
}

export const forgetLastRoom = () => localStorage.removeItem(lastRoomKey);

export function openSearch(_roomId?: string) {}
