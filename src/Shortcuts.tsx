import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { AtSign, CheckCheck, Keyboard, Pin, Settings, SquarePen, TextSearch, Upload, Users } from "lucide-solid";
import { openComposerPicker } from "./Composer";
import { isAsking } from "./controls";
import { actionFor, bindingOf, comboOf, fixedKeys, hasModifier, keyActions, keyGroups, keyParts, type ActionId } from "./keymap";
import { markRead, state } from "./matrix/client";
import { session } from "./matrix/session";
import { closeOnBack, goToRoom, openSearch, page, roomId, setSpaceId, spaceId } from "./nav";
import { closeSettings, openSettings, settingsTarget } from "./SettingsHost";
import { roomsInSpace, topSpaces } from "./Sidebar";
import { recent, rememberRoom, Switcher, type SwitcherAction } from "./Switcher";
import { jumpToEvent } from "./Timeline";
import "./Dialog.css";
import "./Shortcuts.css";

const [switcherOpen, setSwitcherOpen] = createSignal(false);
const [sheetOpen, setSheetOpen] = createSignal(false);

export const openSwitcher = () => setSwitcherOpen(true);
export const openShortcuts = () => setSheetOpen(true);

export function Keys(props: { combo: string }) {
  return (
    <span class="key-combo">
      <For each={keyParts(props.combo)}>{(part) => <kbd>{part}</kbd>}</For>
    </span>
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
  onCleanup(closeOnBack(() => setSheetOpen(false)));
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
        aria-modal="true"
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

const roomItems = () => [...document.querySelectorAll<HTMLAnchorElement>(".room-list a.room-item")];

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
  searchRoom: () => {
    if (page() === "search") document.querySelector<HTMLInputElement>(".search-field input")?.select();
    else openSearch(page() ? undefined : roomId());
  },
  searchAll: () => openSearch(),
  settings: () => (settingsTarget() ? closeSettings() : openSettings()),
  markRead: readAndJump,
  markAllRead: markSpaceRead,
  scrollUp: () => scrollTimeline(-1),
  scrollDown: () => scrollTimeline(1),
  oldestUnread: jumpToUnread,
  focusComposer: () => composer()?.focus(),
  members: () => click(".room-header [aria-label='Members']"),
  pins: () => click(".room-header .pins-button"),
  upload: () => click(".room-main .composer [aria-label='Upload files']"),
  emoji: () => openComposerPicker("emoji"),
  gifs: () => openComposerPicker("gifs"),
  stickers: () => openComposerPicker("stickers"),
};

const switcherActions: SwitcherAction[] = [
  { id: "searchAll", icon: TextSearch, run: handlers.searchAll },
  { id: "mentions", icon: AtSign, run: handlers.mentions },
  { id: "markAllRead", icon: CheckCheck, run: handlers.markAllRead },
  { id: "members", icon: Users, room: true, run: handlers.members },
  { id: "pins", icon: Pin, room: true, run: handlers.pins },
  { id: "upload", icon: Upload, room: true, run: handlers.upload },
  { id: "settings", icon: Settings, run: handlers.settings },
  { id: "shortcuts", icon: Keyboard, run: handlers.shortcuts },
];

const typingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

const hasText = (target: EventTarget | null) =>
  (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.value !== "";

const fieldKeys: ActionId[] = ["previousSpace", "nextSpace"];

const passThrough = /^(Shift\+)?(Escape|Tab|PageUp|PageDown|F\d+)$/;

const overlayKeys: ActionId[] = ["switcher", "shortcuts"];

function blocked(id: ActionId, combo: string, event: KeyboardEvent) {
  if (isAsking() || state.verification) return true;
  if (settingsTarget()) return id !== "settings";
  if (switcherOpen() || sheetOpen()) return !overlayKeys.includes(id);
  if (!hasModifier(combo) && !passThrough.test(combo) && typingTarget(event.target)) return true;
  if (fieldKeys.includes(id) && hasText(event.target)) return true;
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
    on(roomId, (id) => id && rememberRoom(id)),
  );

  addEventListener("keydown", onKey);
  onCleanup(() => removeEventListener("keydown", onKey));

  return (
    <>
      <Show when={switcherOpen()}>
        <Switcher actions={switcherActions} onClose={() => setSwitcherOpen(false)} />
      </Show>
      <Show when={sheetOpen()}>
        <Sheet />
      </Show>
    </>
  );
}
