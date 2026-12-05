import { createEffect } from "solid-js";
import { state } from "./matrix/client";

const icon = (dot: boolean) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#fabd2f"/><g transform="translate(6 6) scale(.8333)" fill="none" stroke="#181818" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/></g>${dot ? `<circle cx="25" cy="7" r="7" fill="#fb4934" stroke="#181818" stroke-width="2"/>` : ""}</svg>`,
  )}`;

export function trackUnread() {
  const link = document.querySelector<HTMLLinkElement>("link[rel=icon]")!;
  createEffect(() => {
    const rooms = Object.values(state.rooms);
    const unread = rooms.filter((room) => room.unread > 0 && !room.space).length;
    const mentions = rooms.some((room) => room.highlights > 0 || (room.dm && room.unread > 0));
    document.title = unread ? `(${unread}) Mattress` : "Mattress";
    link.href = mentions ? icon(true) : "/favicon.svg";
  });
}
