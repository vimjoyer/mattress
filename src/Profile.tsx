import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { render } from "solid-js/web";
import { AtSign, Check, Copy, EyeOff, LoaderCircle, MessageCircle, Shield, ShieldCheck, UserCheck } from "lucide-solid";
import { Avatar } from "./Avatar";
import { BottomSheet } from "./BottomSheet";
import { openImage } from "./Lightbox";
import { colorFor } from "./colors";
import { insertMention } from "./Composer";
import { setIgnored } from "./commands";
import { knownMember, memberOf, openDirect, roomReady, sortedRooms, state, verifyUser, watchTrust } from "./matrix/client";
import { session } from "./matrix/session";
import type { Room } from "./matrix/types";
import { openMenu, type MenuItem } from "./menu";
import { goToRoom, roomId as currentRoom } from "./nav";
import { phone } from "./panes";
import { dismiss, place, type Side } from "./popover";
import { TrustShield, trustLabels } from "./Presence";
import { showUsernames } from "./settings";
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
    return knownMember(current.userId);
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
    return sortedRooms().filter(
      (room) => !room.space && !room.invite && state.members[room.id]?.[userId]?.membership === "join",
    );
  });

  const copy = async () => {
    await navigator.clipboard.writeText(request()!.userId).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const openChat = async () => {
    setOpening(true);
    const roomId = await messageUser(request()!.userId);
    setOpening(false);
    if (roomId) {
      restoreFocus = undefined;
      setRequest(undefined);
    }
  };

  const visit = (roomId: string) => {
    restoreFocus = undefined;
    setRequest(undefined);
    goToRoom(roomId);
  };

  const trust = () => (!me() && state.crypto.identity ? state.trust[request()?.userId ?? ""] : undefined);

  const startVerification = () => {
    const userId = request()!.userId;
    restoreFocus = undefined;
    setRequest(undefined);
    verifyUser(userId);
  };

  createEffect(
    on(request, (next) => {
      setCopied(false);
      if (next && next.userId !== session()?.userId) watchTrust([next.userId]);
      if (!next) {
        restoreFocus?.focus();
        restoreFocus = undefined;
        return;
      }
      if (phone()) return;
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
      {(current) => {
        const content = (
          <div
            ref={card}
            class="profile-card"
            style={{
              left: `${position().left}px`,
              top: `${position().top}px`,
              width: phone() ? undefined : `${width}px`,
              "--tint": colorFor(current.userId),
            }}
            role="dialog"
            aria-label={name()}
            tabIndex={-1}
          >
            <div class="profile-banner" />
            <Show
              when={member().avatar}
              fallback={
                <div class="profile-avatar">
                  <Avatar id={current.userId} name={name()} mxc={member().avatar} size={84} />
                </div>
              }
            >
              {(mxc) => (
                <button
                  class="profile-avatar zoomable"
                  type="button"
                  aria-label="View avatar"
                  title="View avatar"
                  onClick={() => {
                    closeProfile();
                    openImage(mxc(), name(), current.userId);
                  }}
                >
                  <Avatar id={current.userId} name={name()} mxc={mxc()} size={84} />
                </button>
              )}
            </Show>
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
              <Show when={trust()}>
                {(level) => (
                  <div class="profile-trust">
                    <TrustShield userId={current.userId} size={16} />
                    <span>{trustLabels[level()]}</span>
                    <Show when={level() !== "verified" && level() !== "warning"}>
                      <button type="button" class="button" onClick={startVerification}>
                        <UserCheck size={16} />
                        Verify
                      </button>
                    </Show>
                  </div>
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
                        const label = name();
                        restoreFocus = undefined;
                        setRequest(undefined);
                        insertMention(current.userId, label);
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
        );
        return (
          <Show when={phone()} fallback={content}>
            <BottomSheet label={name()} class="profile-sheet" onClose={closeProfile}>
              {content}
            </BottomSheet>
          </Show>
        );
      }}
    </Show>
  );
}


export const usernameFor = (userId: string, name: string) => {
  const username = localpart(userId);
  return showUsernames() && name.toLowerCase() !== username.toLowerCase() ? username : undefined;
};

export const canSendState = (room: Room | undefined, userId: string, type: string) =>
  powerLevel(room, userId) >= (room?.power?.events?.[type] ?? room?.power?.stateDefault ?? 50);

export async function messageUser(userId: string) {
  const roomId = await openDirect(userId);
  if (roomId) goToRoom(await roomReady(roomId));
  return roomId;
}

export function openUserMenu(event: MouseEvent, userId: string, roomId?: string) {
  event.preventDefault();
  const me = session()?.userId;
  const name = (roomId ? memberOf(roomId, userId).name : undefined) ?? localpart(userId);
  const ignored = state.ignored.includes(userId);
  const items: MenuItem[] = [
    ...(roomId && roomId === currentRoom()
      ? [{ label: "Mention", icon: AtSign, action: () => insertMention(userId, name) }]
      : []),
    ...(userId !== me ? [{ label: "Message", icon: MessageCircle, action: () => void messageUser(userId) }] : []),
    ...(userId !== me && state.crypto.identity && state.trust[userId] !== "verified"
      ? [{ label: "Verify", icon: UserCheck, action: () => verifyUser(userId) }]
      : []),
    { label: "Copy user ID", icon: Copy, action: () => void navigator.clipboard.writeText(userId).catch(() => {}) },
    ...(userId !== me
      ? [{ label: ignored ? "Unignore" : "Ignore", icon: EyeOff, danger: !ignored, action: () => void setIgnored(userId, !ignored) }]
      : []),
  ];
  const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect();
  const keyboard = event.clientX === 0 && event.clientY === 0 && rect;
  openMenu({ x: keyboard ? rect.left : event.clientX, y: keyboard ? rect.bottom : event.clientY, items });
}
