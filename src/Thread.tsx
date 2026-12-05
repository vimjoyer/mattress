import {
  createComputed,
  createEffect,
  createMemo,
  createSelector,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import { MessageSquare, X } from "lucide-solid";
import { replyTo, setReplyTo, setThreadRoot } from "./compose";
import { fetchEvent, loadThread, markUnread, sendMessage, state } from "./matrix/client";
import { relations, type Relations } from "./matrix/relations";
import { session } from "./matrix/session";
import { eventPreview, isMessage, nameOf, Row, threadOf, ViewContext, type View } from "./Message";
import { jumpToEvent } from "./Timeline";
import "./Thread.css";

const noRuns = () => new Map();

function ThreadComposer(props: { roomId: string; rootId: string; latest: () => string }) {
  let input!: HTMLTextAreaElement;
  const target = () => {
    const event = replyTo();
    return event && (event.id === props.rootId || threadOf(event) === props.rootId) ? event : undefined;
  };
  const resize = () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  };
  const send = () => {
    const body = input.value.trim();
    if (!body) return;
    const reply = target();
    sendMessage(props.roomId, {
      msgtype: "m.text",
      body,
      "m.relates_to": {
        rel_type: "m.thread",
        event_id: props.rootId,
        is_falling_back: !reply,
        "m.in_reply_to": { event_id: reply?.id ?? props.latest() },
      },
    });
    if (reply) setReplyTo(undefined);
    input.value = "";
    resize();
  };
  onMount(() => input.focus());
  return (
    <form
      class="composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Show when={target()}>
        {(event) => (
          <div class="thread-replying">
            <span>
              Replying to <b>{nameOf(props.roomId, event().sender)}</b> {eventPreview(event())}
            </span>
            <button
              class="icon-button"
              type="button"
              aria-label="Cancel reply"
              title="Cancel reply"
              onClick={() => setReplyTo(undefined)}
            >
              <X size={14} />
            </button>
          </div>
        )}
      </Show>
      <textarea
        ref={input}
        rows={1}
        placeholder="Reply in thread"
        aria-label="Reply in thread"
        onInput={resize}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            send();
          }
          if (event.key === "Escape" && target()) setReplyTo(undefined);
        }}
      />
    </form>
  );
}

export function ThreadPanel(props: { roomId: string; rootId: string }) {
  let scroller!: HTMLDivElement;
  const live = () => unwrap(state.timelines[props.roomId]?.events ?? []);
  const root = () =>
    live().find((event) => event.id === props.rootId) ??
    unwrap(state.history[props.roomId]?.events)?.find((event) => event.id === props.rootId) ??
    state.events[props.rootId];
  createEffect(() => {
    if (root() === undefined) fetchEvent(props.roomId, props.rootId);
  });
  createEffect(() => loadThread(props.roomId, props.rootId));
  const all = createMemo(() => {
    const seen = new Set<string>();
    return [root() ?? [], unwrap(state.threads[props.rootId] ?? []), live()]
      .flat()
      .filter((event) => !seen.has(event.id) && !!seen.add(event.id));
  });
  const replies = createMemo(() =>
    all()
      .filter((event) => threadOf(event) === props.rootId && isMessage(event))
      .sort((a, b) => a.ts - b.ts),
  );
  const events = createMemo(() => [root() ?? [], replies()].flat());
  const byId = createMemo(() => new Map(events().map((event) => [event.id, event])));
  const [related, setRelated] = createStore<Relations>({
    redacted: {},
    edits: {},
    reactions: {},
    threads: {},
    polls: {},
  });
  createComputed(() => setRelated(reconcile(relations(all(), session()?.userId ?? ""))));
  const [hoveredId, setHoveredId] = createSignal<string>();
  const latest = () => replies().findLast((event) => event.id.startsWith("$"))?.id ?? props.rootId;

  const view: View = {
    roomId: props.roomId,
    related,
    readers: {},
    byId,
    runs: noRuns,
    expanded: () => false,
    toggleRun: () => {},
    isDivider: () => false,
    hovered: createSelector(hoveredId),
    markUnread: () => markUnread(props.roomId),
    jumpTo: (id) => {
      const element = scroller.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (!element) return jumpToEvent(props.roomId, id);
      element.scrollIntoView({ block: "center", behavior: "smooth" });
      element.classList.remove("flash");
      requestAnimationFrame(() => element.classList.add("flash"));
    },
    thread: props.rootId,
  };

  return (
    <ViewContext.Provider value={view}>
      <aside class="thread-panel" aria-label="Thread">
        <header>
          <MessageSquare size={18} />
          <h3>Thread</h3>
          <button
            class="icon-button"
            type="button"
            aria-label="Close thread"
            title="Close thread"
            onClick={() => setThreadRoot(undefined)}
          >
            <X size={18} />
          </button>
        </header>
        <div
          class="timeline"
          ref={scroller}
          onMouseOver={(event) =>
            setHoveredId((event.target as HTMLElement).closest<HTMLElement>(".message")?.dataset.id)
          }
          onMouseLeave={() => setHoveredId(undefined)}
          onFocusIn={(event) =>
            setHoveredId((event.target as HTMLElement).closest<HTMLElement>(".message")?.dataset.id)
          }
        >
          <div class="timeline-content">
            <Show
              when={root()}
              fallback={
                <div class="thread-loading">
                  <span class="skeleton-avatar" style={{ "--size": "40px" }} />
                  <span class="skeleton-line" style={{ "--width": "70%" }} />
                </div>
              }
            >
              <For each={events()}>
                {(event, index) => (
                  <>
                    <Row event={event} previous={events()[index() - 1]} />
                    <Show when={index() === 0}>
                      <div class="thread-count">
                        {replies().length === 1 ? "1 reply" : `${replies().length} replies`}
                      </div>
                    </Show>
                  </>
                )}
              </For>
            </Show>
          </div>
        </div>
        <ThreadComposer roomId={props.roomId} rootId={props.rootId} latest={latest} />
      </aside>
    </ViewContext.Provider>
  );
}
