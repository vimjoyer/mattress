import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { AudioLines, Check, ChevronLeft, Lock, MessageSquare, Search, Settings, UserPlus, Users, X } from "lucide-solid";
import { Avatar } from "./Avatar";
import { BottomSheet } from "./BottomSheet";
import { call } from "./callState";
import { CallButton, callChat, CallView, JoinBar, setCallChat } from "./Call";
import { Composer } from "./Composer";
import { threadRoot } from "./compose";
import { failed } from "./controls";
import { copyMessages } from "./copyMessages";
import { IdentityWarning } from "./IdentityWarning";
import { touch } from "./Editor";
import { joinedMembers, joinRoom, leaveRoom, loadMembers, state, watchTrust } from "./matrix/client";
import { closeOnBack, closeOnNavigate, goBack, openSearch } from "./nav";
import { membersPane, PaneHandle, phone } from "./panes";
import { openInvite } from "./People";
import { PinsButton } from "./Pins";
import { TrustShield } from "./Presence";
import { powerLevel } from "./matrix/permissions";
import { openProfile, openUserMenu, usernameFor } from "./Profile";
import { openRoomSettings } from "./SettingsHost";
import { drawerTrack, slide } from "./swipe";
import { ThreadPanel } from "./Thread";
import { Timeline } from "./Timeline";
import { EmojiText } from "./Twemoji";

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

const roomMin = 480;

function MemberSkeleton() {
  return (
    <div class="member-skeleton" aria-hidden="true">
      <span class="skeleton-line" style={{ "--width": "5rem" }} />
      <For each={[7, 5, 9, 6, 8, 4]}>
        {(width) => (
          <div class="member">
            <span class="skeleton-avatar" />
            <span class="skeleton-line" style={{ "--width": `${width}rem` }} />
          </div>
        )}
      </For>
    </div>
  );
}

function MemberList(props: { roomId: string }) {
  onMount(() => loadMembers(props.roomId));
  const groups = createMemo(() => {
    const room = state.rooms[props.roomId];
    const members = joinedMembers(props.roomId)
      .map(([id, member]) => ({
        id,
        name: member.name || localpart(id),
        avatar: member.avatar,
        level: powerLevel(room, id),
      }))
      .sort((a, b) => b.level - a.level || a.name.localeCompare(b.name));
    return [
      { title: "Admins", members: members.filter((member) => member.level >= 100) },
      { title: "Moderators", members: members.filter((member) => member.level >= 50 && member.level < 100) },
      { title: "Members", members: members.filter((member) => member.level < 50) },
    ].filter((group) => group.members.length);
  });
  createEffect(() => {
    if (state.rooms[props.roomId]?.encrypted) watchTrust(groups().flatMap((group) => group.members.map((member) => member.id)));
  });

  return (
    <aside class="members" aria-label="Members">
      <button type="button" class="members-invite" onClick={() => openInvite(props.roomId)}>
        <UserPlus size={18} />
        Invite people
      </button>
      <Show when={groups().length} fallback={<MemberSkeleton />}>
        <For each={groups()}>
          {(group) => (
            <section>
              <h3>
                {group.title}
                <span class="members-count">{group.members.length}</span>
              </h3>
              <For each={group.members}>
                {(member) => (
                  <button
                    type="button"
                    class="member"
                    onClick={(event) => openProfile(member.id, event.currentTarget, props.roomId, "left")}
                    onContextMenu={(event) => openUserMenu(event, member.id, props.roomId)}
                  >
                    <Avatar id={member.id} name={member.name} mxc={member.avatar} size={32} presence={member.id} />
                    <span class="member-name">
                      <EmojiText text={member.name} />
                      <Show when={usernameFor(member.id, member.name)}>
                        {(username) => <span class="member-username">{username()}</span>}
                      </Show>
                    </span>
                    <TrustShield roomId={props.roomId} userId={member.id} />
                  </button>
                )}
              </For>
            </section>
          )}
        </For>
      </Show>
    </aside>
  );
}

function MemberDrawer(props: { roomId: string; onClose: () => void }) {
  let panel!: HTMLDivElement;
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    slide(drawerTrack(panel, (shown) => !shown && props.onClose()), 0, false);
  };
  onMount(() => panel.focus({ preventScroll: true }));
  onCleanup(closeOnBack(close));
  onCleanup(closeOnNavigate(props.onClose));

  return (
    <>
      <div class="drawer-shade" onClick={close} />
      <div ref={panel} class="member-drawer" role="dialog" aria-modal="true" aria-label="Members" tabIndex={-1}>
        <MemberList roomId={props.roomId} />
      </div>
    </>
  );
}

function Invite(props: { roomId: string }) {
  const room = () => state.rooms[props.roomId]!;
  return (
    <div class="invite">
      <Avatar id={room().id} name={room().name} mxc={room().avatar} size={88} square={!room().dm} />
      <h2>
        <EmojiText text={room().name} />
      </h2>
      <div class="invite-actions">
        <button class="button" onClick={() => leaveRoom(props.roomId).catch(failed("Couldn't decline the invite"))}>
          <X size={18} />
          Decline
        </button>
        <button class="button primary" onClick={() => joinRoom(props.roomId).catch(failed("Couldn't join the room"))}>
          <Check size={18} />
          Join
        </button>
      </div>
    </div>
  );
}

