import { createEffect, createMemo, createSignal, Match, onCleanup, Show, Switch } from "solid-js";
import { MessagesSquare } from "lucide-solid";
import { trackUnread } from "./badge";
import { CallHost } from "./Call";
import { forgetDrafts } from "./Composer";
import { AskHost } from "./controls";
import { DevtoolsHost } from "./Devtools";
import { ExploreHost } from "./Explore";
import { Lightbox } from "./Lightbox";
import { trackNotifications } from "./notify";
import { trackPresence } from "./Presence";
import { logout, type Session } from "./matrix/api";
import { clearCache, clearCryptoStore } from "./matrix/cache";
import { openRoom, startClient, state, stopClient } from "./matrix/client";
import { saveSession, session } from "./matrix/session";
import { MenuHost } from "./menu";
import { Mentions } from "./Mentions";
import { forgetLastRoom, page, roomId } from "./nav";
import { RoomView } from "./Room";
import { membersPane, sidebarPane } from "./panes";
import { Search } from "./Search";
import { membersByDefault, setSetting } from "./settings";
import { SettingsHost, settingsTarget } from "./SettingsHost";
import { Shortcuts } from "./Shortcuts";
import { Sidebar, SpaceRail } from "./Sidebar";
import "./Shell.css";

const typingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export function Shell(props: { session: Session }) {
  const room = () => (roomId() ? state.rooms[roomId()!] : undefined);
  const narrow = matchMedia("(max-width: 767px)");
  const [mobile, setMobile] = createSignal(narrow.matches);
  const shown = createMemo<string | undefined>(
    (previous) => room()?.id ?? (mobile() && previous && state.rooms[previous] ? previous : undefined),
  );

  const toggleMembers = () => setSetting("membersByDefault", !membersByDefault());

  const focusComposer = (event: KeyboardEvent) => {
    if (event.defaultPrevented || settingsTarget() || state.verification) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
    if (typingTarget(event.target)) return;
    document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
  };

  const signOut = async () => {
    const current = session() ?? props.session;
    stopClient();
    forgetLastRoom();
    forgetDrafts(current.userId);
    saveSession(undefined);
    await Promise.allSettled([logout(current), clearCache(), clearCryptoStore(current)]);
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
              {(id) => <RoomView roomId={id} membersOpen={membersByDefault()} onToggleMembers={toggleMembers} />}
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
        <CallHost />
      </main>
      <MenuHost />
      <DevtoolsHost />
      <ExploreHost />
      <Lightbox roomId="" />
      <AskHost />
      <SettingsHost onSignOut={signOut} />
      <Shortcuts />
    </div>
  );
}
