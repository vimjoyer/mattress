import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { AtSign, CheckCheck, ChevronDown, Code, Compass, DoorOpen, EyeOff, Hash, House, Link, ListPlus, LoaderCircle, Palette, PanelLeftClose, PanelLeftOpen, Phone, Pin, PinOff, Plus, Search, Settings, UserPlus, Volume2, WifiOff } from "lucide-solid";
import { openAddRooms } from "./AddRooms";
import { Avatar } from "./Avatar";
import { CallBar, CallPeople, startCall } from "./Call";
import { roomLink } from "./complete";
import { ask, failed } from "./controls";
import { openDevtools } from "./Devtools";
import { openCreateRoom } from "./CreateRoom";
import { EncryptionBanner } from "./EncryptionBanner";
import { openExplore } from "./Explore";
import { spaceHierarchy } from "./matrix/actions";
import { joinAddress, leaveRoom, markRead, markUnread, orderSpaces, pinRoom, sortedRooms, state } from "./matrix/client";
import type { Room } from "./matrix/types";
import { session } from "./matrix/session";
import { byOrder, bySpaceOrder, reorder } from "./matrix/spaces";
import { dismissable, openMenu } from "./menu";
import { goToRoom, openSearch, roomHref, roomId, setSpaceId, spaceId } from "./nav";
import { NotificationBanner } from "./NotificationBanner";
import { collapseSidebar, PaneHandle, phone, sidebarCollapsed, sidebarPane } from "./panes";
import { openInvite, openStartChat } from "./People";
import { canSendState } from "./matrix/permissions";
import { StatusPanel } from "./Presence";
import { compactRoomList, confirmLeave, developerMode, dmSort, openOnPress, roomAvatars, unreadStyle } from "./settings";
import { openRoomSettings, openSettings } from "./SettingsHost";
import { sortable } from "./sortable";
import { ThemePicker } from "./ThemePicker";
import { EmojiText } from "./Twemoji";

const pressed = (event: PointerEvent) =>
  openOnPress() && event.pointerType !== "touch" && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey;

const pressOpen = (id: string) => (event: PointerEvent) => {
  if (!pressed(event)) return;
  event.preventDefault();
  goToRoom(id);
};

const upgraded = (room: Room) => {
  const next = room.replacement ? state.rooms[room.replacement] : undefined;
  return !!next && !next.invite;
};

function roomMenu(room: Room, x: number, y: number) {
  const last = state.timelines[room.id]?.events.at(-1);
  openMenu({
    x,
    y,
    items: [
      room.pinned === undefined
        ? { label: "Pin", icon: Pin, action: () => pinRoom(room.id, nextPinOrder()) }
        : { label: "Unpin", icon: PinOff, action: () => pinRoom(room.id, undefined) },
      ...(room.unread > 0 && last
        ? [{ label: "Mark as read", icon: CheckCheck, action: () => markRead(room.id, last.id) }]
        : room.invite
          ? []
          : [{ label: "Mark as unread", icon: EyeOff, action: () => markUnread(room.id) }]),
      ...(room.invite ? [] : [{ label: "Invite people", icon: UserPlus, action: () => openInvite(room.id) }]),
      {
        label: "Copy link",
        icon: Link,
        action: () => void navigator.clipboard.writeText(roomLink(room.id)),
      },
      ...(room.invite ? [] : [{ label: "Settings", icon: Settings, action: () => openRoomSettings(room.id) }]),
      ...(developerMode() ? [{ label: "Devtools", icon: Code, action: () => openDevtools(room.id) }] : []),
      {
        label: room.invite ? "Decline" : "Leave",
        icon: DoorOpen,
        danger: true,
        action: () => void leave(room),
      },
    ],
  });
}

