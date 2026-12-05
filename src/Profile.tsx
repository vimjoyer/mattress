import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { render } from "solid-js/web";
import { AtSign, Check, Copy, LoaderCircle, MessageCircle, Shield, ShieldCheck } from "lucide-solid";
import { Avatar } from "./Avatar";
import { colorFor } from "./colors";
import { insertMention } from "./Composer";
import { openDirect, sortedRooms, state } from "./matrix/client";
import { session } from "./matrix/session";
import type { Room } from "./matrix/types";
import { goToRoom } from "./nav";
import { dismiss, place, type Side } from "./popover";
import "./Profile.css";

type Request = { userId: string; anchor: HTMLElement; roomId?: string; side: Side };

const width = 300;

const [request, setRequest] = createSignal<Request>();
let host: HTMLElement | undefined;

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

export const powerLevel = (room: Room | undefined, userId: string) =>
  room?.power ? (room.power.users[userId] ?? room.power.usersDefault) : 0;

export const roleOf = (level: number) => (level >= 100 ? "Admin" : level >= 50 ? "Moderator" : undefined);

export function openProfile(userId: string, anchor: HTMLElement, roomId?: string, side: Side = "right") {
  if (!host) {
    host = document.createElement("div");
    document.body.append(host);
    render(() => <ProfileCard />, host);
  }
  setRequest((current) =>
    current?.userId === userId && current.anchor === anchor ? undefined : { userId, anchor, roomId, side },
  );
}

export const closeProfile = () => setRequest(undefined);

function ProfileCard() {
  let card!: HTMLDivElement;
  let message!: HTMLButtonElement;
  const [position, setPosition] = createSignal({ left: -9999, top: 0 });
  const [copied, setCopied] = createSignal(false);
  const [opening, setOpening] = createSignal(false);
  let restoreFocus: HTMLElement | undefined;

  const member = createMemo(() => {
    const current = request();
    if (!current) return {};
    const inRoom = current.roomId ? state.members[current.roomId]?.[current.userId] : undefined;
    if (inRoom?.name || inRoom?.avatar) return inRoom;
    if (current.userId === session()?.userId) return state.profile;
    return Object.values(state.members).find((members) => members[current.userId]?.name)?.[current.userId] ?? {};
  });

  const name = () => member().name || localpart(request()?.userId ?? "");
  const me = () => request()?.userId === session()?.userId;
  const role = () => {
    const current = request();
    return current?.roomId ? roleOf(powerLevel(state.rooms[current.roomId], current.userId)) : undefined;
  };

  const shared = createMemo(() => {
    const userId = request()?.userId;
    if (!userId || me()) return [];
    return sortedRooms().filter((room) => !room.space && !room.invite && state.members[room.id]?.[userId]);
  });

  const copy = async () => {
    await navigator.clipboard.writeText(request()!.userId).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const openChat = async () => {
    const userId = request()!.userId;
    setOpening(true);
    const roomId = await openDirect(userId);
    setOpening(false);
    if (roomId) {
      restoreFocus = undefined;
      setRequest(undefined);
      goToRoom(roomId);
    }
  };

  const visit = (roomId: string) => {
    restoreFocus = undefined;
    setRequest(undefined);
    goToRoom(roomId);
  };

  createEffect(
    on(request, (next) => {
      setCopied(false);
      if (!next) {
        restoreFocus?.focus();
        restoreFocus = undefined;
        return;
      }
      restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      queueMicrotask(() => {
        setPosition(place(next.anchor.getBoundingClientRect(), width, card.offsetHeight, next.side));
        (message ?? card).focus({ preventScroll: true });
      });
      onCleanup(dismiss(() => card, () => next.anchor, () => setRequest(undefined)));
    }),
  );

  return (
    <Show when={request()} keyed>
      {(current) => (
        <div
          ref={card}
          class="profile-card"
          style={{ left: `${position().left}px`, top: `${position().top}px`, width: `${width}px`, "--tint": colorFor(current.userId) }}
          role="dialog"
          aria-label={name()}
          tabIndex={-1}
        >
          <div class="profile-banner" />
          <div class="profile-avatar">
            <Avatar id={current.userId} name={name()} mxc={member().avatar} size={84} />
          </div>
          <div class="profile-body">
            <div class="profile-names">
              <h3>{name()}</h3>
              <div class="profile-id">
                <span class="selectable">{current.userId}</span>
                <button
                  type="button"
                  class="icon-button small"
                  onClick={copy}
                  aria-label="Copy user ID"
                  title={copied() ? "Copied" : "Copy user ID"}
                >
                  <Show when={copied()} fallback={<Copy size={14} />}>
                    <Check size={14} />
                  </Show>
                </button>
              </div>
            </div>
            <Show when={role()}>
              {(label) => (
                <span class="profile-role" classList={{ admin: label() === "Admin" }}>
                  <Show when={label() === "Admin"} fallback={<Shield size={14} />}>
                    <ShieldCheck size={14} />
                  </Show>
                  {label()}
                </span>
              )}
            </Show>
            <Show when={shared().length}>
              <section class="profile-shared">
                <h4>Shared rooms</h4>
                <For each={shared().slice(0, 4)}>
                  {(room) => (
                    <button type="button" class="profile-room" onClick={() => visit(room.id)}>
                      <Avatar id={room.id} name={room.name} mxc={room.avatar} size={22} square={!room.dm} />
                      <span>{room.name}</span>
                    </button>
                  )}
                </For>
                <Show when={shared().length > 4}>
                  <span class="profile-more">and {shared().length - 4} more</span>
                </Show>
              </section>
            </Show>
            <Show when={!me()}>
              <div class="profile-actions">
                <button ref={message} type="button" class="button primary" onClick={openChat} disabled={opening()}>
                  <Show when={opening()} fallback={<MessageCircle size={17} />}>
                    <LoaderCircle size={17} class="spin" />
                  </Show>
                  Message
                </button>
                <Show when={current.roomId}>
                  <button
                    type="button"
                    class="button"
                    title="Mention"
                    onClick={() => {
                      restoreFocus = undefined;
                      setRequest(undefined);
                      insertMention(current.userId, name());
                    }}
                  >
                    <AtSign size={17} />
                    Mention
                  </button>
                </Show>
              </div>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}

export const canSendState = (room: Room | undefined, userId: string, type: string) =>
  powerLevel(room, userId) >= (room?.power?.events?.[type] ?? room?.power?.stateDefault ?? 50);
