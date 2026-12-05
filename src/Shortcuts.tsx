import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js";
import { AtSign, CornerDownLeft, Search, TextSearch, type LucideProps } from "lucide-solid";
import { Avatar } from "./Avatar";
import { fuzzy, splitMarks, type FuzzyMatch } from "./fuzzy";
import { markRead, sortedRooms, state } from "./matrix/client";
import type { Room } from "./matrix/types";
import { goToRoom, openSearch, roomId } from "./nav";
import "./Dialog.css";
import "./Shortcuts.css";

const recentKey = "mattress.recent";
const recentLimit = 40;

type Action = { id: string; label: string; icon: (props: LucideProps) => JSX.Element; keys?: string[]; run: () => void };
type Match = FuzzyMatch & { key: string; room?: Room; action?: Action };

const isMac = navigator.platform.startsWith("Mac");
const mod = isMac ? "⌘" : "Ctrl";

const shortcuts: { title: string; keys: [string[], string][] }[] = [
  {
    title: "Navigation",
    keys: [
      [[mod, "K"], "Quick switcher"],
      [[mod, "F"], "Search this room"],
      [[mod, "Shift", "F"], "Search all rooms"],
      [["Alt", "↑"], "Previous room"],
      [["Alt", "↓"], "Next room"],
      [["Alt", "Shift", "↑"], "Previous unread room"],
      [["Alt", "Shift", "↓"], "Next unread room"],
      [["Esc"], "Mark room read and jump to latest"],
      [[mod, "/"], "Keyboard shortcuts"],
    ],
  },
  {
    title: "Messages",
    keys: [
      [["Enter"], "Send"],
      [["Shift", "Enter"], "New line"],
      [["↑"], "Edit your last message"],
      [["Esc"], "Cancel reply or edit"],
      [[mod, "E"], "Emoji picker"],
      [[mod, "Shift", "U"], "Upload files"],
    ],
  },
  {
    title: "Composer",
    keys: [
      [["@"], "Mention someone"],
      [["#"], "Link a room"],
      [[":"], "Emoji by shortcode"],
      [["Tab"], "Accept suggestion"],
    ],
  },
];

const [switcherOpen, setSwitcherOpen] = createSignal(false);
const [sheetOpen, setSheetOpen] = createSignal(false);
const [recent, setRecent] = createSignal<string[]>(JSON.parse(localStorage.getItem(recentKey) ?? "[]"));

export const openSwitcher = () => setSwitcherOpen(true);
export const openShortcuts = () => setSheetOpen(true);

const actions: Action[] = [
  { id: "search", label: "Search", icon: TextSearch, keys: [mod, "Shift", "F"], run: () => openSearch() },
  { id: "mentions", label: "Mentions", icon: AtSign, run: () => goToRoom("mentions") },
];

const pinned = (room: Room) => ("pinned" in room && room.pinned !== undefined ? 1 : 0);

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
                <Show when={match.action?.keys}>
                  {(keys) => (
                    <span class="switcher-keys">
                      <For each={keys()}>{(key) => <kbd>{key}</kbd>}</For>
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

function Sheet() {
  let panel!: HTMLDivElement;
  onMount(() => panel.focus());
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
        <h2>Keyboard shortcuts</h2>
        <div class="sheet-groups">
          <For each={shortcuts}>
            {(group) => (
              <section>
                <h3>{group.title}</h3>
                <For each={group.keys}>
                  {([keys, label]) => (
                    <div class="sheet-row">
                      <span>{label}</span>
                      <span class="sheet-keys">
                        <For each={keys}>{(key) => <kbd>{key}</kbd>}</For>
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

function readAndJump() {
  const id = roomId();
  if (!id) return;
  const last = state.timelines[id]?.events.findLast((event) => event.id.startsWith("$"));
  if (last) markRead(id, last.id);
  document.querySelector(".timeline")?.scrollTo({ top: 0 });
}

const click = (selector: string) => document.querySelector<HTMLElement>(selector)?.click();

export function Shortcuts() {
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    const modKey = isMac ? event.metaKey : event.ctrlKey;
    const key = event.key.toLowerCase();
    if (modKey && !event.altKey && key === "k") {
      event.preventDefault();
      setSheetOpen(false);
      setSwitcherOpen(!switcherOpen());
    } else if (modKey && (key === "/" || event.code === "Slash")) {
      event.preventDefault();
      setSwitcherOpen(false);
      setSheetOpen(!sheetOpen());
    } else if (switcherOpen() || sheetOpen()) {
      return;
    } else if (event.altKey && !modKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      step(event.key === "ArrowDown" ? 1 : -1, event.shiftKey);
    } else if (modKey && !event.altKey && key === "f") {
      event.preventDefault();
      openSearch(event.shiftKey ? undefined : roomId());
    } else if (modKey && !event.shiftKey && key === "e") {
      event.preventDefault();
      click(".composer [aria-label='Emoji']");
    } else if (modKey && event.shiftKey && key === "u") {
      event.preventDefault();
      click(".composer [aria-label='Upload files']");
    } else if (event.key === "Escape" && !event.defaultPrevented && !event.ctrlKey && !event.altKey) {
      readAndJump();
    }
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
