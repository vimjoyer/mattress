import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { MessageSquareOff, Pin, PinOff } from "lucide-solid";
import { Avatar } from "./Avatar";
import { colorFor } from "./colors";
import { fetchEvent, memberOf, roomRelations, setPinned, state } from "./matrix/client";
import { canSendState } from "./matrix/permissions";
import { session } from "./matrix/session";
import type { TimelineEvent } from "./matrix/types";
import { eventPreview, nameOf } from "./Message";
import { dismiss, place } from "./popover";
import { jumpToEvent } from "./Timeline";
import "./Pins.css";

const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const findEvent = (roomId: string, eventId: string): TimelineEvent | null | undefined =>
  state.timelines[roomId]?.events.find((event) => event.id === eventId) ?? state.events[eventId];

function PinnedItem(props: { roomId: string; eventId: string; onJump: () => void }) {
  const event = () => findEvent(props.roomId, props.eventId);
  createEffect(() => {
    if (event() === undefined) fetchEvent(props.roomId, props.eventId);
  });
  const unpin = () =>
    setPinned(
      props.roomId,
      (state.rooms[props.roomId]?.pinnedEvents ?? []).filter((id) => id !== props.eventId),
    );
  return (
    <div class="pinned-item">
      <button class="pinned-open" type="button" onClick={props.onJump}>
        <Show
          when={event()}
          fallback={
            <Show
              when={event() === null}
              fallback={
                <span class="pinned-loading">
                  <span class="skeleton-avatar" style={{ "--size": "28px" }} />
                  <span class="skeleton-line" style={{ "--width": "60%" }} />
                </span>
              }
            >
              <span class="pinned-missing">
                <span class="pinned-missing-icon">
                  <MessageSquareOff size={15} />
                </span>
                Message unavailable
              </span>
            </Show>
          }
        >
          {(current) => (
            <>
              <Avatar
                id={current().sender}
                name={nameOf(props.roomId, current().sender)}
                mxc={memberOf(props.roomId, current().sender).avatar}
                size={28}
              />
              <span class="pinned-text">
                <span class="pinned-head">
                  <strong style={{ color: colorFor(current().sender) }}>
                    {nameOf(props.roomId, current().sender)}
                  </strong>
                  <time>{dateFormat.format(current().ts)}</time>
                </span>
                <span class="pinned-preview">{eventPreview(current(), roomRelations(props.roomId, current())) || "Message"}</span>
              </span>
            </>
          )}
        </Show>
      </button>
      <Show when={canSendState(state.rooms[props.roomId], session()?.userId ?? "", "m.room.pinned_events")}>
        <button class="icon-button pinned-unpin" type="button" aria-label="Unpin" title="Unpin" onClick={unpin}>
          <PinOff size={16} />
        </button>
      </Show>
    </div>
  );
}

export function PinnedList(props: { roomId: string; onJump: () => void }) {
  const pinned = () => [...(state.rooms[props.roomId]?.pinnedEvents ?? [])].reverse();
  return (
    <Show
      when={pinned().length}
      fallback={
        <p class="pins-empty">
          <Pin size={18} />
          Nothing pinned yet
        </p>
      }
    >
      <div class="pins-list">
        <For each={pinned()}>
          {(id) => (
            <PinnedItem
              roomId={props.roomId}
              eventId={id}
              onJump={() => {
                props.onJump();
                jumpToEvent(props.roomId, id);
              }}
            />
          )}
        </For>
      </div>
    </Show>
  );
}

export function PinsButton(props: { roomId: string }) {
  let button!: HTMLButtonElement;
  let panel: HTMLElement | undefined;
  const [open, setOpen] = createSignal(false);
  const close = () => setOpen(false);
  createEffect(() => {
    if (open()) onCleanup(dismiss(() => panel, () => button, close));
  });
  const position = () => {
    const width = Math.min(384, innerWidth - 16);
    const { left, top } = place(button.getBoundingClientRect(), width, 0, "bottom");
    return { left: `${left}px`, top: `${top}px`, width: `${width}px`, "max-height": `min(32rem, ${innerHeight - top - 8}px)` };
  };
  return (
    <>
      <button
        ref={button}
        class="icon-button pins-button"
        classList={{ active: open() }}
        type="button"
        aria-label="Pinned messages"
        aria-expanded={open()}
        title="Pinned messages"
        onClick={() => setOpen(!open())}
      >
        <Pin size={19} />
      </button>
      <Show when={open()}>
        <Portal>
          <section ref={panel} class="pins" style={position()} aria-label="Pinned messages">
            <h3>Pinned messages</h3>
            <PinnedList roomId={props.roomId} onJump={close} />
          </section>
        </Portal>
      </Show>
    </>
  );
}