function spaceMenu(space: Room, x: number, y: number) {
  openMenu({
    x,
    y,
    items: [
      { label: "Invite people", icon: UserPlus, action: () => openInvite(space.id) },
      {
        label: "Copy link",
        icon: Link,
        action: () => void navigator.clipboard.writeText(roomLink(space.id)),
      },
      { label: "Settings", icon: Settings, action: () => openRoomSettings(space.id) },
      ...(developerMode() ? [{ label: "Devtools", icon: Code, action: () => openDevtools(space.id) }] : []),
      { label: "Leave", icon: DoorOpen, danger: true, action: () => void leave(space) },
    ],
  });
}

async function leave(room: Room) {
  if (!room.invite && confirmLeave()) {
    const answer = await ask({ title: `Leave ${room.name}?`, confirm: "Leave", icon: DoorOpen, danger: true });
    if (answer === undefined) return;
  }
  leaveRoom(room.id).catch(failed(room.invite ? "Couldn't decline the invite" : "Couldn't leave the room"));
}

type SpaceChild = { id: string; via: string[] };

type KnownRoom = { name: string; avatar?: string; space: boolean; children: SpaceChild[] };

type PreviewRoom = { id: string; name: string; avatar?: string; via: string[] };

const [known, setKnown] = createStore<Record<string, KnownRoom>>({});
const loadedTrees = new Map<string, { signature: string; at: number }>();

function loadHierarchy(spaceId: string, signature: string) {
  const loaded = loadedTrees.get(spaceId);
  if (loaded?.signature === signature && Date.now() - loaded.at < 60_000) return;
  loadedTrees.set(spaceId, { signature, at: Date.now() });
  spaceHierarchy(spaceId).then(
    (rooms) =>
      setKnown(
        Object.fromEntries(
          rooms.map((room) => [
            room.room_id,
            {
              name: room.name || room.canonical_alias || room.room_id,
              avatar: room.avatar_url,
              space: room.room_type === "m.space",
              children: room.children_state
                .filter((child) => child.content.via?.length)
                .toSorted(bySpaceOrder)
                .map((child) => ({ id: child.state_key, via: child.content.via! })),
            },
          ]),
        ),
      ),
    () => loadedTrees.delete(spaceId),
  );
}

function forgetHierarchy() {
  loadedTrees.clear();
  setKnown(reconcile({}));
}

const childIds = (id: string) => {
  const room = state.rooms[id];
  const listed = known[id]?.children.map((child) => child.id) ?? [];
  if (!room || room.invite) return listed;
  const rank = (child: string) => (listed.includes(child) ? listed.indexOf(child) : listed.length);
  return room.children.toSorted((a, b) => rank(a) - rank(b));
};

const isSpace = (id: string) => state.rooms[id]?.space ?? known[id]?.space ?? false;

export function topSpaces() {
  const all = sortedRooms().filter((room) => room.space && !room.invite);
  const contents = new Map(all.map((space) => [space.id, spaceContents(space.id)]));
  return all
    .filter(
      (space) =>
        !all.some((parent) => contents.get(parent.id)!.has(space.id) && !contents.get(space.id)!.has(parent.id)),
    )
    .toSorted((a, b) => byOrder(a.spaceOrder, b.spaceOrder) || byOrder(a.id, b.id));
}

const moveSpace = (spaces: Room[], from: number, to: number) => {
  const changes = reorder(spaces.map((space) => space.spaceOrder), from, to);
  orderSpaces(changes.map(({ index, order }) => ({ id: spaces[index]!.id, order }))).catch(
    failed("Couldn't save the space order"),
  );
};

export function spaceContents(id: string, found = new Set<string>()) {
  for (const child of childIds(id)) {
    if (found.has(child)) continue;
    found.add(child);
    spaceContents(child, found);
  }
  return found;
}

export const mentionTotal = () => Object.values(state.rooms).reduce((total, room) => total + room.highlights, 0);

