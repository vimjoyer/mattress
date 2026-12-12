import {
  createComputed,
  createEffect,
  createMemo,
  createSelector,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
  untrack,
} from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import { ArrowDown, ArrowRight, History } from "lucide-solid";
import { editing, editPreview } from "./compose";
import { failed } from "./controls";
import { touch } from "./Editor";
import { Lightbox } from "./Lightbox";
import {
  enterHistory,
  joinRoom,
  leaveHistory,
  loadContext,
  loadOlder,
  loadPage,
  markRead,
  markUnread,
  state,
} from "./matrix/client";
import { relations, type Relations } from "./matrix/relations";
import { session } from "./matrix/session";
import { loadedEvents } from "./matrix/timeline";
import type { TimelineEvent } from "./matrix/types";
import {
  isMessage,
  isVisible,
  listFormat,
  nameOf,
  Rows,
  sameDay,
  SeenByPopover,
  ViewContext,
  type Run,
  type View,
} from "./Message";
import { goToRoom, roomId } from "./nav";
import { markReadOnFocus, openAt, showTypingIndicators } from "./settings";
import { EmojiText } from "./Twemoji";
import "./Timeline.css";

function Typing(props: { roomId: string }) {
  const names = () =>
    showTypingIndicators() ? (state.typing[props.roomId] ?? []).map((id) => nameOf(props.roomId, id)) : [];
  const parts = () => (names().length > 3 ? [] : listFormat.formatToParts(names()));
  return (
    <div class="typing" aria-live="polite">
      <Show when={names().length}>
        <span class="typing-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span class="typing-label">
          <Show when={parts().length} fallback="Several people are typing">
            <For each={parts()}>{(part) => (part.type === "element" ? <b>{part.value}</b> : part.value)}</For>
            {names().length === 1 ? " is typing" : " are typing"}
          </Show>
        </span>
      </Show>
    </div>
  );
}

const skeletonRows = [[46, 72], [30], [64, 81, 38], [52], [70, 44], [36, 58]];

function Skeleton(props: { rows: number }) {
  return (
    <div class="timeline-skeleton" aria-hidden="true">
      <For each={skeletonRows.slice(0, props.rows)}>
        {(lines, index) => (
          <div class="skeleton-message">
            <span class="skeleton-avatar" style={{ "--size": "40px" }} />
            <div class="skeleton-lines">
              <span class="skeleton-line" style={{ "--width": `${6 + (index() % 3) * 1.5}rem` }} />
              <For each={lines}>
                {(width) => <span class="skeleton-line" style={{ "--width": `${width}%` }} />}
              </For>
            </div>
          </div>
        )}
      </For>
    </div>
  );
}

function shake(element: Element | null | undefined) {
  if (!element) return;
  element.classList.remove("shake");
  requestAnimationFrame(() => element.classList.add("shake"));
  element.addEventListener("animationend", () => element.classList.remove("shake"), { once: true });
}

let unflash = () => {};

export function showMessage(element: HTMLElement, behavior: ScrollBehavior = "instant") {
  const frame = element.closest(".timeline")!.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  if (rect.top < frame.top || rect.bottom > frame.bottom) {
    element.scrollIntoView({ block: "center", behavior });
    if (behavior === "instant") requestAnimationFrame(() => element.scrollIntoView({ block: "center" }));
  }
  unflash();
  void element.offsetWidth;
  element.classList.add("flash");
  const timer = setTimeout(() => element.classList.remove("flash"), 2000);
  unflash = () => {
    clearTimeout(timer);
    element.classList.remove("flash");
  };
}

const windowSize = 40;

const windowStep = 20;

const windowMargin = 2000;

const readable = 160;

const [pendingJump, setPendingJump] = createSignal<{ roomId: string; eventId: string }>();

let jumps = 0;

function openRoom(roomId: string) {
  if (!state.rooms[roomId] || state.rooms[roomId].invite) joinRoom(roomId).catch(failed("Couldn't join the room"));
  goToRoom(roomId);
}

export function jumpToEvent(roomId: string, eventId: string) {
  setPendingJump({ roomId, eventId });
  goToRoom(roomId);
}

