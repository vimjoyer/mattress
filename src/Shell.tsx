import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { MessagesSquare } from "lucide-solid";
import { logout, type Session } from "./matrix/api";
import { clearCache } from "./matrix/cache";
import { openRoom, startClient, state, stopClient } from "./matrix/client";
import { saveSession } from "./matrix/session";
import { forgetLastRoom, roomId } from "./nav";
import { RoomView } from "./Room";
import { Shortcuts } from "./Shortcuts";
import { Sidebar, SpaceRail } from "./Sidebar";
import "./Shell.css";

const membersKey = "mattress.members";

const typingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export function Shell(props: { session: Session }) {
  const [membersOpen, setMembersOpen] = createSignal(localStorage.getItem(membersKey) === "1");
  const room = () => (roomId() ? state.rooms[roomId()!] : undefined);

  const toggleMembers = () => {
    const next = !membersOpen();
    setMembersOpen(next);
    localStorage.setItem(membersKey, next ? "1" : "0");
  };

  const focusComposer = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
    if (typingTarget(event.target)) return;
    document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
  };

  const signOut = async () => {
    stopClient();
    forgetLastRoom();
    saveSession(undefined);
    await Promise.allSettled([logout(props.session), clearCache()]);
  };

  onMount(() => startClient(props.session));
  onCleanup(stopClient);
  createEffect(() => openRoom(room() ? roomId() : undefined));
  addEventListener("keydown", focusComposer);
  onCleanup(() => removeEventListener("keydown", focusComposer));

  return (
    <div class="shell">
      <SpaceRail />
      <Sidebar onSignOut={signOut} />
      <main class="main">
        <Show
          when={room()?.id}
          keyed
          fallback={
            <div class="main-empty">
              <MessagesSquare size={56} />
            </div>
          }
        >
          {(id) => <RoomView roomId={id} membersOpen={membersOpen()} onToggleMembers={toggleMembers} />}
        </Show>
      </main>
      <Shortcuts />
    </div>
  );
}
