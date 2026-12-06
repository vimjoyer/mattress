import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { CornerDownLeft, Search, SearchX, type LucideProps } from "lucide-solid";
import { Avatar } from "./Avatar";
import { BottomSheet } from "./BottomSheet";
import { fuzzy, splitMarks } from "./fuzzy";
import { bindingOf, keyActions, keyParts, type ActionId } from "./keymap";
import { openDirect, sortedRooms, state } from "./matrix/client";
import { session } from "./matrix/session";
import type { Room } from "./matrix/types";
import { closeOnBack, closeOnNavigate, goToRoom, roomId } from "./nav";
import { phone } from "./panes";
import "./Switcher.css";

const recentKey = "mattress.recent";
const recentLimit = 40;

const [recent, setRecent] = createSignal<string[]>(JSON.parse(localStorage.getItem(recentKey) ?? "[]"));

export { recent };

export function rememberRoom(id: string) {
  const next = [id, ...recent().filter((entry) => entry !== id)].slice(0, recentLimit);
  setRecent(next);
  localStorage.setItem(recentKey, JSON.stringify(next));
}

export type SwitcherAction = { id: ActionId; icon: (props: LucideProps) => JSX.Element; room?: boolean; run: () => void };

type Kind = "room" | "person" | "action";

type Item = {
  key: string;
  kind: Kind;
  name: string;
  marks: number[];
  context?: string;
  contextMarks?: number[];
  score: number;
  avatarId?: string;
  avatar?: string;
  room?: Room;
  userId?: string;
  action?: SwitcherAction;
};

type Section = { title: string; items: (Item & { index: number })[] };

const prefixes: { prefix: string; kind: Kind; label: string }[] = [
  { prefix: "@", kind: "person", label: "People" },
  { prefix: "#", kind: "room", label: "Rooms" },
  { prefix: ">", kind: "action", label: "Actions" },
];

const titles: Record<Kind, string> = { room: "Rooms", person: "People", action: "Actions" };
const limits: Record<Kind, number> = { room: 30, person: 30, action: 12 };

const labels = new Map(keyActions.map((action) => [action.id, action.label]));

function Highlighted(props: { text: string; marks?: number[] }) {
  return (
    <For each={splitMarks(props.text, props.marks ?? [])}>
      {(part) => (part.mark ? <mark class="switcher-mark">{part.text}</mark> : part.text)}
    </For>
  );
}

