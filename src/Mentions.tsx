import { For, onMount, Show } from "solid-js";
import { AtSign, CheckCheck } from "lucide-solid";
import { EventCard, EventCardSkeleton } from "./EventCard";
import { loadMentions, markAllMentionsRead, state } from "./matrix/client";
import { BackButton } from "./Room";
import "./Pages.css";

export function Mentions() {
  onMount(() => loadMentions());
  const unread = () => state.mentions.items.filter((item) => !item.read).length;

  return (
    <section class="page">
      <header class="room-header">
        <BackButton />
        <AtSign size={20} class="page-icon" />
        <h2>Mentions</h2>
        <Show when={unread()}>
          <span class="page-count">{unread()} unread</span>
        </Show>
        <div class="room-actions">
          <button class="button" onClick={markAllMentionsRead} disabled={!unread()}>
            <CheckCheck size={16} />
            Mark all read
          </button>
        </div>
      </header>
      <div
        class="page-feed"
        onScroll={(event) => {
          const element = event.currentTarget;
          if (element.scrollHeight - element.scrollTop - element.clientHeight < 600 && state.mentions.next) {
            loadMentions(true);
          }
        }}
      >
        <Show when={state.mentions.loaded} fallback={<For each={[0, 1, 2, 3]}>{() => <EventCardSkeleton />}</For>}>
          <For
            each={state.mentions.items}
            fallback={
              <div class="page-empty">
                <AtSign size={48} />
                <p>No mentions yet</p>
              </div>
            }
          >
            {(item) => <EventCard roomId={item.roomId} event={item.event} unread={!item.read} />}
          </For>
        </Show>
      </div>
    </section>
  );
}
