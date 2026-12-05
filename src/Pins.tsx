import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Pin, PinOff } from "lucide-solid";
import { Avatar } from "./Avatar";
import { colorFor } from "./colors";
import { fetchEvent, memberOf, setPinned, state } from "./matrix/client";
import type { TimelineEvent } from "./matrix/types";
import { eventPreview, nameOf } from "./Message";
import { jumpToEvent } from "./Timeline";
import "./Pins.css";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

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
              <span class="pinned-preview">Message unavailable</span>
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
                <span class="pinned-preview">{eventPreview(current()) || current().type}</span>
              </span>
            </>
          )}
        </Show>
      </button>
      <button class="icon-button pinned-unpin" type="button" aria-label="Unpin" title="Unpin" onClick={unpin}>
        <PinOff size={16} />
      </button>
    </div>
  );
}

export function PinsButton(props: { roomId: string }) {
  let button!: HTMLButtonElement;
  const [open, setOpen] = createSignal(false);
  const pinned = () => [...(state.rooms[props.roomId]?.pinnedEvents ?? [])].reverse();
  const close = () => setOpen(false);
  const onPointer = (event: PointerEvent) => {
    if (open() && !(event.target as HTMLElement).closest(".pins, .pins-button")) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open()) return;
    event.stopPropagation();
    close();
  };
  addEventListener("pointerdown", onPointer, true);
  addEventListener("keydown", onKey, true);
  onCleanup(() => {
    removeEventListener("pointerdown", onPointer, true);
    removeEventListener("keydown", onKey, true);
  });
  const place = () => {
    const rect = button.getBoundingClientRect();
    return { top: `${rect.bottom + 8}px`, right: `${innerWidth - rect.right}px` };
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
          <section class="pins" style={place()} aria-label="Pinned messages">
            <h3>Pinned messages</h3>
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
                        close();
                        jumpToEvent(props.roomId, id);
                      }}
                    />
                  )}
                </For>
              </div>
            </Show>
          </section>
        </Portal>
      </Show>
    </>
  );
}