export function roomsInSpace(id: string | undefined) {
  const all = sortedRooms().filter((room) => !room.space && !upgraded(room));
  if (!id || !state.rooms[id]) return all;
  const ids = spaceContents(id);
  return all.filter((room) => ids.has(room.id));
}

function RoomItem(props: { room: Room }) {
  return (
    <>
      <a
        class="room-item"
        classList={{ active: roomId() === props.room.id, unread: props.room.unread > 0 || props.room.invite }}
        href={roomHref(props.room.id)}
        onPointerDown={pressOpen(props.room.id)}
        onContextMenu={(event) => {
          event.preventDefault();
          roomMenu(props.room, event.clientX, event.clientY);
        }}
        onClick={(event) => {
          if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          if (props.room.voice && !props.room.invite) void startCall(props.room.id);
        }}
        draggable={false}
      >
        <Show
          when={roomAvatars() || props.room.dm}
          fallback={
            <span class="room-item-icon">
              <Show when={props.room.voice} fallback={<Hash size={compactRoomList() ? 18 : 20} />}>
                <Volume2 size={compactRoomList() ? 18 : 20} />
              </Show>
            </span>
          }
        >
          <Avatar
            id={props.room.dmUser ?? props.room.id}
            name={props.room.name}
            mxc={props.room.avatar}
            size={compactRoomList() ? 24 : 32}
            square={!props.room.dm}
            presence={props.room.dm && !props.room.invite ? props.room.dmUser : undefined}
          />
        </Show>
        <span class="room-item-name">
          <EmojiText text={props.room.name} />
        </span>
        <Show when={props.room.call?.length || (props.room.voice && roomAvatars())}>
          <span class="room-item-call" classList={{ live: !!props.room.call?.length }}>
            <Show when={props.room.voice} fallback={<Phone size={14} aria-label="Call in progress" />}>
              <Volume2 size={14} />
            </Show>
          </span>
        </Show>
        <Show when={props.room.unread > 0}>
          <Show
            when={unreadStyle() === "count" || props.room.highlights > 0}
            fallback={<span class="unread-dot" aria-label="Unread" />}
          >
            <span class="badge" classList={{ mention: props.room.highlights > 0 }}>
              {props.room.unread > 99 ? "99+" : props.room.unread}
            </span>
          </Show>
        </Show>
      </a>
      <Show when={props.room.voice}>
        <CallPeople roomId={props.room.id} />
      </Show>
    </>
  );
}

function PreviewItem(props: { room: PreviewRoom }) {
  const [joining, setJoining] = createSignal(false);
  const join = () => {
    setJoining(true);
    joinAddress(props.room.id, props.room.via)
      .then(goToRoom, failed("Couldn't join the room"))
      .finally(() => setJoining(false));
  };
  return (
    <button type="button" class="room-item preview" disabled={joining()} onClick={join}>
      <Show
        when={roomAvatars()}
        fallback={
          <span class="room-item-icon">
            <Hash size={compactRoomList() ? 18 : 20} />
          </span>
        }
      >
        <Avatar id={props.room.id} name={props.room.name} mxc={props.room.avatar} size={compactRoomList() ? 24 : 32} square />
      </Show>
      <span class="room-item-name">
        <EmojiText text={props.room.name} />
      </span>
      <Show when={joining()}>
        <LoaderCircle size={16} class="spin" />
      </Show>
    </button>
  );
}

type SectionId = "invites" | "pinned" | "dms" | "rooms";

type SectionAction = { label: string; run: (anchor: HTMLElement) => void };

const collapsedKey = "mattress.collapsed";
const orderKey = "mattress.sections";
const defaultOrder: SectionId[] = ["invites", "pinned", "dms", "rooms"];
const sectionTitles: Record<SectionId, string> = {
  invites: "Invites",
  pinned: "Pinned",
  dms: "Direct messages",
  rooms: "Rooms",
};