export function Timeline(props: { roomId: string; name: string }) {
  let scroller!: HTMLDivElement;
  let anchor: { element: Element; top: number } | undefined;
  const timeline = () => state.timelines[props.roomId];
  const room = () => state.rooms[props.roomId];
  const history = () => state.history[props.roomId];
  const active = () => roomId() === props.roomId;
  const all = () => unwrap(history()?.events ?? timeline()?.events ?? []);
  const atStart = () => {
    const current = history();
    return current ? current.before === undefined : timeline()?.start;
  };
  const events = createMemo(() => all().filter(isVisible));
  const byId = createMemo(() => new Map(all().map((event) => [event.id, event])));
  const [firstId, setFirstId] = createSignal<string>();
  const first = createMemo(() => {
    const list = events();
    const index = firstId() ? list.findIndex((event) => event.id === firstId()) : -1;
    return index >= 0 ? index : Math.max(0, list.length - windowSize);
  });
  const rowOf = (id: string) => {
    const start = runs().get(id)?.start;
    return start && !expandedRuns().has(start) ? start : id;
  };
  const showFrom = (index: number) => {
    const id = events()[Math.max(0, index)]?.id;
    setFirstId(id && rowOf(id));
  };
  const [related, setRelated] = createStore<Relations>({
    failures: {},
    redacted: {},
    edits: {},
    reactions: {},
    threads: {},
    polls: {},
    verifications: {},
  });
  createComputed(() => {
    const loaded = loadedEvents(unwrap(timeline()?.events ?? []), unwrap(history()?.events));
    setRelated(reconcile(relations(loaded, session()?.userId ?? "")));
  });
  const [readers, setReaders] = createStore<Record<string, string[]>>({});
  const rejected = new Set<string>();
  createComputed(() => {
    for (const event of all()) {
      if (event.status !== "failed" || rejected.has(event.id)) continue;
      rejected.add(event.id);
      const relation = event.content["m.relates_to"];
      const target = relation?.event_id ?? event.content.redacts;
      if (typeof target !== "string") continue;
      requestAnimationFrame(() => {
        const message = scroller?.querySelector(`[data-id="${CSS.escape(target)}"]`);
        const pill = event.type === "m.reaction" ? message?.querySelector(".reactions") : undefined;
        shake(pill ?? message);
      });
    }
  });
  const [hoveredId, setHoveredId] = createSignal<string>();
  createComputed(() => {
    const events = all();
    const index = new Map(events.map((event, position) => [event.id, position]));
    const result: Record<string, string[]> = {};
    for (const [userId, receipt] of Object.entries(state.receipts[props.roomId] ?? {})) {
      if (userId === session()?.userId) continue;
      let position = index.get(receipt.eventId) ?? -1;
      while (position >= 0 && !(isMessage(events[position]!) && isVisible(events[position]!))) position--;
      const target = events[position];
      if (target) (result[target.id] ??= []).push(userId);
    }
    setReaders(reconcile(result));
  });
  const [seeking, setSeeking] = createSignal<string>();
  const [expandedRuns, setExpandedRuns] = createSignal(new Set<string>());
  const [away, setAway] = createSignal(false);
  const runs = createMemo(() => {
    const result = new Map<string, Run>();
    let run: TimelineEvent[] = [];
    const close = () => {
      if (run.length >= 3) for (const event of run) result.set(event.id, { start: run[0]!.id, events: run });
      run = [];
    };
    for (const event of events()) {
      if (isMessage(event) || (run.length && !sameDay(run[0]!.ts, event.ts))) close();
      if (!isMessage(event)) run.push(event);
    }
    close();
    return result;
  });
  const me = session()?.userId ?? "";
  const openedAt = Date.now();
  const unreadAtOpen = untrack(() => state.rooms[props.roomId]?.unread ?? 0);
  let reading = false;
  let readPaused = false;
  let settled = untrack(openAt) !== "unread" || !unreadAtOpen;
  const settle = () => (settled = true);
  const [unreadFrom, setUnreadFrom] = createSignal<string>();
  const readAtOpen = createMemo<string | undefined>((previous) =>
    reading ? previous : state.receipts[props.roomId]?.[me]?.eventId,
  );
  const divider = createMemo(() => {
    if (unreadFrom()) return unreadFrom();
    const all = timeline()?.events ?? [];
    const anchor = readAtOpen();
    const position = anchor ? all.findIndex((event) => event.id === anchor) : -1;
    const unread = all
      .slice(position + 1)
      .filter((event) => isMessage(event) && isVisible(event) && event.sender !== me && event.ts < openedAt);
    if (anchor && position >= 0) return unread[0]?.id;
    return unreadAtOpen ? unread.at(-unreadAtOpen)?.id : undefined;
  });

  let growing = 0;

  const trim = () => {
    const edge = scroller.getBoundingClientRect().top - windowMargin;
    const kept = [...scroller.querySelectorAll<HTMLElement>(".message")].findLast(
      (row) => row.getBoundingClientRect().top <= edge,
    );
    if (kept) setFirstId(kept.dataset.id);
  };

  const fillOrLoad = () => {
    cancelAnimationFrame(growing);
    if (!scroller || !active()) return;
    const current = history();
    const above = scroller.scrollHeight - scroller.clientHeight + scroller.scrollTop;
    if (!current && scroller.scrollTop > -2 && above > windowMargin + scroller.clientHeight) {
      trim();
    } else if (above < windowMargin && first() > 0) {
      showFrom(first() - windowStep);
      growing = requestAnimationFrame(fillOrLoad);
    } else if (above < windowMargin && !atStart()) {
      if (current?.before) loadPage(props.roomId, current.before, "b");
      else if (!current) loadOlder(props.roomId);
    }
    if (current?.after && scroller.scrollTop > -800) loadPage(props.roomId, current.after, "f");
  };

  const stopSeeking = () => {
    jumps++;
    setSeeking(undefined);
  };

  const presentNow = () => {
    stopSeeking();
    leaveHistory(props.roomId);
    scroller.scrollTop = 0;
  };

  const dropJump = () => {
    if (!seeking()) return;
    stopSeeking();
    leaveHistory(props.roomId);
  };

  const inView = (element: Element, frame: Element = scroller) => {
    const box = frame.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    return rect.bottom > box.top && rect.top < box.bottom;
  };

  const uncovered = (frame: Element) => {
    const rect = frame.getBoundingClientRect();
    const covers = [...document.querySelectorAll(".room-body > :is(.members, .thread-panel), .picker-sheet:not([hidden])")]
      .filter((cover) => !cover.contains(frame))
      .map((cover) => cover.getBoundingClientRect().left);
    const edge = Math.min(rect.right, innerWidth, ...covers);
    return edge - Math.max(rect.left, 0) >= Math.min(rect.width, readable);
  };

  const seen = (row: Element) => {
    const frame = row.closest(".timeline")!;
    return inView(row, frame) && uncovered(frame);
  };

  const topRow = () => [...scroller.querySelectorAll<HTMLElement>(".message")].find((row) => inView(row));

  const rejoinLive = () => {
    const current = history();
    if (!current || seeking() || !active()) return;
    const live = new Set(timeline()?.events.map((event) => event.id));
    if (current.after && !current.events.some((event) => live.has(event.id))) return;
    const element = topRow();
    if (!element) return;
    if (!live.has(element.dataset.id!)) return loadOlder(props.roomId);
    const top = element.getBoundingClientRect().top;
    const kept = events().slice(first()).find((event) => live.has(event.id));
    leaveHistory(props.roomId);
    setFirstId(kept?.id);
    queueMicrotask(() => {
      const next = scroller.querySelector(`[data-id="${CSS.escape(element.dataset.id!)}"]`);
      if (next) scroller.scrollTop += next.getBoundingClientRect().top - top;
    });
  };

  const readVisible = () => {
    const live = timeline()?.events ?? [];
    const last = live.at(-1);
    const newest = live.findLast(isVisible);
    const row = newest && scroller.querySelector(`[data-id="${CSS.escape(rowOf(newest.id))}"]`);
    const shown = newest ? !!row && seen(row) : !history();
    const read = live.findIndex((event) => event.id === state.receipts[props.roomId]?.[me]?.eventId);
    const reply = last && document.querySelector(`.thread-panel [data-id="${CSS.escape(last.id)}"]`);
    const visible = reply ? seen(reply) && (shown || live.findLastIndex(isVisible) <= read) : shown;
    const unseen = (markReadOnFocus() ? !document.hasFocus() : document.hidden) || !!document.querySelector("[aria-modal='true']");
    if (!last || !visible || !active() || seeking() || readPaused || unseen) return;
    reading = true;
    markRead(props.roomId, last.id);
  };

  let readFrame = 0;

  const readLatest = () => {
    cancelAnimationFrame(readFrame);
    readFrame = requestAnimationFrame(readVisible);
  };

  let requested = 0;

  const seek = () => {
    const id = seeking();
    if (!id) return;
    const element = scroller.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    const index = events().findIndex((event) => event.id === id);
    if (element) {
      setSeeking(undefined);
      showFrom(first());
      showMessage(element);
    } else if (index >= 0 && index < first()) {
      showFrom(index - 20);
      requestAnimationFrame(seek);
    } else if (byId().has(id)) {
      setSeeking(undefined);
    } else if (requested !== jumps) {
      const jump = (requested = jumps);
      loadContext(props.roomId, id)
        .then((op) => jump === jumps && enterHistory(props.roomId, op))
        .catch((error) => {
          if (jump !== jumps) return;
          setSeeking(undefined);
          if (active()) failed("Couldn't load the message")(error);
        });
    }
  };

  const unreadCount = () => state.rooms[props.roomId]?.unread ?? 0;

  const jumpToLatest = () => {
    if (history()) return presentNow();
    stopSeeking();
    scroller.scrollTo({ top: 0, behavior: scroller.scrollTop > -3000 ? "smooth" : "instant" });
  };

  const view: View = {
    roomId: props.roomId,
    related,
    readers,
    byId,
    runs,
    expanded: (id) => expandedRuns().has(id),
    toggleRun: (id) =>
      setExpandedRuns((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    isDivider: createSelector(divider),
    hovered: createSelector(hoveredId),
    markUnread: (id) => {
      readPaused = true;
      setUnreadFrom(id);
      markUnread(props.roomId);
    },
    jumpTo: (id) => {
      jumps++;
      setSeeking(id);
      seek();
    },
  };

  const holdAnchor = () => {
    if (!scroller || anchor) return;
    const element = topRow();
    anchor = element && { element, top: element.getBoundingClientRect().top };
  };
  const restoreAnchor = () => {
    if (anchor?.element.isConnected) scroller.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
    anchor = undefined;
  };
  createComputed(
    on(
      () => events()[first()]?.id,
      () => {
        if (history() || scroller?.scrollTop < -1) holdAnchor();
      },
      { defer: true },
    ),
  );
  createComputed(
    on(
      () => all().at(-1)?.id,
      () => {
        if (history()) holdAnchor();
      },
      { defer: true },
    ),
  );
  createEffect(on(() => events()[first()]?.id, restoreAnchor, { defer: true }));
  createEffect(on(() => all().at(-1)?.id, restoreAnchor, { defer: true }));
  createEffect(on([() => all().at(-1)?.id, () => timeline()?.events[0]?.id, active], rejoinLive, { defer: true }));
  createEffect(
    on(
      [() => all().length, active],
      () => {
        const frame = requestAnimationFrame(() => {
          fillOrLoad();
          seek();
        });
        onCleanup(() => cancelAnimationFrame(frame));
      },
    ),
  );
  createEffect(on(active, (open) => open || dropJump(), { defer: true }));
  createEffect(() => {
    const jump = pendingJump();
    if (jump?.roomId !== props.roomId) return;
    setPendingJump(undefined);
    view.jumpTo(jump.eventId);
  });
  const reveal = (id: string | undefined) => {
    const index = id ? events().findIndex((event) => event.id === id) : -1;
    if (index >= 0 && index < first()) showFrom(index - 10);
  };
  createComputed(on(divider, (id) => !settled && reveal(id)));
  createEffect(
    on(divider, () => {
      const element = !settled && scroller.querySelector(".new-divider");
      if (!element) return;
      settled = true;
      const offset = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24;
      if (offset < 0) scroller.scrollTop += offset;
    }),
  );
  createEffect(on([() => timeline()?.events.at(-1)?.id, () => all().at(-1)?.id, active, seeking], readLatest));
  const editTarget = () => editPreview()?.eventId ?? editing()?.id;
  createComputed(
    on(editTarget, (id) => {
      if (id && history() && !byId().has(id)) presentNow();
      reveal(id);
    }),
  );
  createEffect(
    on(editTarget, (id) => {
      const element = id && scroller.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const frame = scroller.getBoundingClientRect();
      if (rect.top < frame.top || rect.bottom > frame.bottom)
        element.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }),
  );
  const afterTransition = (event: TransitionEvent) => {
    const target = event.target as Element;
    if (target.contains(scroller) || target.matches("[role='dialog']")) readLatest();
  };
  const afterThreadScroll = (event: Event) =>
    event.target instanceof Element && event.target.matches(".thread-panel .timeline") && readLatest();

  addEventListener("focus", readLatest);
  addEventListener("resize", readLatest);
  addEventListener("popstate", readLatest);
  addEventListener("transitionend", afterTransition);
  addEventListener("scroll", afterThreadScroll, true);
  addEventListener("click", readLatest, true);
  addEventListener("keyup", readLatest, true);
  document.addEventListener("visibilitychange", readLatest);
  onCleanup(() => {
    dropJump();
    cancelAnimationFrame(growing);
    cancelAnimationFrame(readFrame);
    removeEventListener("focus", readLatest);
    removeEventListener("resize", readLatest);
    removeEventListener("popstate", readLatest);
    removeEventListener("transitionend", afterTransition);
    removeEventListener("scroll", afterThreadScroll, true);
    removeEventListener("click", readLatest, true);
    removeEventListener("keyup", readLatest, true);
    document.removeEventListener("visibilitychange", readLatest);
  });

  return (
    <ViewContext.Provider value={view}>
      <div class="timeline-frame" classList={{ history: !!history() || !!room()?.replacement }}>
        <div
          class="timeline"
          ref={scroller}
          onWheel={settle}
          onPointerDown={settle}
          onKeyDown={settle}
          onScroll={() => {
            if (scroller.scrollTop < -1 && !firstId()) showFrom(first());
            fillOrLoad();
            readLatest();
            rejoinLive();
            setAway(scroller.scrollTop < -400);
          }}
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
            <Show when={atStart() && first() === 0} fallback={<Skeleton rows={events().length ? 3 : 6} />}>
              <div class="timeline-start">
                <h2>
                  <EmojiText text={props.name} />
                </h2>
                <p>Start of the conversation</p>
                <Show when={room()?.predecessor}>
                  {(id) => (
                    <button class="predecessor" type="button" onClick={() => openRoom(id())}>
                      <History size={16} />
                      This room continues an older conversation
                      <ArrowRight size={16} />
                    </button>
                  )}
                </Show>
              </div>
            </Show>
            <Rows events={events()} from={first()} />
          </div>
        </div>
        <Show when={away() && !history()}>
          <button
            class="jump-latest"
            classList={{ unread: unreadCount() > 0 }}
            type="button"
            onClick={jumpToLatest}
          >
            <Show when={unreadCount() > 0}>
              <span>{unreadCount() > 99 ? "99+" : unreadCount()} new</span>
            </Show>
            <ArrowDown size={18} />
          </button>
        </Show>
        <Show when={history()}>
          <div class="history-bar">
            <span>You're viewing older messages</span>
            <button class="button" type="button" onClick={presentNow}>
              <ArrowDown size={16} />
              Jump to present
            </button>
          </div>
        </Show>
        <Show when={!history() && room()?.replacement}>
          {(id) => (
            <div class="history-bar">
              <span>This room has been replaced</span>
              <button class="button primary" type="button" onClick={() => openRoom(id())}>
                Go to the new room
                <ArrowRight size={16} />
              </button>
            </div>
          )}
        </Show>
        <Show when={!history() && !room()?.replacement}>
          <Typing roomId={props.roomId} />
        </Show>
        <Lightbox roomId={props.roomId} />
        <SeenByPopover />
      </div>
    </ViewContext.Provider>
  );
}
