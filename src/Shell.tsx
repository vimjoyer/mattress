import { createEffect, createMemo, createSignal, Match, onCleanup, Show, Switch } from "solid-js";
import { MessagesSquare } from "lucide-solid";
import { trackUnread } from "./badge";
import { CallHost } from "./Call";
import { forgetDrafts } from "./Composer";
import { AskHost } from "./controls";
import { DevtoolsHost } from "./Devtools";
import { touch } from "./Editor";
import { ExploreHost } from "./Explore";
import { trackKeyboard } from "./keyboard";
import { Lightbox } from "./Lightbox";
import { trackNotifications } from "./notify";
import { trackPresence } from "./Presence";
import { logout, type Session } from "./matrix/api";
import { clearCache, clearCryptoStore } from "./matrix/cache";
import { openRoom, startClient, state, stopClient } from "./matrix/client";
import { saveSession, session } from "./matrix/session";
import { MenuHost } from "./menu";
import { Mentions } from "./Mentions";
import { forgetLastRoom, joinedSpace, page, roomId, setSpaceId } from "./nav";
import { RoomView } from "./Room";
import { membersPane, phone, sidebarCollapsed, sidebarPane } from "./panes";
import { Search } from "./Search";
import { membersByDefault, setSetting } from "./settings";
import { SettingsHost, settingsTarget } from "./SettingsHost";
import { Shortcuts } from "./Shortcuts";
import { Sidebar, SpaceRail } from "./Sidebar";
import { swipePanels } from "./swipe";
import { TabBar } from "./TabBar";
import "./Shell.css";

const typingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export function Shell(props: { session: Session }) {
  const target = () => (roomId() ? state.rooms[roomId()!] : undefined);
  const room = () => (joinedSpace(roomId()) ? undefined : target());
  const shown = createMemo<string | undefined>(
    (previous) => room()?.id ?? (phone() && previous && state.rooms[previous] ? previous : undefined),
  );

  const [membersSheet, setMembersSheet] = createSignal(false);
  const membersOpen = () => (phone() ? membersSheet() : membersByDefault());
  const toggleMembers = () => (phone() ? setMembersSheet(!membersSheet()) : setSetting("membersByDefault", !membersByDefault()));

  const focusComposer = (event: KeyboardEvent) => {
    if (event.defaultPrevented || settingsTarget() || state.verification || document.querySelector("[aria-modal=true]")) return;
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
  createEffect(() => joinedSpace(roomId()) && setSpaceId(roomId()));
  createEffect(() => openRoom(room() ? roomId() : undefined));
  addEventListener("keydown", focusComposer);
  onCleanup(() => removeEventListener("keydown", focusComposer));
  const tabbed = () => phone() && touch();
  let shell!: HTMLDivElement;
  createEffect(() => {
    if (!tabbed()) return;
    onCleanup(swipePanels(shell, { closedRoom: shown, setMembers: setMembersSheet }));
    onCleanup(trackKeyboard());
  });

  return (
    <div
      ref={shell}
      class="shell"
      classList={{
        "has-room": !!room() || !!page(),
        "sidebar-collapsed": sidebarCollapsed(),
        settling: sidebarPane.settling() || membersPane.settling(),
        tabbed: tabbed(),
        "tab-page": tabbed() && page() === "mentions",
      }}
      style={{ "--sidebar": `${sidebarPane.width()}px`, "--members": `${membersPane.width()}px` }}
    >
      <SpaceRail />
      <Sidebar />
      <Show when={tabbed()}>
        <TabBar />
      </Show>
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
