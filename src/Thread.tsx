import {
  createComputed,
  createEffect,
  createMemo,
  createSelector,
  createSignal,
  onCleanup,
  Show,
} from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import { MessageSquare, Reply, SendHorizontal, Smile, X } from "lucide-solid";
import { emoteMention, type Mention } from "./complete";
import { loadDraft, mentionField, messageContent, saveDraft } from "./Composer";
import { Editor, touch, type EditorHandle } from "./Editor";
import { openEmojiPicker } from "./EmojiPicker";
import { setThreadReply, setThreadRoot, threadRoot } from "./compose";
import { fetchEvent, loadThread, markUnread, sendMessage, state } from "./matrix/client";
import { relations, type Relations } from "./matrix/relations";
import { session } from "./matrix/session";
import { eventPreview, isMessage, nameOf, Rows, threadOf, ViewContext, type View } from "./Message";
import { jumpToEvent, showMessage } from "./Timeline";
import { closeOnBack } from "./nav";
import "./Thread.css";

const noRuns = () => new Map();

function ThreadComposer(props: { roomId: string; rootId: string; related: Relations; latest: () => string }) {
  let handle: EditorHandle | undefined;
  let box!: HTMLDivElement;
  let emojiButton!: HTMLButtonElement;
  const initial = loadDraft(props.rootId);
  const [text, setText] = createSignal(initial.text);
  const target = () => threadRoot()?.reply;
  const send = async (raw: string, mentions: Mention[]) => {
    const body = raw.trim();
    if (!body) return;
    const reply = target();
    handle?.set("", []);
    if (reply) setThreadReply();
    const { content, used } = await messageContent(body, mentions);
    const replyUser = reply && reply.sender !== session()?.userId ? [reply.sender] : [];
    sendMessage(props.roomId, {
      ...content,
      ...mentionField(used, replyUser),
      "m.relates_to": {
        rel_type: "m.thread",
        event_id: props.rootId,
        is_falling_back: !reply,
        "m.in_reply_to": { event_id: reply?.id ?? props.latest() },
      },
    });
  };
  const pickEmoji = () =>
    openEmojiPicker({
      anchor: emojiButton,
      frame: box,
      roomId: props.roomId,
      onPick: (picked) =>
        picked.kind === "unicode"
          ? handle?.insert(picked.unicode)
          : handle?.insert(`:${picked.shortcode}:`, emoteMention(picked.url, picked.shortcode)),
    });
  return (
    <form class="composer" onSubmit={(event) => event.preventDefault()}>
      <div class="composer-box" ref={box}>
        <Show when={target()}>
          {(event) => (
            <div class="composer-context">
              <Reply size={16} />
              <span class="composer-context-text">
                <span>
                  Replying to <b>{nameOf(props.roomId, event().sender)}</b>
                </span>
                <span class="composer-context-snippet">{eventPreview(event(), props.related)}</span>
              </span>
              <button
                type="button"
                class="icon-button small"
                aria-label="Cancel reply"
                title="Cancel reply"
                onClick={() => setThreadReply()}
              >
                <X size={16} />
              </button>
            </div>
          )}
        </Show>
        <div class="composer-row">
          <Editor
            roomId={props.roomId}
            label="Reply in thread"
            placeholder="Reply in thread"
            initial={initial}
            autofocus
            ref={(value) => (handle = value)}
            onInput={(text, mentions) => {
              setText(text);
              saveDraft(props.rootId, { text, mentions });
            }}
            onSubmit={(text, mentions) => void send(text, mentions)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !target()) return false;
              event.preventDefault();
              setThreadReply();
              return true;
            }}
          />
          <button ref={emojiButton} type="button" class="icon-button" aria-label="Emoji" title="Emoji" onClick={pickEmoji}>
            <Smile size={20} />
          </button>
          <Show when={touch() && text().trim()}>
            <button
              type="button"
              class="icon-button send"
              aria-label="Send"
              title="Send"
              onClick={() => void send(handle?.text() ?? "", handle?.mentions() ?? [])}
            >
              <SendHorizontal size={20} />
            </button>
          </Show>
        </div>
      </div>
    </form>
  );
}

export function ThreadPanel(props: { roomId: string; rootId: string }) {
  let scroller!: HTMLDivElement;
  onCleanup(closeOnBack(() => setThreadRoot(undefined)));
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
  createEffect(() => {
    const id = threadRoot()?.highlight;
    if (!id || !root() || !byId().has(id)) return;
    const frame = requestAnimationFrame(() => {
      const message = scroller.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
      if (message) showMessage(message);
      setThreadRoot((root) => root && { ...root, highlight: undefined });
    });
    onCleanup(() => cancelAnimationFrame(frame));
  });
  const [related, setRelated] = createStore<Relations>({
    failures: {},
    redacted: {},
    edits: {},
    reactions: {},
    threads: {},
    polls: {},
    verifications: {},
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
      const element = scroller.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
      if (!element) return jumpToEvent(props.roomId, id);
      showMessage(element, "smooth");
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
          onPointerOver={(event) =>
            event.pointerType !== "touch" &&
            setHoveredId((event.target as HTMLElement).closest<HTMLElement>(".message")?.dataset.id)
          }
          onMouseLeave={() => setHoveredId(undefined)}
          onFocusIn={(event) =>
            !touch() && setHoveredId((event.target as HTMLElement).closest<HTMLElement>(".message")?.dataset.id)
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
              <Rows events={events()}>
                {(index) => (
                  <Show when={index() === 0}>
                    <div class="thread-count">
                      {replies().length === 1 ? "1 reply" : `${replies().length} replies`}
                    </div>
                  </Show>
                )}
              </Rows>
            </Show>
          </div>
        </div>
        <ThreadComposer roomId={props.roomId} rootId={props.rootId} related={related} latest={latest} />
      </aside>
    </ViewContext.Provider>
  );
}
