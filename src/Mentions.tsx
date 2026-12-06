import { createEffect, createMemo, For, on, onMount, Show } from "solid-js";
import { AtSign, CheckCheck, CircleDot, History, Megaphone, Reply, Tag } from "lucide-solid";
import { Dynamic } from "solid-js/web";
import { EventCard, EventCardSkeleton } from "./EventCard";
import { loadMentions, markAllMentionsRead, state } from "./matrix/client";
import { replyId } from "./matrix/relations";
import { session } from "./matrix/session";
import type { TimelineEvent } from "./matrix/types";
import { BackButton } from "./Room";
import { mentionKinds, setSetting, unreadMentionsOnly, type MentionKind } from "./settings";
import "./Pages.css";

const kinds = {
  reply: { icon: Reply, chip: "Replies", tag: "Replied to you", empty: "replies" },
  mention: { icon: AtSign, chip: "Mentions", tag: "Mentioned you", empty: "mentions" },
  room: { icon: Megaphone, chip: "@room", tag: "@room", empty: "@room pings" },
  keyword: { icon: Tag, chip: "Keywords", tag: "Keyword", empty: "keyword matches" },
};

function kindOf(event: TimelineEvent): MentionKind {
  const me = session()?.userId ?? "";
  const target = replyId(event);
  if (target && (state.events[target]?.sender === me || String(event.content.body ?? "").startsWith(`> <${me}>`)))
    return "reply";
  const mentions = event.content["m.mentions"];
  const html = String(event.content.formatted_body ?? "");
  if (mentions?.user_ids?.includes(me) || html.includes(`/#/${me}`) || html.includes(`/#/${encodeURIComponent(me)}`))
    return "mention";
  if (mentions ? mentions.room === true : String(event.content.body ?? "").includes("@room")) return "room";
  return "keyword";
}

const toggle = (kind: MentionKind) =>
  setSetting(
    "mentionKinds",
    mentionKinds().includes(kind) ? mentionKinds().filter((other) => other !== kind) : [...mentionKinds(), kind],
  );

export function Mentions() {
  onMount(() => loadMentions());
  const mentions = () => state.mentions.items.filter((item) => item.highlight || kindOf(item.event) === "reply");
  const unread = () => mentions().filter((item) => !item.read).length;
  const shown = () =>
    mentions().filter(
      (item) => mentionKinds().includes(kindOf(item.event)) && !(unreadMentionsOnly() && item.read),
    );
  const only = () => (mentionKinds().length === 1 ? kinds[mentionKinds()[0]!] : undefined);
  let feed!: HTMLDivElement;
  const fill = () => {
    if (mentionKinds().length && state.mentions.next && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 600) loadMentions(true);
  };
  const count = createMemo(() => shown().length);
  let misses = 0;
  let seen = -1;
  createEffect(
    on([() => state.mentions.next, count], ([, current]) => {
      misses = current === seen ? misses + 1 : 0;
      seen = current;
      requestAnimationFrame(() => misses < 5 && fill());
    }),
  );

  return (
    <section class="page">
      <header class="room-header mentions-header">
        <BackButton />
        <AtSign size={20} class="page-icon" />
        <h2>Mentions</h2>
        <Show when={unread()}>
          <span class="page-count">{unread()} unread</span>
        </Show>
        <div class="mention-filters" role="group" aria-label="Filters">
          <For each={Object.keys(kinds) as MentionKind[]}>
            {(kind) => (
              <button
                class="chip"
                classList={{ on: mentionKinds().includes(kind) }}
                type="button"
                aria-pressed={mentionKinds().includes(kind)}
                onClick={() => toggle(kind)}
              >
                <Dynamic component={kinds[kind].icon} size={14} />
                {kinds[kind].chip}
              </button>
            )}
          </For>
          <span class="mention-filters-divider" />
          <button
            class="chip"
            classList={{ on: unreadMentionsOnly() }}
            type="button"
            aria-pressed={unreadMentionsOnly()}
            onClick={() => setSetting("unreadMentionsOnly", !unreadMentionsOnly())}
          >
            <CircleDot size={14} />
            Unread only
          </button>
        </div>
        <div class="room-actions">
          <button class="button" onClick={markAllMentionsRead} disabled={!unread()}>
            <CheckCheck size={16} />
            Mark all read
          </button>
        </div>
      </header>
      <div class="page-feed" ref={feed} onScroll={fill}>
        <Show when={state.mentions.loaded} fallback={<For each={[0, 1, 2, 3]}>{() => <EventCardSkeleton />}</For>}>
          <For
            each={shown()}
            fallback={
              <div class="page-empty">
                <Dynamic component={only()?.icon ?? AtSign} size={48} />
                <p>
                  No {unreadMentionsOnly() ? "unread " : ""}
                  {only()?.empty ?? "mentions"}
                </p>
                <Show when={state.mentions.next}>
                  <button class="button" onClick={() => loadMentions(true)}>
                    <History size={16} />
                    Load older
                  </button>
                </Show>
              </div>
            }
          >
            {(item) => {
              const kind = () => kindOf(item.event);
              return (
                <EventCard
                  roomId={item.roomId}
                  event={item.event}
                  unread={!item.read}
                  quote={replyId(item.event)}
                  tag={
                    <span class="event-card-tag" data-kind={kind()}>
                      <Dynamic component={kinds[kind()].icon} size={13} />
                      {kinds[kind()].tag}
                    </span>
                  }
                />
              );
            }}
          </For>
        </Show>
      </div>
    </section>
  );
}
