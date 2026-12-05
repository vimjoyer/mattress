import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Search as SearchIcon, X } from "lucide-solid";
import { Avatar } from "./Avatar";
import { EventCard, EventCardSkeleton } from "./EventCard";
import { runSearch, searchMore, state } from "./matrix/client";
import { searchScope, setSearchScope } from "./nav";
import { BackButton } from "./Room";
import "./Pages.css";

export { openSearch } from "./nav";

export function Search() {
  let input!: HTMLInputElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const [text, setText] = createSignal(state.search.query);
  const scope = () => (searchScope() ? state.rooms[searchScope()!] : undefined);
  const terms = () => state.search.query.split(/\s+/);

  const search = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => runSearch(text(), searchScope()), delay);
  };

  onMount(() => {
    input.focus();
    input.select();
    if (text() && state.search.roomId !== searchScope()) search(0);
  });
  onCleanup(() => clearTimeout(timer));

  return (
    <section class="page">
      <header class="room-header search-header">
        <BackButton />
        <label class="search-field">
          <SearchIcon size={18} />
          <Show when={scope()}>
            {(room) => (
              <span class="search-scope">
                <Avatar id={room().dmUser ?? room().id} name={room().name} mxc={room().avatar} size={18} square={!room().dm} />
                {room().name}
                <button
                  type="button"
                  aria-label="Search all rooms"
                  onClick={() => {
                    setSearchScope(undefined);
                    search(0);
                    input.focus();
                  }}
                >
                  <X size={14} />
                </button>
              </span>
            )}
          </Show>
          <input
            ref={input}
            value={text()}
            placeholder={scope() ? "Search this room" : "Search all rooms"}
            aria-label="Search messages"
            spellcheck={false}
            onInput={(event) => {
              setText(event.currentTarget.value);
              search(250);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") search(0);
              if (event.key === "Backspace" && !text() && scope()) setSearchScope(undefined);
            }}
          />
        </label>
        <Show when={state.search.query && !state.search.loading}>
          <span class="page-count">
            {state.search.count} {state.search.count === 1 ? "result" : "results"}
          </span>
        </Show>
      </header>
      <div
        class="page-feed"
        onScroll={(event) => {
          const element = event.currentTarget;
          if (element.scrollHeight - element.scrollTop - element.clientHeight < 600) searchMore();
        }}
      >
        <For each={state.search.items}>
          {(hit) => <EventCard roomId={hit.roomId} event={hit.event} terms={terms()} />}
        </For>
        <Show when={state.search.loading}>
          <For each={[0, 1, 2]}>{() => <EventCardSkeleton />}</For>
        </Show>
        <Show when={state.search.query && !state.search.loading && !state.search.items.length}>
          <div class="page-empty">
            <SearchIcon size={48} />
            <p>Nothing found</p>
          </div>
        </Show>
      </div>
    </section>
  );
}
