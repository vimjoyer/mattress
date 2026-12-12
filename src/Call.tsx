import { createEffect, createSignal, For, lazy, onCleanup, onMount, Show } from "solid-js";
import { Phone } from "lucide-solid";
import { Avatar } from "./Avatar";
import { call, checkLivekit, livekit, setCallHost } from "./callState";
import { loadMembers, memberOf, state } from "./matrix/client";
import { callMemberType } from "./matrix/rtc";
import { session } from "./matrix/session";
import { goToRoom } from "./nav";
import { canSendState } from "./matrix/permissions";
import { EmojiText } from "./Twemoji";
import "./Call.css";

const loadWidget = () => import("./widget");
const CallBarPanel = lazy(() => import("./CallBar").then((module) => ({ default: module.CallBar })));

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

const [slotted, setSlotted] = createSignal(false);
const [callChat, setCallChat] = createSignal(false);

export { callChat, setCallChat };

const allowed = (roomId: string) => canSendState(state.rooms[roomId], session()?.userId ?? "", callMemberType);

const blocked = (roomId: string) =>
  !allowed(roomId)
    ? "You can't join calls in this room"
    : livekit() || state.rooms[roomId]?.call?.length
      ? undefined
      : "Your server doesn't support calls";

export async function startCall(roomId: string) {
  setCallChat(false);
  if (!allowed(roomId)) return;
  if (state.rooms[roomId]?.call?.length || (await checkLivekit())) await (await loadWidget()).joinCall(roomId);
}

export function showCall() {
  setCallChat(false);
  goToRoom(call.roomId);
}

const hangUp = () => call.roomId && void loadWidget().then((widget) => widget.endCall());

export function CallHost() {
  createEffect(() => call.roomId && !state.rooms[call.roomId] && hangUp());
  onCleanup(hangUp);
  return <div class="call-frame" classList={{ shown: slotted() }} ref={setCallHost} />;
}

function People(props: { roomId: string; size: number; max: number }) {
  createEffect(() => state.rooms[props.roomId]?.call?.length && loadMembers(props.roomId));
  const users = () => state.rooms[props.roomId]?.call ?? [];
  return (
    <span class="call-stack">
      <For each={users().slice(0, props.max)}>
        {(userId) => (
          <Avatar
            id={userId}
            name={memberOf(props.roomId, userId).name || localpart(userId)}
            mxc={memberOf(props.roomId, userId).avatar}
            size={props.size}
          />
        )}
      </For>
      <Show when={users().length > props.max}>
        <span class="call-more" style={{ "--size": `${props.size}px` }}>
          +{users().length - props.max}
        </span>
      </Show>
    </span>
  );
}

export function CallPeople(props: { roomId: string }) {
  createEffect(() => state.rooms[props.roomId]?.call?.length && loadMembers(props.roomId));
  return (
    <Show when={state.rooms[props.roomId]?.call?.length}>
      <ul class="call-people">
        <For each={state.rooms[props.roomId]!.call}>
          {(userId) => {
            const member = () => memberOf(props.roomId, userId);
            return (
              <li>
                <Avatar id={userId} name={member().name || localpart(userId)} mxc={member().avatar} size={20} />
                <span>
                  <EmojiText text={member().name || localpart(userId)} />
                </span>
              </li>
            );
          }}
        </For>
      </ul>
    </Show>
  );
}

export function CallButton(props: { roomId: string }) {
  onMount(() => void checkLivekit());
  return (
    <button
      class="icon-button"
      onClick={() => void startCall(props.roomId)}
      disabled={!!blocked(props.roomId)}
      aria-label={state.rooms[props.roomId]?.call?.length ? "Join call" : "Start call"}
      title={blocked(props.roomId) ?? (state.rooms[props.roomId]?.call?.length ? "Join call" : "Start call")}
    >
      <Phone size={20} />
    </button>
  );
}

export function JoinBar(props: { roomId: string }) {
  return (
    <Show when={state.rooms[props.roomId]?.call?.length && call.roomId !== props.roomId}>
      <div class="join-bar">
        <span class="join-bar-people">
          <People roomId={props.roomId} size={24} max={3} />
          <span class="join-bar-count">{state.rooms[props.roomId]?.call?.length} in call</span>
        </span>
        <button
          class="button primary"
          onClick={() => void startCall(props.roomId)}
          disabled={!!blocked(props.roomId)}
          title={blocked(props.roomId)}
        >
          <Phone size={16} />
          Join
        </button>
      </div>
    </Show>
  );
}

export function CallView(props: { roomId: string }) {
  onMount(() => void checkLivekit());
  return (
    <Show
      when={call.roomId === props.roomId}
      fallback={
        <div class="call-idle">
          <People roomId={props.roomId} size={56} max={5} />
          <button
            class="button primary"
            onClick={() => void startCall(props.roomId)}
            disabled={!!blocked(props.roomId)}
            title={blocked(props.roomId)}
          >
            <Phone size={18} />
            Join call
          </button>
        </div>
      }
    >
      <div
        class="call-slot"
        ref={() => {
          setSlotted(true);
          onCleanup(() => setSlotted(false));
        }}
      />
    </Show>
  );
}

export function CallBar() {
  return (
    <Show when={call.roomId}>
      <CallBarPanel />
    </Show>
  );
}
