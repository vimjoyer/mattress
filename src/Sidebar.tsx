import { createMemo, For, Show } from "solid-js";
import { House, LoaderCircle, LogOut, WifiOff } from "lucide-solid";
import { Avatar } from "./Avatar";
import { sortedRooms, state } from "./matrix/client";
import type { Room } from "./matrix/types";
import { session } from "./matrix/session";
import { goToRoom, roomHref, roomId, setSpaceId, spaceId } from "./nav";

const openOnPress = (id: string) => (event: PointerEvent) => {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
  goToRoom(id);
};

function RoomItem(props: { room: Room }) {
  return (
    <a
      class="room-item"
      classList={{ active: roomId() === props.room.id, unread: props.room.unread > 0 || props.room.invite }}
      href={roomHref(props.room.id)}
      onPointerDown={openOnPress(props.room.id)}
      draggable={false}
    >
      <Avatar id={props.room.id} name={props.room.name} mxc={props.room.avatar} size={32} square={!props.room.dm} />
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

  const hasUnread = (space: Room) =>
    space.children.some((id) => (state.rooms[id]?.unread ?? 0) > 0);

  return (
    <nav class="rail" aria-label="Spaces">
      <button
        class="rail-item home"
        classList={{ active: !spaceId() }}
        onPointerDown={() => setSpaceId(undefined)}
        aria-label="Home"
        title="Home"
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
            title={space.name}
          >
            <Avatar id={space.id} name={space.name} mxc={space.avatar} size={44} square />
          </button>
        )}
      </For>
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
        <Section title="Direct messages" rooms={rooms().filter((room) => room.dm && !room.invite)} />
        <Section title="Rooms" rooms={rooms().filter((room) => !room.dm && !room.invite)} />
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