const [collapsed, setCollapsed] = createSignal<string[]>(
  JSON.parse(localStorage.getItem(collapsedKey) ?? "[]"),
);
const storedOrder: SectionId[] = JSON.parse(localStorage.getItem(orderKey) ?? "[]");
const [sectionOrder, setSectionOrder] = createSignal<SectionId[]>([
  ...defaultOrder.filter((id) => !storedOrder.includes(id)),
  ...storedOrder.filter((id) => defaultOrder.includes(id)),
]);

const toggleCollapsed = (id: string) => {
  const next = collapsed().includes(id)
    ? collapsed().filter((other) => other !== id)
    : [...collapsed(), id];
  setCollapsed(next);
  localStorage.setItem(collapsedKey, JSON.stringify(next));
};

const moveSection = (visible: SectionId[], from: number, to: number) => {
  const moved = visible.toSpliced(from, 1).toSpliced(to, 0, visible[from]!);
  const next = [...moved, ...sectionOrder().filter((id) => !visible.includes(id))];
  setSectionOrder(next);
  localStorage.setItem(orderKey, JSON.stringify(next));
};

const nextPinOrder = () => {
  const last = Math.max(0, ...Object.values(state.rooms).map((room) => room.pinned ?? 0));
  return last + (1 - last) / 2;
};

const movePin = (pinned: Room[], from: number, to: number) => {
  const moved = pinned.toSpliced(from, 1).toSpliced(to, 0, pinned[from]!);
  const previous = moved[to - 1]?.pinned ?? 0;
  const next = moved[to + 1]?.pinned ?? 1;
  pinRoom(pinned[from]!.id, (previous + next) / 2);
};

function Section(props: {
  id: string;
  title: string;
  rooms: Room[];
  entries?: (Room | PreviewRoom)[];
  movable?: boolean;
  onSort?: (from: number, to: number) => void;
  action?: SectionAction;
}) {
  const isCollapsed = () => collapsed().includes(props.id);
  const unread = () => props.rooms.reduce((total, room) => total + room.unread, 0);
  const mentioned = () => props.rooms.some((room) => room.highlights > 0);

  return (
    <section class="room-section" classList={{ movable: props.movable }}>
      <div class="section-head">
        <button
          class="section-toggle"
          classList={{ collapsed: isCollapsed() }}
          onClick={() => toggleCollapsed(props.id)}
          aria-expanded={!isCollapsed()}
        >
          <ChevronDown size={14} />
          <EmojiText text={props.title} />
          <Show when={isCollapsed() && unread() > 0}>
            <span class="badge" classList={{ mention: mentioned() }}>
              {unread() > 99 ? "99+" : unread()}
            </span>
          </Show>
        </button>
        <Show when={props.action}>
          {(action) => (
            <button
              type="button"
              class="section-action"
              aria-label={action().label}
              title={action().label}
              onClick={(event) => action().run(event.currentTarget)}
            >
              <Plus size={16} />
            </button>
          )}
        </Show>
      </div>
      <div
        class="section-rooms"
        ref={(element) => {
          if (!props.onSort) return;
          onCleanup(
            sortable(element, {
              item: ".room-item",
              hold: true,
              onDrop: (from, to) => {
                props.onSort!(from, to);
              },
            }),
          );
        }}
      >
        <Show when={!isCollapsed()}>
          <For each={props.entries ?? props.rooms}>
            {(room) => ("via" in room ? <PreviewItem room={room} /> : <RoomItem room={room} />)}
          </For>
        </Show>
      </div>
    </section>
  );
}

