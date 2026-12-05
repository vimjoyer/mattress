import { createMemo, createSignal, For, Show } from "solid-js";
import { CheckCheck, DoorOpen, House, Link, LoaderCircle, LogOut, Pin, PinOff, WifiOff } from "lucide-solid";
import { Avatar } from "./Avatar";
import { leaveRoom, markRead, pinRoom, sortedRooms, state } from "./matrix/client";
import type { Room } from "./matrix/types";
import { session } from "./matrix/session";
import { openMenu } from "./menu";
import { goToRoom, roomHref, roomId, setSpaceId, spaceId } from "./nav";

const openOnPress = (id: string) => (event: PointerEvent) => {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
  goToRoom(id);
};

function roomMenu(room: Room, x: number, y: number) {
  const last = state.timelines[room.id]?.events.at(-1);
  openMenu({
    x,
    y,
    items: [
      room.pinned === undefined
        ? { label: "Pin", icon: Pin, action: () => pinRoom(room.id, true) }
        : { label: "Unpin", icon: PinOff, action: () => pinRoom(room.id, false) },
      ...(room.unread > 0 && last
        ? [{ label: "Mark as read", icon: CheckCheck, action: () => markRead(room.id, last.id) }]
        : []),
      {
        label: "Copy link",
        icon: Link,
        action: () => void navigator.clipboard.writeText(`https://matrix.to/#/${room.id}`),
      },
      {
        label: room.invite ? "Decline" : "Leave",
        icon: DoorOpen,
        danger: true,
        action: () => leaveRoom(room.id),
      },
    ],
  });
}

function RoomItem(props: { room: Room }) {
  return (
    <a
      class="room-item"
      classList={{ active: roomId() === props.room.id, unread: props.room.unread > 0 || props.room.invite }}
      href={roomHref(props.room.id)}
      onPointerDown={openOnPress(props.room.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        roomMenu(props.room, event.clientX, event.clientY);
      }}
      draggable={false}
    >
      <Avatar
        id={props.room.dmUser ?? props.room.id}
        name={props.room.name}
        mxc={props.room.avatar}
        size={32}
        square={!props.room.dm}
      />
      <span class="room-item-name">{props.room.name}</span>
      <Show when={props.room.unread > 0}>
        <span class="badge" classList={{ mention: props.room.highlights > 0 }}>
          {props.room.unread > 99 ? "99+" : props.room.unread}
        </span>
      </Show>
    </a>
  );
}

function Section(props: { title: string; rooms: Room[] }) {
  return (
    <Show when={props.rooms.length}>
      <section class="room-section">
        <h3>{props.title}</h3>
        <For each={props.rooms}>{(room) => <RoomItem room={room} />}</For>
      </section>
    </Show>
  );
}

export function SpaceRail() {
  const spaces = createMemo(() => {
    const all = sortedRooms().filter((room) => room.space && !room.invite);
    const nested = new Set(all.flatMap((space) => space.children));
    return all.filter((space) => !nested.has(space.id));
  });

  const [tip, setTip] = createSignal<{ name: string; top: number }>();
  const showTip = (name: string) => (event: PointerEvent) => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setTip({ name, top: rect.top + rect.height / 2 });
  };
  const hideTip = () => setTip();

  const hasUnread = (space: Room) =>
    space.children.some((id) => (state.rooms[id]?.unread ?? 0) > 0);

  return (
    <nav class="rail" aria-label="Spaces">
      <button
        class="rail-item home"
        classList={{ active: !spaceId() }}
        onPointerDown={() => setSpaceId(undefined)}
        aria-label="Home"
        onPointerEnter={showTip("Home")}
        onPointerLeave={hideTip}
      >
        <House size={22} />
      </button>
      <Show when={spaces().length}>
        <hr class="rail-divider" />
      </Show>
      <For each={spaces()}>
        {(space) => (
          <button
            class="rail-item"
            classList={{ active: spaceId() === space.id, unread: hasUnread(space) }}
            onPointerDown={() => setSpaceId(space.id)}
            aria-label={space.name}
            onPointerEnter={showTip(space.name)}
            onPointerLeave={hideTip}
          >
            <Avatar id={space.id} name={space.name} mxc={space.avatar} size={44} square />
          </button>
        )}
      </For>
      <Show when={tip()}>
        {(current) => (
          <div class="rail-tooltip" style={{ top: `${current().top}px` }} role="tooltip">
            {current().name}
          </div>
        )}
      </Show>
    </nav>
  );
}

export function Sidebar(props: { onSignOut: () => void }) {
  const space = () => (spaceId() ? state.rooms[spaceId()!] : undefined);

  const rooms = createMemo(() => {
    const current = space();
    const all = sortedRooms().filter((room) => !room.space);
    if (!current) return all;
    const ids = new Set(current.children);
    for (const child of current.children) {
      for (const id of state.rooms[child]?.children ?? []) ids.add(id);
    }
    return all.filter((room) => ids.has(room.id));
  });

  const pinned = createMemo(() =>
    rooms()
      .filter((room) => room.pinned !== undefined && !room.invite)
      .sort((a, b) => a.pinned! - b.pinned!),
  );
  const unpinned = createMemo(() => rooms().filter((room) => room.pinned === undefined && !room.invite));

  return (
    <aside class="sidebar">
      <header class="sidebar-header">
        <h2>{space()?.name ?? "Home"}</h2>
        <Show when={state.status !== "live"}>
          <span class="sync-status" title={state.status === "offline" ? "Offline" : "Connecting"}>
            <Show when={state.status === "offline"} fallback={<LoaderCircle size={16} class="spin" />}>
              <WifiOff size={16} />
            </Show>
          </span>
        </Show>
      </header>
      <div class="room-list">
        <Section title="Invites" rooms={rooms().filter((room) => room.invite)} />
        <Section title="Pinned" rooms={pinned()} />
        <Section title="Direct messages" rooms={unpinned().filter((room) => room.dm)} />
        <Section title="Rooms" rooms={unpinned().filter((room) => !room.dm)} />
      </div>
      <footer class="me">
        <Avatar
          id={session()?.userId ?? ""}
          name={state.profile.name ?? session()?.userId ?? ""}
          mxc={state.profile.avatar}
          size={36}
        />
        <div class="me-names">
          <span class="me-name">{state.profile.name ?? session()?.userId}</span>
          <span class="me-id">{session()?.userId}</span>
        </div>
        <button class="icon-button" onClick={props.onSignOut} aria-label="Sign out" title="Sign out">
          <LogOut size={18} />
        </button>
      </footer>
    </aside>
  );
}