export function Switcher(props: { actions: SwitcherAction[]; onClose: () => void }) {
  let input!: HTMLInputElement;
  let list!: HTMLDivElement;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);
  const restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;

  const scope = () => prefixes.find((entry) => query().startsWith(entry.prefix));
  const text = () => (scope() ? query().slice(1) : query()).trim();
  const inRoom = () => !!state.rooms[roomId() ?? ""];

  const spaceNames = createMemo(() => {
    const names = new Map<string, string>();
    for (const space of sortedRooms().filter((room) => room.space))
      for (const child of space.children) if (!names.has(child)) names.set(child, space.name);
    return names;
  });

  const recency = createMemo(() => new Map(recent().map((id, index) => [id, (recentLimit - index) / recentLimit])));

  const rooms = () => sortedRooms().filter((room) => !room.space && room.id !== roomId());

  const roomItem = (room: Room): Item => ({
    key: room.id,
    kind: room.dm ? "person" : "room",
    name: room.name,
    marks: [],
    context: room.dm ? room.dmUser : (spaceNames().get(room.id) ?? room.alias),
    score: (recency().get(room.id) ?? 0) * 3 + (room.pinned === undefined ? 0 : 1),
    avatarId: room.dmUser ?? room.id,
    avatar: room.avatar,
    room,
  });

  const actionItem = (action: SwitcherAction): Item => ({
    key: action.id,
    kind: "action",
    name: labels.get(action.id) ?? action.id,
    marks: [],
    score: 0,
    action,
  });

  const people = createMemo(() => {
    const me = session()?.userId;
    const found = new Map<string, { name: string; avatar?: string; room?: Room }>();
    for (const room of sortedRooms())
      if (room.dm && room.dmUser && !room.invite) found.set(room.dmUser, { name: room.name, avatar: room.avatar, room });
    for (const members of Object.values(state.members))
      for (const [userId, member] of Object.entries(members))
        if (userId !== me && !found.has(userId)) found.set(userId, { name: member.name || userId, avatar: member.avatar });
    return [...found].map(([userId, person]) => ({ userId, ...person }));
  });

  const match = (kind: Kind): Item[] => {
    const needle = text();
    if (kind === "action")
      return props.actions
        .filter((action) => !action.room || inRoom())
        .flatMap((action) => {
          const item = actionItem(action);
          const found = fuzzy(item.name, needle);
          return found ? [{ ...item, ...found }] : [];
        });
    if (kind === "room")
      return rooms()
        .filter((room) => !room.dm)
        .flatMap((room) => {
          const item = roomItem(room);
          const name = fuzzy(room.name, needle);
          const alias = room.alias ? fuzzy(room.alias, needle) : undefined;
          const top = name && (!alias || name.score >= alias.score) ? name : alias;
          if (!top) return [];
          return [{ ...item, marks: name?.marks ?? [], contextMarks: item.context === room.alias ? alias?.marks : undefined, score: top.score + item.score }];
        });
    return people()
      .filter((person) => person.room?.id !== roomId())
      .flatMap((person) => {
        const name = fuzzy(person.name, needle);
        const id = fuzzy(person.userId, needle);
        const top = name && (!id || name.score >= id.score) ? name : id;
        if (!top) return [];
        return [
          {
            key: person.userId,
            kind: "person" as const,
            name: person.name,
            marks: name?.marks ?? [],
            context: person.userId,
            contextMarks: id?.marks,
            score: top.score + (person.room ? 1 + (recency().get(person.room.id) ?? 0) * 3 : 0),
            avatarId: person.userId,
            avatar: person.avatar,
            room: person.room,
            userId: person.userId,
          },
        ];
      });
  };

  const browse = (): { title: string; items: Item[] }[] => {
    const kind = scope()?.kind;
    if (kind === "action") return [{ title: titles.action, items: match("action") }];
    if (kind) return [{ title: titles[kind], items: rooms().filter((room) => (kind === "person") === room.dm).map(roomItem) }];
    const recentRooms = recent()
      .map((id) => state.rooms[id])
      .filter((room): room is Room => !!room && !room.space && !room.invite && room.id !== roomId())
      .slice(0, 8);
    const seen = new Set(recentRooms.map((room) => room.id));
    const unread = rooms().filter((room) => room.unread > 0 && !room.invite && !seen.has(room.id));
    const fallback = recentRooms.length ? recentRooms : rooms().filter((room) => !room.invite).slice(0, 8);
    return [
      { title: "Recent", items: fallback.map(roomItem) },
      { title: "Unread", items: unread.map(roomItem) },
    ];
  };

  const search = () => {
    const kinds = scope() ? [scope()!.kind] : (["room", "person", "action"] as Kind[]);
    return kinds
      .map((kind) => ({
        title: titles[kind],
        items: match(kind)
          .sort((a, b) => b.score - a.score)
          .slice(0, limits[kind]),
      }))
      .sort((a, b) => (b.items[0]?.score ?? -Infinity) - (a.items[0]?.score ?? -Infinity));
  };

  const sections = createMemo<Section[]>(() => {
    let index = 0;
    return (text() ? search() : browse())
      .filter((section) => section.items.length)
      .map((section) => ({ title: section.title, items: section.items.map((item) => ({ ...item, index: index++ })) }));
  });

  const items = createMemo(() => sections().flatMap((section) => section.items));

  createEffect(() => {
    items();
    setActive(0);
    list.scrollTop = 0;
  });

  const close = (focus = true) => {
    props.onClose();
    if (focus) restoreFocus?.focus();
  };

  const open = (item: Item | undefined) => {
    if (!item) return;
    close(false);
    if (item.action) item.action.run();
    else if (item.room) goToRoom(item.room.id);
    else if (item.userId) void openDirect(item.userId).then((id) => id && goToRoom(id));
  };

  const move = (step: number) => {
    const count = items().length;
    if (!count) return;
    setActive((index) => (index + step + count) % count);
    list.querySelector(`[data-index="${active()}"]`)?.scrollIntoView({ block: "nearest" });
  };

  const usePrefix = (prefix: string) => {
    const next = scope()?.prefix === prefix ? text() : `${prefix}${text()}`;
    setQuery(next);
    input.value = next;
    input.focus();
  };

  onMount(() => input.focus());
  if (!phone()) {
    onCleanup(closeOnBack(props.onClose));
    onCleanup(closeOnNavigate(props.onClose));
  }

  const panel = (
    <div class="switcher" role="dialog" aria-modal="true" aria-label="Quick switcher">
      <label class="switcher-search">
        <Search size={20} />
        <input
          ref={input}
          value={query()}
          placeholder="Where would you like to go?"
          aria-label="Search rooms, people and actions"
          aria-activedescendant={`switcher-${active()}`}
          spellcheck={false}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.isComposing) return;
            if (event.key === "ArrowDown" || (event.key === "Tab" && !event.shiftKey)) {
              event.preventDefault();
              move(1);
            } else if (event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey)) {
              event.preventDefault();
              move(-1);
            } else if (event.key === "Enter") {
              event.preventDefault();
              open(items()[active()]);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close();
            }
          }}
        />
      </label>
      <div class="switcher-list" ref={list} role="listbox">
        <Show
          when={items().length}
          fallback={
            <div class="switcher-empty">
              <SearchX size={28} />
              <span>No results for "{text()}"</span>
            </div>
          }
        >
          <For each={sections()}>
            {(section) => (
              <>
                <div class="switcher-heading">{section.title}</div>
                <For each={section.items}>
                  {(item) => (
                    <button
                      type="button"
                      id={`switcher-${item.index}`}
                      data-index={item.index}
                      class="switcher-item"
                      classList={{ active: active() === item.index, unread: (item.room?.unread ?? 0) > 0 }}
                      role="option"
                      aria-selected={active() === item.index}
                      tabIndex={-1}
                      onPointerMove={() => active() !== item.index && setActive(item.index)}
                      onClick={() => open(item)}
                    >
                      <Show
                        when={!item.action}
                        fallback={<span class="switcher-icon">{item.action!.icon({ size: 17 })}</span>}
                      >
                        <Avatar
                          id={item.avatarId!}
                          name={item.name}
                          mxc={item.avatar}
                          size={32}
                          square={item.kind === "room"}
                          presence={item.kind === "person" ? item.avatarId : undefined}
                        />
                      </Show>
                      <span class="switcher-text">
                        <span class="switcher-name">
                          <Highlighted text={item.name} marks={item.marks} />
                        </span>
                        <Show when={item.context}>
                          <span class="switcher-context">
                            <Highlighted text={item.context!} marks={item.contextMarks} />
                          </span>
                        </Show>
                      </span>
                      <span class="switcher-end">
                        <Show when={item.action}>
                          <span class="switcher-keys">
                            <For each={keyParts(bindingOf(item.action!.id))}>{(part) => <kbd>{part}</kbd>}</For>
                          </span>
                        </Show>
                        <Show
                          when={(item.room?.highlights ?? 0) > 0}
                          fallback={
                            <Show when={(item.room?.unread ?? 0) > 0}>
                              <span class="switcher-dot" aria-label="Unread" />
                            </Show>
                          }
                        >
                          <span class="badge mention">{item.room!.highlights > 99 ? "99+" : item.room!.highlights}</span>
                        </Show>
                        <Show when={active() === item.index}>
                          <CornerDownLeft size={16} class="switcher-enter" />
                        </Show>
                      </span>
                    </button>
                  )}
                </For>
              </>
            )}
          </For>
        </Show>
      </div>
      <footer class="switcher-footer">
        <span class="switcher-hint">
          <kbd>↑</kbd>
          <kbd>↓</kbd>
          Navigate
        </span>
        <span class="switcher-hint">
          <kbd>↵</kbd>
          Open
        </span>
        <span class="switcher-hint">
          <kbd>Esc</kbd>
          Close
        </span>
        <span class="switcher-prefixes">
          <For each={prefixes}>
            {(entry) => (
              <button
                type="button"
                class="switcher-prefix"
                classList={{ active: scope()?.prefix === entry.prefix }}
                aria-pressed={scope()?.prefix === entry.prefix}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => usePrefix(entry.prefix)}
              >
                <kbd>{entry.prefix}</kbd>
                {entry.label}
              </button>
            )}
          </For>
        </span>
      </footer>
    </div>
  );

  return (
    <Show
      when={phone()}
      fallback={
        <div class="dialog-backdrop switcher-backdrop" onPointerDown={(event) => event.target === event.currentTarget && close()}>
          {panel}
        </div>
      }
    >
      <BottomSheet label="Quick switcher" class="switcher-sheet" onClose={props.onClose}>
        {panel}
      </BottomSheet>
    </Show>
  );
}
