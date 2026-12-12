import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { unwrap } from "solid-js/store";
import { ArrowRightLeft, Lock, Search as SearchIcon, X } from "lucide-solid";
import { Avatar } from "./Avatar";
import { EventCard, EventCardSkeleton } from "./EventCard";
import { call, runSearch, searchMore, sortedRooms, state } from "./matrix/client";
import { matchingMessages, matchingRooms } from "./matrix/search";
import { goToRoom, openSearch, searchScope } from "./nav";
import { phone } from "./panes";
import { BackButton } from "./Room";
import { openSwitcher } from "./Shortcuts";
import "./Pages.css";

export { openSearch };

export function Search() {
  let input!: HTMLInputElement;
  let feed!: HTMLDivElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const [text, setText] = createSignal("");
  const [older, setOlder] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const [limit, setLimit] = createSignal(50);
  const [allRooms, setAllRooms] = createSignal(false);
  const scope = () => state.rooms[searchScope() ?? ""];
  const query = () => state.search.query;
  const rooms = createMemo(() => !searchScope() && query() ? matchingRooms(sortedRooms(), query()) : []);
  const local = createMemo(() => {
    const room = scope();
    if (!query()) return [];
    if (!room && searchScope()) return [];
    return (room ? [room] : sortedRooms()).flatMap(({ id, encrypted, invite, space }) => {
      if (invite || space || (!encrypted && !state.search.failed)) return [];
      const events = unwrap(state.timelines[id]?.events ?? []);
      const history = unwrap(state.history[id]?.events);
      const loaded = history ? [...new Map([...history, ...events].map((event) => [event.id, event])).values()] : events;
      return matchingMessages(loaded, query(), state.ignored).map((event) => ({ roomId: id, event }));
    });
  });
  const hits = createMemo(() => {
    const items = [...local(), ...state.search.items];
    return [...new Map(items.map((item) => [item.event.id, item])).values()].sort((a, b) => b.event.ts - a.event.ts);
  });
  const count = () => hits().length + Math.max(0, state.search.count - state.search.items.length);
  const canLoad = () => {
    const room = scope();
    return room && (room.encrypted || state.search.failed) && !state.timelines[room.id]?.start;
  };
  const search = (delay: number) => {
    clearTimeout(timer);
    generation++;
    setOlder(false);
    setFailed(false);
    setLimit(50);
    setAllRooms(false);
    timer = setTimeout(() => {
      feed.scrollTop = 0;
      runSearch(text(), searchScope());
    }, delay);
  };

  createEffect(on(searchScope, (roomId) => {
    setText(state.search.roomId === roomId ? query() : "");
    if (state.search.roomId !== roomId) runSearch("", roomId);
    search(0);
    input.focus();
    input.select();
  }));
  onCleanup(() => {
    generation++;
    clearTimeout(timer);
  });

  const searchOlder = async () => {
    const roomId = searchScope();
    if (!roomId || older()) return;
    const current = generation;
    const before = hits().length;
    setFailed(false);
    setOlder(true);
    try {
      for (let i = 0; i < 5 && canLoad(); i++) {
        await call("loadOlder", roomId);
        if (generation !== current || hits().length > before) break;
      }
    } catch {
      if (generation === current) setFailed(true);
    } finally {
      if (generation === current) setOlder(false);
    }
  };

  const more = () => {
    if (hits().length > limit()) setLimit((n) => n + 50);
    else searchMore();
  };

  return (
    <section class="page">
      <header class="room-header search-header">
        <BackButton />
        <div class="search-field">
          <SearchIcon size={18} />
          <Show when={scope()}>
            {(room) => (
              <span class="search-scope">
                <Avatar id={room().dmUser ?? room().id} name={room().name} mxc={room().avatar} size={18} square={!room().dm} />
                <span title={room().name}>{room().name}</span>
                <button type="button" aria-label="Search all rooms" onClick={() => openSearch()}>
                  <X size={14} />
                </button>
              </span>
            )}
          </Show>
          <input
            ref={input}
            value={text()}
            placeholder={scope() ? "Search this room" : "Search rooms and messages"}
            aria-label="Search messages"
            spellcheck={false}
            onInput={(event) => {
              setText(event.currentTarget.value);
              search(250);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") search(0);
              if (event.key === "Backspace" && !text() && scope()) openSearch();
            }}
          />
        </div>
        <Show when={query() && !state.search.loading}>
          <span class="page-count">{count()} {count() === 1 ? "message" : "messages"}</span>
        </Show>
        <Show when={phone()}>
          <button class="icon-button" type="button" aria-label="Quick switcher" title="Quick switcher" onClick={openSwitcher}>
            <ArrowRightLeft size={19} />
          </button>
        </Show>
      </header>
      <div
        ref={feed}
        class="page-feed search-feed"
        onScroll={() => {
          if (!state.search.failed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 600) more();
        }}
      >
        <Show when={scope()?.encrypted}>
          <span class="search-note"><Lock size={14} />Searching decrypted messages on this device</span>
        </Show>
        <Show when={!searchScope() && !query()}>
          <span class="search-note">All-room searches send your query to your homeserver.</span>
        </Show>
        <Show when={rooms().length}>
          <section class="search-rooms" aria-label="Joined rooms">
            <For each={allRooms() ? rooms() : rooms().slice(0, 5)}>
              {(room) => (
                <div>
                  <button class="room-item" onClick={() => goToRoom(room.id)}>
                    <Avatar id={room.dmUser ?? room.id} name={room.name} mxc={room.avatar} size={32} square={!room.dm} />
                    <span class="room-item-name">{room.name}<small>{room.alias ?? room.dmUser}</small></span>
                  </button>
                  <button class="icon-button" aria-label={`Search in ${room.name}`} title="Search this room" onClick={() => openSearch(room.id)}>
                    <SearchIcon size={18} />
                  </button>
                </div>
              )}
            </For>
            <Show when={!allRooms() && rooms().length > 5}>
              <button class="button" onClick={() => setAllRooms(true)}>Show all {rooms().length} rooms</button>
            </Show>
          </section>
        </Show>
        <For each={hits().slice(0, limit())}>
          {(hit) => <EventCard roomId={hit.roomId} event={hit.event} terms={query().split(/\s+/)} />}
        </For>
        <Show when={state.search.loading || older()}>
          <For each={[0, 1, 2]}>{() => <EventCardSkeleton />}</For>
        </Show>
        <Show when={state.search.failed}>
          <div class="search-note" role="alert">
            Server search failed. Showing loaded messages.
            <button class="button" onClick={() => state.search.next ? searchMore() : search(0)}>Retry</button>
          </div>
        </Show>
        <Show when={query() && !state.search.loading && !older() && !hits().length && !rooms().length && !state.search.failed}>
          <div class="page-empty">
            <SearchIcon size={48} />
            <p>{canLoad() ? "No matches in loaded messages" : "Nothing found"}</p>
          </div>
        </Show>
        <Show when={!state.search.loading && (hits().length > limit() || (state.search.next && !state.search.failed))}>
          <button class="button" onClick={more}>Show more messages</button>
        </Show>
        <Show when={query() && !older() && canLoad() && hits().length <= limit()}>
          <Show when={failed()}><span role="alert">Couldn’t load older messages</span></Show>
          <button class="button" onClick={searchOlder}>Search older messages</button>
        </Show>
      </div>
    </section>
  );
}