export function SpaceRail() {
  const spaces = createMemo(topSpaces);
  const selectSpace = (id?: string) => {
    setSpaceId(id);
    if (sidebarCollapsed()) collapseSidebar(false);
  };
  const toggleLabel = () => sidebarCollapsed() ? "Show room list" : "Hide room list";

  const [tip, setTip] = createSignal<{ name: string; top: number }>();
  const showTip = (name: string) => (event: PointerEvent) => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setTip({ name, top: rect.top + rect.height / 2 });
  };
  const hideTip = () => setTip();

  const hasUnread = (space: Room) => [...spaceContents(space.id)].some((id) => (state.rooms[id]?.unread ?? 0) > 0);

  createEffect(() => {
    const id = spaceId();
    if (id && !state.rooms[id]) setSpaceId(undefined);
  });

  const onSpaceKey = (space: Room) => (event: KeyboardEvent & { currentTarget: HTMLButtonElement }) => {
    const direction = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!direction || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!event.currentTarget.matches(":focus-visible")) return;
    event.preventDefault();
    const from = spaces().indexOf(space);
    const to = from + direction;
    if (to < 0 || to >= spaces().length) return;
    const button = event.currentTarget;
    moveSpace(spaces(), from, to);
    button.focus();
  };

  return (
    <nav
      class="rail"
      aria-label="Spaces"
      ref={(element) =>
        onCleanup(
          sortable(element, {
            item: ".rail-item.space",
            hold: true,
            onDrop: (from, to) => moveSpace(spaces(), from, to),
          }),
        )
      }
    >
      <button
        class="rail-item home"
        classList={{ active: !spaceId() }}
        onPointerDown={(event) => pressed(event) && selectSpace()}
        onClick={() => selectSpace()}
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
            class="rail-item space"
            classList={{ active: spaceId() === space.id, unread: hasUnread(space) }}
            onPointerDown={(event) => pressed(event) && selectSpace(space.id)}
            onClick={() => selectSpace(space.id)}
            onKeyDown={onSpaceKey(space)}
            onContextMenu={(event) => {
              event.preventDefault();
              hideTip();
              spaceMenu(space, event.clientX, event.clientY);
            }}
            aria-label={space.name}
            onPointerEnter={showTip(space.name)}
            onPointerLeave={hideTip}
          >
            <Avatar id={space.id} name={space.name} mxc={space.avatar} size={44} square />
          </button>
        )}
      </For>
      <hr class="rail-divider" />
      <button
        class="rail-item action"
        onClick={() => openCreateRoom({ space: true })}
        aria-label="Create a space"
        onPointerEnter={showTip("Create a space")}
        onPointerLeave={hideTip}
      >
        <Plus size={22} />
      </button>
      <button
        class="rail-item action"
        onClick={openExplore}
        aria-label="Explore rooms"
        onPointerEnter={showTip("Explore rooms")}
        onPointerLeave={hideTip}
      >
        <Compass size={22} />
      </button>
      <Show when={!phone()}>
        <button
          class="rail-item action"
          aria-expanded={!sidebarCollapsed()}
          aria-controls="room-sidebar"
          aria-label={toggleLabel()}
          onClick={() => {
            hideTip();
            collapseSidebar(!sidebarCollapsed());
          }}
          onPointerEnter={(event) => showTip(toggleLabel())(event)}
          onPointerLeave={hideTip}
        >
          <Show when={sidebarCollapsed()} fallback={<PanelLeftClose size={22} />}>
            <PanelLeftOpen size={22} />
          </Show>
        </button>
      </Show>
      <Show when={tip()}>
        {(current) => (
          <div class="rail-tooltip" style={{ top: `${current().top}px` }} role="tooltip">
            <EmojiText text={current().name} />
          </div>
        )}
      </Show>
    </nav>
  );
}

