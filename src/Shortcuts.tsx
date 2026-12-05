import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js";
import { AtSign, CornerDownLeft, Search, SquarePen, TextSearch, type LucideProps } from "lucide-solid";
import { Avatar } from "./Avatar";
import { openComposerPicker } from "./Composer";
import { isAsking } from "./controls";
import { fuzzy, splitMarks, type FuzzyMatch } from "./fuzzy";
import { actionFor, bindingOf, comboOf, fixedKeys, hasModifier, keyActions, keyGroups, keyParts, type ActionId } from "./keymap";
import { markRead, sortedRooms, state } from "./matrix/client";
import { session } from "./matrix/session";
import type { Room } from "./matrix/types";
import { goToRoom, openSearch, page, roomId, setSpaceId, spaceId } from "./nav";
import { membersByDefault, setSetting } from "./settings";
import { closeSettings, openSettings, settingsTarget } from "./SettingsHost";
import { roomsInSpace, topSpaces } from "./Sidebar";
import { jumpToEvent } from "./Timeline";
import "./Dialog.css";
import "./Shortcuts.css";

const recentKey = "mattress.recent";
const recentLimit = 40;

type Action = { id: string; label: string; icon: (props: LucideProps) => JSX.Element; shortcut?: ActionId; run: () => void };
type Match = FuzzyMatch & { key: string; room?: Room; action?: Action };

const [switcherOpen, setSwitcherOpen] = createSignal(false);
const [sheetOpen, setSheetOpen] = createSignal(false);
const [recent, setRecent] = createSignal<string[]>(JSON.parse(localStorage.getItem(recentKey) ?? "[]"));

export const openSwitcher = () => setSwitcherOpen(true);
export const openShortcuts = () => setSheetOpen(true);

const actions: Action[] = [
  { id: "search", label: "Search", icon: TextSearch, shortcut: "searchAll", run: () => openSearch() },
  { id: "mentions", label: "Mentions", icon: AtSign, shortcut: "mentions", run: () => goToRoom("mentions") },
];

const pinned = (room: Room) => ("pinned" in room && room.pinned !== undefined ? 1 : 0);

export function Keys(props: { combo: string }) {
  return (
    <span class="key-combo">
      <For each={keyParts(props.combo)}>{(part) => <kbd>{part}</kbd>}</For>
    </span>
  );
}

export function Highlighted(props: { text: string; marks: number[] }) {
  return <For each={splitMarks(props.text, props.marks)}>{(part) => (part.mark ? <mark>{part.text}</mark> : part.text)}</For>;
}

