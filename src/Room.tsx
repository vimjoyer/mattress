import { createEffect, createMemo, For, onMount, Show } from "solid-js";
import { Check, ChevronLeft, Lock, Settings, Users, X } from "lucide-solid";
import { Avatar } from "./Avatar";
import { joinRoom, leaveRoom, loadMembers, sendMessage, state, watchTrust } from "./matrix/client";
import { threadRoot } from "./compose";
import { goToRoom } from "./nav";
import { membersPane, PaneHandle } from "./panes";
import { PinsButton } from "./Pins";
import { TrustShield } from "./Presence";
import { openRoomSettings } from "./SettingsHost";
import { ThreadPanel } from "./Thread";
import { Timeline } from "./Timeline";

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

function Composer(props: { roomId: string; name: string }) {
  let input!: HTMLTextAreaElement;

  const resize = () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  };

  const send = () => {
    const body = input.value.trim();
    if (!body) return;
    sendMessage(props.roomId, { msgtype: "m.text", body });
    input.value = "";
    resize();
  };

  onMount(() => {
    if (matchMedia("(pointer: fine)").matches) input.focus();
  });

  return (
    <form
      class="composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <textarea
        ref={input}
        rows={1}
        placeholder={`Message ${props.name}`}
        aria-label={`Message ${props.name}`}
        onInput={resize}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            send();
          }
        }}
      />
    </form>
  );
}

function MemberList(props: { roomId: string }) {
  onMount(() => loadMembers(props.roomId));
  const members = createMemo(() =>
    Object.entries(state.members[props.roomId] ?? {})
      .map(([id, member]) => ({ id, name: member.name || localpart(id), avatar: member.avatar }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
  createEffect(() => {
    if (state.rooms[props.roomId]?.encrypted) watchTrust(members().map((member) => member.id));
  });

  return (
    <aside class="members" aria-label="Members">
      <h3>
        Members
        <span class="members-count">{members().length}</span>
      </h3>
      <For each={members()}>
        {(member) => (
          <div class="member">
            <Avatar id={member.id} name={member.name} mxc={member.avatar} size={32} presence={member.id} />
            <span class="member-name">{member.name}</span>
            <TrustShield roomId={props.roomId} userId={member.id} />
          </div>
        )}
      </For>
    </aside>
  );
}

function Invite(props: { roomId: string }) {
  const room = () => state.rooms[props.roomId]!;
  return (
    <div class="invite">
      <Avatar id={room().id} name={room().name} mxc={room().avatar} size={88} square={!room().dm} />
      <h2>{room().name}</h2>
      <div class="invite-actions">
        <button class="button" onClick={() => leaveRoom(props.roomId)}>
          <X size={18} />
          Decline
        </button>
        <button class="button primary" onClick={() => joinRoom(props.roomId)}>
          <Check size={18} />
          Join
        </button>
      </div>
    </div>
  );
}

export function RoomView(props: { roomId: string; membersOpen: boolean; onToggleMembers: () => void }) {
  const room = () => state.rooms[props.roomId]!;

  return (
    <section class="room">
      <header class="room-header">
        <button class="icon-button room-back" onClick={() => goToRoom(undefined)} aria-label="Back">
          <ChevronLeft size={22} />
        </button>
        <Avatar
          id={room().dmUser ?? room().id}
          name={room().name}
          mxc={room().avatar}
          size={28}
          square={!room().dm}
        />
        <h2>{room().name}</h2>
        <Show when={room().encrypted}>
          <Lock size={14} class="room-lock" aria-label="Encrypted" />
        </Show>
        <Show when={room().topic}>
          <span class="room-topic" title={room().topic}>
            {room().topic}
          </span>
        </Show>
        <div class="room-actions">
          <PinsButton roomId={props.roomId} />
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
          <button
            class="icon-button"
            onClick={() => openRoomSettings(props.roomId)}
            aria-label="Room settings"
            title="Room settings"
          >
            <Settings size={20} />
          </button>
        </div>
      </header>
      <Show when={!room().invite} fallback={<Invite roomId={props.roomId} />}>
        <div class="room-body" classList={{ "collapsing-members": membersPane.collapsing() }}>
          <div class="room-main">
            <Timeline roomId={props.roomId} name={room().name} />
            <Composer roomId={props.roomId} name={room().name} />
          </div>
          <Show
            when={threadRoot()?.roomId === props.roomId && threadRoot()}
            fallback={
              <Show when={props.membersOpen}>
                <div class="pane-edge">
                  <PaneHandle pane={membersPane} side="start" label="Resize members" onCollapse={props.onToggleMembers} />
                </div>
                <MemberList roomId={props.roomId} />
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
    </section>
  );
}