export function Sidebar() {
  const space = () => (spaceId() ? state.rooms[spaceId()!] : undefined);

  const rooms = createMemo(() => roomsInSpace(spaceId()));

  createEffect(() => {
    const current = space();
    if (current) loadHierarchy(current.id, current.children.join());
  });
  onCleanup(forgetHierarchy);

  const mentionCount = createMemo(mentionTotal);
  const [themesOpen, setThemesOpen] = createSignal(false);
  let themeButton!: HTMLButtonElement;
  const [statusOpen, setStatusOpen] = createSignal(false);
  let statusButton!: HTMLButtonElement;
  const pinned = createMemo(() =>
    rooms()
      .filter((room) => room.pinned !== undefined && !room.invite)
      .sort((a, b) => a.pinned! - b.pinned!),
  );
  const vias = createMemo(
    () => new Map(Object.values(known).flatMap((room) => room.children.map((child): [string, string[]] => [child.id, [...child.via]]))),
  );
  const previews = (ids: string[]): PreviewRoom[] =>
    ids
      .filter((id) => !state.rooms[id] && known[id] && !known[id].space)
      .map((id) => ({ id, name: known[id]!.name, avatar: known[id]!.avatar, via: vias().get(id) ?? [] }));
  const tree = createMemo(() => {
    const top = spaceId() ? childIds(spaceId()!) : [];
    const placed = new Set(top);
    return top.filter(isSpace).map((id) => {
      const ids = [...spaceContents(id)].filter((child) => !placed.has(child) && !isSpace(child));
      ids.forEach((child) => placed.add(child));
      return { id, name: state.rooms[id]?.name ?? known[id]?.name ?? id, ids };
    });
  });
  const categorized = createMemo(() => new Set(tree().flatMap((category) => category.ids)));
  const topPreviews = createMemo(() => previews(spaceId() ? childIds(spaceId()!) : []));
  const unpinned = createMemo(() => rooms().filter((room) => room.pinned === undefined && !room.invite));
  const categories = createMemo(() => {
    const joined = new Map(unpinned().filter((room) => !room.dm).map((room): [string, Room] => [room.id, room]));
    return tree()
      .map((category) => ({
        id: category.id,
        name: category.name,
        rooms: category.ids.flatMap((id) => joined.get(id) ?? []),
        entries: category.ids.flatMap<Room | PreviewRoom>((id) => joined.get(id) ?? previews([id])),
      }))
      .filter((category) => category.entries.length);
  });
  const invites = createMemo(() => rooms().filter((room) => room.invite));
  const sectionRooms: Record<SectionId, () => Room[]> = {
    invites,
    pinned,
    dms: createMemo(() => {
      const dms = unpinned().filter((room) => room.dm);
      return dmSort() === "name" ? dms.toSorted((a, b) => a.name.localeCompare(b.name)) : dms;
    }),
    rooms: createMemo(() => unpinned().filter((room) => !room.dm && !categorized().has(room.id))),
  };
  const createRoom = () => openCreateRoom({ space: false, parent: spaceId() });
  const addRooms = (anchor: HTMLElement) => {
    const rect = anchor.getBoundingClientRect();
    openMenu({
      x: rect.left,
      y: rect.bottom + 4,
      items: [
        { label: "New room", icon: Plus, action: createRoom },
        { label: "Add existing rooms", icon: ListPlus, action: () => openAddRooms(space()!.id) },
      ],
    });
  };
  const sectionActions = (): Partial<Record<SectionId, SectionAction>> => ({
    dms: { label: "Start a chat", run: openStartChat },
    rooms: canSendState(space(), session()?.userId ?? "", "m.space.child")
      ? { label: "Add rooms", run: addRooms }
      : { label: "Create a room", run: createRoom },
  });
  const visibleSections = createMemo(() =>
    sectionOrder().filter(
      (id) => sectionRooms[id]().length || id === "rooms" || (id === "dms" && !spaceId()),
    ),
  );

  return (
    <aside id="room-sidebar" class="sidebar" classList={{ "compact-list": compactRoomList() }}>
      <PaneHandle pane={sidebarPane} side="end" label="Resize sidebar" onCollapse={() => collapseSidebar(true)} />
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
      <nav class="sidebar-nav">
        <a
          class="room-item nav-item"
          classList={{ active: roomId() === "mentions" }}
          href="#mentions"
          onPointerDown={pressOpen("mentions")}
          draggable={false}
        >
          <span class="nav-icon">
            <AtSign size={18} />
          </span>
          <span class="room-item-name">Mentions</span>
          <Show when={mentionCount()}>
            <span class="badge mention">{mentionCount() > 99 ? "99+" : mentionCount()}</span>
          </Show>
        </a>
        <a
          class="room-item nav-item"
          classList={{ active: roomId() === "search" }}
          href="#search"
          onPointerDown={(event) => pressed(event) && openSearch()}
          onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            openSearch();
          }}
          draggable={false}
        >
          <span class="nav-icon">
            <Search size={18} />
          </span>
          <span class="room-item-name">Search</span>
        </a>
      </nav>
      <div
        class="room-list"
        ref={(element) =>
          onCleanup(
            sortable(element, {
              item: ".room-section.movable",
              handle: ".section-toggle",
              hold: true,
              onDrop: (from, to) => moveSection(visibleSections(), from, to),
            }),
          )
        }
      >
        <Show when={!Object.keys(state.rooms).length && state.status !== "live"}>
          <div class="room-skeleton" aria-hidden="true">
            <For each={[62, 48, 70, 55, 40, 66, 52, 45]}>
              {(width) => (
                <div class="skeleton-row">
                  <span class="skeleton-avatar" />
                  <span class="skeleton-line" style={{ width: `${width}%` }} />
                </div>
              )}
            </For>
          </div>
        </Show>
        <For each={visibleSections()}>
          {(id) => (
            <>
              <Section
                id={id}
                title={sectionTitles[id]}
                rooms={sectionRooms[id]()}
                entries={id === "rooms" ? [...sectionRooms.rooms(), ...topPreviews()] : undefined}
                movable
                onSort={id === "pinned" ? (from, to) => movePin(pinned(), from, to) : undefined}
                action={sectionActions()[id]}
              />
              <Show when={id === "rooms"}>
                <For each={categories()}>
                  {(category) => (
                    <Section id={category.id} title={category.name} rooms={category.rooms} entries={category.entries} />
                  )}
                </For>
              </Show>
            </>
          )}
        </For>
      </div>
      <EncryptionBanner />
      <NotificationBanner />
      <CallBar />
      <footer class="me">
        <button
          ref={statusButton}
          class="me-button"
          classList={{ active: statusOpen() }}
          onClick={() => (state.presenceSupported ? setStatusOpen((open) => !open) : openSettings("account"))}
          aria-label="Status"
          aria-expanded={statusOpen()}
          title="Set status"
        >
          <Avatar
            id={session()?.userId ?? ""}
            name={state.profile.name ?? session()?.userId ?? ""}
            mxc={state.profile.avatar}
            size={36}
            presence={session()?.userId}
          />
          <span class="me-names">
            <span class="me-name">{state.profile.name ?? session()?.userId}</span>
            <span class="me-id">{state.presence[session()?.userId ?? ""]?.status ?? session()?.userId}</span>
          </span>
        </button>
        <button
          ref={themeButton}
          class="icon-button"
          classList={{ active: themesOpen() }}
          onClick={() => setThemesOpen((open) => !open)}
          aria-label="Theme"
          aria-expanded={themesOpen()}
          title="Theme"
        >
          <Palette size={18} />
        </button>
        <button class="icon-button" onClick={() => openSettings()} aria-label="Settings" title="Settings">
          <Settings size={18} />
        </button>
      </footer>
      <Show when={statusOpen()}>
        <div
          class="popover status-popover"
          ref={(element) => dismissable([element, statusButton], () => setStatusOpen(false))}
        >
          <StatusPanel />
        </div>
      </Show>
      <Show when={themesOpen()}>
        <div
          class="popover theme-popover"
          ref={(element) => dismissable([element, themeButton], () => setThemesOpen(false))}
        >
          <ThemePicker />
        </div>
      </Show>
    </aside>
  );
}