function Switcher() {
  let input!: HTMLInputElement;
  let list!: HTMLDivElement;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);
  const restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;

  const results = createMemo<Match[]>(() => {
    const order = new Map(recent().map((id, index) => [id, index]));
    const rooms = sortedRooms().filter((room) => !room.space && room.id !== roomId());
    const recency = (room: Room) => {
      const index = order.get(room.id);
      return index === undefined ? 0 : (recentLimit - index) / recentLimit;
    };
    if (!query().trim()) {
      const recentRooms = rooms
        .map((room) => ({ key: room.id, room, score: recency(room) * 10 + pinned(room) * 2 + (room.unread ? 1 : 0), marks: [] }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 48);
      return [...recentRooms, ...actions.map((action) => ({ key: action.id, action, score: 0, marks: [] }))];
    }
    const roomMatches = rooms.flatMap((room) => {
      const match = fuzzy(room.name, query()) ?? (room.alias ? fuzzy(room.alias, query()) : undefined);
      if (!match) return [];
      const marks = fuzzy(room.name, query())?.marks ?? [];
      return [{ key: room.id, room, marks, score: match.score + recency(room) * 3 + pinned(room) * 2 }];
    });
    const actionMatches = actions.flatMap((action) => {
      const match = fuzzy(action.label, query());
      return match ? [{ key: action.id, action, ...match, score: match.score + 1 }] : [];
    });
    return [...roomMatches, ...actionMatches].sort((a, b) => b.score - a.score).slice(0, 50);
  });

  createEffect(() => {
    results();
    setActive(0);
  });

  const close = (focus = true) => {
    setSwitcherOpen(false);
    if (focus) restoreFocus?.focus();
  };

  const open = (match: Match | undefined) => {
    if (!match) return;
    close(false);
    if (match.action) match.action.run();
    else goToRoom(match.room!.id);
  };

  const move = (step: number) => {
    const count = results().length;
    if (!count) return;
    setActive((index) => (index + step + count) % count);
    list.querySelector(`[data-index="${active()}"]`)?.scrollIntoView({ block: "nearest" });
  };

  onMount(() => input.focus());

  return (
    <div class="dialog-backdrop" onPointerDown={(event) => event.target === event.currentTarget && close()}>
      <div class="switcher" role="dialog" aria-label="Quick switcher">
        <div class="switcher-search">
          <Search size={20} />
          <input
            ref={input}
            value={query()}
            placeholder="Jump to a room, person or action"
            aria-label="Jump to a room, person or action"
            aria-activedescendant={`switcher-${active()}`}
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || (event.key === "Tab" && !event.shiftKey)) {
                event.preventDefault();
                move(1);
              } else if (event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey)) {
                event.preventDefault();
                move(-1);
              } else if (event.key === "Enter") {
                event.preventDefault();
                open(results()[active()]);
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close();
              }
            }}
          />
        </div>
        <div class="switcher-list" ref={list} role="listbox">
          <For each={results()} fallback={<p class="switcher-empty">No rooms match "{query()}"</p>}>
            {(match, index) => (
              <button
                type="button"
                id={`switcher-${index()}`}
                data-index={index()}
                class="switcher-item"
                classList={{ active: active() === index(), unread: (match.room?.unread ?? 0) > 0, action: !!match.action }}
                role="option"
                aria-selected={active() === index()}
                tabIndex={-1}
                onPointerMove={() => active() !== index() && setActive(index())}
                onClick={() => open(match)}
              >
                <Show
                  when={match.room}
                  fallback={
                    <span class="switcher-icon">{match.action!.icon({ size: 17 })}</span>
                  }
                >
                  {(room) => <Avatar id={room().id} name={room().name} mxc={room().avatar} size={28} square={!room().dm} />}
                </Show>
                <span class="switcher-name">
                  <Highlighted text={match.room?.name ?? match.action!.label} marks={match.marks} />
                </span>
                <Show when={match.room?.alias}>
                  <span class="switcher-detail">{match.room!.alias}</span>
                </Show>
                <Show when={match.action?.shortcut}>
                  {(shortcut) => (
                    <span class="switcher-keys">
                      <Keys combo={bindingOf(shortcut())} />
                    </span>
                  )}
                </Show>
                <Show when={(match.room?.unread ?? 0) > 0}>
                  <span class="badge" classList={{ mention: match.room!.highlights > 0 }}>
                    {match.room!.unread > 99 ? "99+" : match.room!.unread}
                  </span>
                </Show>
                <Show when={active() === index()}>
                  <CornerDownLeft size={16} class="switcher-enter" />
                </Show>
              </button>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}

export const shortcutGroups = () =>
  keyGroups.map((title) => ({
    title,
    actions: keyActions.filter((action) => action.group === title),
    fixed: fixedKeys().filter((key) => key.group === title),
  }));

function Sheet() {
  let panel!: HTMLDivElement;
  onMount(() => panel.focus());
  const customize = () => {
    setSheetOpen(false);
    openSettings("keyboard");
  };
  return (
    <div class="dialog-backdrop" onPointerDown={(event) => event.target === event.currentTarget && setSheetOpen(false)}>
      <div
        ref={panel}
        class="sheet"
        role="dialog"
        aria-label="Keyboard shortcuts"
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          setSheetOpen(false);
        }}
      >
        <header class="sheet-header">
          <h2>Keyboard shortcuts</h2>
          <button type="button" class="button sheet-customize" aria-label="Customize" title="Customize" onClick={customize}>
            <SquarePen size={16} />
            <span>Customize</span>
          </button>
        </header>
        <div class="sheet-groups">
          <For each={shortcutGroups()}>
            {(group) => (
              <section>
                <h3>{group.title}</h3>
                <For each={group.actions}>
                  {(action) => (
                    <div class="sheet-row">
                      <span>{action.label}</span>
                      <Keys combo={bindingOf(action.id)} />
                    </div>
                  )}
                </For>
                <For each={group.fixed}>
                  {(key) => (
                    <div class="sheet-row">
                      <span>{key.label}</span>
                      <span class="sheet-keys">
                        <For each={key.keys}>{(combo) => <Keys combo={combo} />}</For>
                      </span>
                    </div>
                  )}
                </For>
              </section>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}

const roomItems = () => [...document.querySelectorAll<HTMLAnchorElement>(".room-list .room-item")];

function step(direction: 1 | -1, unread: boolean) {
  const items = roomItems();
  const current = items.findIndex((item) => item.classList.contains("active"));
  const ordered = direction > 0 ? items.slice(current + 1) : items.slice(0, Math.max(current, 0)).reverse();
  const target = ordered.find((item) => !unread || item.classList.contains("unread"));
  if (!target) return;
  target.scrollIntoView({ block: "nearest" });
  goToRoom(decodeURIComponent(target.hash.slice(1)));
}

const lastEvent = (id: string) => state.timelines[id]?.events.findLast((event) => event.id.startsWith("$"));

const timeline = () => document.querySelector<HTMLElement>(".room-main .timeline");

function readAndJump() {
  const id = roomId();
  if (!id) return;
  const last = lastEvent(id);
  if (last) markRead(id, last.id);
  timeline()?.scrollTo({ top: 0 });
}

function stepSpace(direction: 1 | -1) {
  const ids = [undefined, ...topSpaces().map((space) => space.id)];
  const next = ids.indexOf(spaceId()) + direction;
  if (next >= 0 && next < ids.length) setSpaceId(ids[next]);
}

function markSpaceRead() {
  for (const room of roomsInSpace(spaceId())) {
    const last = lastEvent(room.id);
    if (room.unread > 0 && last) markRead(room.id, last.id);
  }
}

const scrollTimeline = (direction: 1 | -1) => {
  const scroller = timeline();
  scroller?.scrollBy({ top: direction * scroller.clientHeight * 0.85 });
};

function jumpToUnread() {
  const id = roomId();
  if (!id || !state.rooms[id]) return;
  const divider = document.querySelector(".room-main .new-divider");
  if (divider) return divider.scrollIntoView({ block: "start" });
  const read = state.receipts[id]?.[session()?.userId ?? ""]?.eventId;
  if (read && state.rooms[id].unread > 0) jumpToEvent(id, read);
}

const click = (selector: string) => document.querySelector<HTMLElement>(selector)?.click();

const composer = () => document.querySelector<HTMLTextAreaElement>(".room-main .composer textarea");

const lastRoom = () => recent().find((id) => state.rooms[id]);

const handlers: Record<ActionId, () => void> = {
  switcher: () => {
    setSheetOpen(false);
    setSwitcherOpen(!switcherOpen());
  },
  shortcuts: () => {
    setSwitcherOpen(false);
    setSheetOpen(!sheetOpen());
  },
  previousRoom: () => step(-1, false),
  nextRoom: () => step(1, false),
  previousUnread: () => step(-1, true),
  nextUnread: () => step(1, true),
  previousSpace: () => stepSpace(-1),
  nextSpace: () => stepSpace(1),
  mentions: () => goToRoom(page() === "mentions" ? lastRoom() : "mentions"),
  searchRoom: () => openSearch(roomId()),
  searchAll: () => openSearch(),
  settings: () => (settingsTarget() ? closeSettings() : openSettings()),
  markRead: readAndJump,
  markAllRead: markSpaceRead,
  scrollUp: () => scrollTimeline(-1),
  scrollDown: () => scrollTimeline(1),
  oldestUnread: jumpToUnread,
  focusComposer: () => composer()?.focus(),
  members: () => setSetting("membersByDefault", !membersByDefault()),
  pins: () => click(".room-header .pins-button"),
  upload: () => click(".room-main .composer [aria-label='Upload files']"),
  emoji: () => openComposerPicker("emoji"),
  gifs: () => openComposerPicker("gifs"),
  stickers: () => openComposerPicker("stickers"),
};

const typingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

const passThrough = /^(Shift\+)?(Escape|Tab|PageUp|PageDown|F\d+)$/;

const overlayKeys: ActionId[] = ["switcher", "shortcuts"];

function blocked(id: ActionId, combo: string, event: KeyboardEvent) {
  if (isAsking() || state.verification) return true;
  if (settingsTarget()) return id !== "settings";
  if (switcherOpen() || sheetOpen()) return !overlayKeys.includes(id);
  if (!hasModifier(combo) && !passThrough.test(combo) && typingTarget(event.target)) return true;
  if (id === "focusComposer") {
    const active = document.activeElement;
    return !!active && active !== document.body && !active.matches(".message");
  }
  return false;
}

export function Shortcuts() {
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing || event.defaultPrevented) return;
    const combo = comboOf(event);
    const action = combo && actionFor(combo);
    if (!action || blocked(action.id, combo, event)) return;
    event.preventDefault();
    handlers[action.id]();
  };

  createEffect(
    on(roomId, (id) => {
      if (!id) return;
      const next = [id, ...recent().filter((entry) => entry !== id)].slice(0, recentLimit);
      setRecent(next);
      localStorage.setItem(recentKey, JSON.stringify(next));
    }),
  );

  addEventListener("keydown", onKey);
  onCleanup(() => removeEventListener("keydown", onKey));

  return (
    <>
      <Show when={switcherOpen()}>
        <Switcher />
      </Show>
      <Show when={sheetOpen()}>
        <Sheet />
      </Show>
    </>
  );
}