export const BackButton = () => (
  <button class="icon-button room-back" onClick={goBack} aria-label="Back">
    <ChevronLeft size={22} />
  </button>
);

export function RoomView(props: { roomId: string; membersOpen: boolean; onToggleMembers: () => void }) {
  const room = () => state.rooms[props.roomId]!;
  const inCall = () => call.roomId === props.roomId;
  const callView = () => !room().invite && !callChat() && (inCall() || !!room().voice);
  onMount(() => setCallChat(false));
  const [bodyWidth, setBodyWidth] = createSignal(Infinity);
  const overlay = createMemo<boolean>(
    (previous) => (membersPane.dragging() ? previous : phone() || bodyWidth() - membersPane.width() < roomMin),
    false,
  );
  createEffect(() => {
    if (phone() || !overlay() || !props.membersOpen) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!target.closest(".shell") || target.closest(".members, .room-actions [aria-label='Members']")) return;
      props.onToggleMembers();
    };
    addEventListener("pointerdown", close, true);
    onCleanup(() => removeEventListener("pointerdown", close, true));
    onCleanup(closeOnBack(props.onToggleMembers));
  });
  const measure = (element: HTMLDivElement) => {
    const observer = new ResizeObserver(([entry]) => setBodyWidth(entry!.contentRect.width));
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  };

  return (
    <section class="room">
      <header class="room-header">
        <BackButton />
        <button class="room-title" type="button" onClick={() => openRoomSettings(props.roomId)}>
          <Avatar
            id={room().dmUser ?? room().id}
            name={room().name}
            mxc={room().avatar}
            size={28}
            square={!room().dm}
          />
          <h2>
            <EmojiText text={room().name} />
          </h2>
          <Show when={room().encrypted}>
            <Lock size={14} class="room-lock" aria-label="Encrypted" />
          </Show>
        </button>
        <Show when={room().topic}>
          <span class="room-topic" title={room().topic}>
            {room().topic}
          </span>
        </Show>
        <div class="room-actions">
          <button class="icon-button" onClick={() => openSearch(props.roomId)} aria-label="Search this room" title="Search this room">
            <Search size={20} />
          </button>
          <Show when={!room().invite}>
            <Show when={inCall() || room().voice} fallback={<CallButton roomId={props.roomId} />}>
              <button
                class="icon-button"
                onClick={() => setCallChat((chat) => !chat)}
                aria-label={callChat() ? "Show call" : "Show chat"}
                title={callChat() ? "Show call" : "Show chat"}
              >
                <Show when={callChat()} fallback={<MessageSquare size={20} />}>
                  <AudioLines size={20} />
                </Show>
              </button>
            </Show>
          </Show>
          <PinsButton roomId={props.roomId} />
          <Show when={!callView()}>
            <button
              class="icon-button"
              classList={{ active: props.membersOpen }}
              onClick={props.onToggleMembers}
              aria-label="Members"
              aria-pressed={props.membersOpen}
              title="Members"
            >
              <Users size={20} />
            </button>
          </Show>
          <button
            class="icon-button room-settings"
            onClick={() => openRoomSettings(props.roomId)}
            aria-label="Room settings"
            title="Room settings"
          >
            <Settings size={20} />
          </button>
        </div>
      </header>
      <Show when={!room().invite} fallback={<Invite roomId={props.roomId} />}>
        <Show
          when={!callView()}
          fallback={
            <div class="room-body">
              <CallView roomId={props.roomId} />
            </div>
          }
        >
          <div
            ref={measure}
            class="room-body"
            onCopy={copyMessages}
            classList={{ "collapsing-members": membersPane.collapsing(), "overlay-members": overlay() }}
          >
            <div class="room-main">
              <JoinBar roomId={props.roomId} />
              <Timeline roomId={props.roomId} name={room().name} />
              <IdentityWarning roomId={props.roomId} />
              <Composer roomId={props.roomId} name={room().name} />
            </div>
            <Show
              when={threadRoot()?.roomId === props.roomId && threadRoot()}
              fallback={
                <Show when={props.membersOpen}>
                  <Show
                    when={phone()}
                    fallback={
                      <>
                        <div class="pane-edge">
                          <PaneHandle pane={membersPane} side="start" label="Resize members" onCollapse={props.onToggleMembers} />
                        </div>
                        <MemberList roomId={props.roomId} />
                      </>
                    }
                  >
                    <Show
                      when={touch()}
                      fallback={
                        <BottomSheet label="Members" onClose={props.onToggleMembers}>
                          <MemberList roomId={props.roomId} />
                        </BottomSheet>
                      }
                    >
                      <MemberDrawer roomId={props.roomId} onClose={props.onToggleMembers} />
                    </Show>
                  </Show>
                </Show>
              }
            >
              {(root) => (
                <Show when={root().eventId} keyed>
                  {(rootId) => <ThreadPanel roomId={props.roomId} rootId={rootId} />}
                </Show>
              )}
            </Show>
          </div>
        </Show>
      </Show>
    </section>
  );
}
