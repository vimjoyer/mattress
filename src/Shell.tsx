import { createEffect, createMemo, createSignal, Match, onCleanup, Show, Switch } from "solid-js";
import { MessagesSquare } from "lucide-solid";
import { trackUnread } from "./badge";
import { DevtoolsHost } from "./Devtools";
import { trackNotifications } from "./notify";
import { trackPresence } from "./Presence";
import { logout, type Session } from "./matrix/api";
import { clearCache, clearCryptoStore } from "./matrix/cache";
import { openRoom, startClient, state, stopClient } from "./matrix/client";
import { saveSession } from "./matrix/session";
import { MenuHost } from "./menu";
import { Mentions } from "./Mentions";
import { forgetLastRoom, page, roomId } from "./nav";
import { RoomView } from "./Room";
import { membersPane, sidebarPane } from "./panes";
import { Search } from "./Search";
import { SettingsHost, settingsTarget } from "./SettingsHost";
import { Sidebar, SpaceRail } from "./Sidebar";
import "./Shell.css";

const membersKey = "mattress.members";

const typingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export function Shell(props: { session: Session }) {
  const [membersOpen, setMembersOpen] = createSignal(localStorage.getItem(membersKey) === "1");
  const room = () => (roomId() ? state.rooms[roomId()!] : undefined);
  const narrow = matchMedia("(max-width: 767px)");
  const [mobile, setMobile] = createSignal(narrow.matches);
  const shown = createMemo<string | undefined>((previous) => room()?.id ?? (mobile() ? previous : undefined));

  const toggleMembers = () => {
    const next = !membersOpen();
    setMembersOpen(next);
    localStorage.setItem(membersKey, next ? "1" : "0");
  };

  const focusComposer = (event: KeyboardEvent) => {
    if (settingsTarget() || state.verification) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
    if (typingTarget(event.target)) return;
    document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
  };

  const signOut = async () => {
    stopClient();
    forgetLastRoom();
    saveSession(undefined);
    await Promise.allSettled([logout(props.session), clearCache(), clearCryptoStore(props.session)]);
  };

  startClient(props.session);
  trackUnread();
  trackNotifications();
  trackPresence();
  onCleanup(() => {
    stopClient();
    document.title = "Mattress";
  });
  createEffect(() => openRoom(room() ? roomId() : undefined));
  const onNarrow = () => setMobile(narrow.matches);
  narrow.addEventListener("change", onNarrow);
  onCleanup(() => narrow.removeEventListener("change", onNarrow));
  addEventListener("keydown", focusComposer);
  onCleanup(() => removeEventListener("keydown", focusComposer));

  return (
    <div
      class="shell"
      classList={{ "has-room": !!room() || !!page(), settling: sidebarPane.settling() || membersPane.settling() }}
      style={{ "--sidebar": `${sidebarPane.width()}px`, "--members": `${membersPane.width()}px` }}
    >
      <SpaceRail />
      <Sidebar />
      <main class="main">
        <Switch
          fallback={
            <Show
              when={shown()}
              keyed
              fallback={
                <div class="main-empty">
                  <MessagesSquare size={56} />
                </div>
              }
            >
              {(id) => <RoomView roomId={id} membersOpen={membersOpen()} onToggleMembers={toggleMembers} />}
            </Show>
          }
        >
          <Match when={page() === "mentions"}>
            <Mentions />
          </Match>
          <Match when={page() === "search"}>
            <Search />
          </Match>
        </Switch>
      </main>
      <MenuHost />
      <DevtoolsHost />
      <SettingsHost onSignOut={signOut} />
    </div>
  );
}
