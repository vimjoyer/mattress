import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import {
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  ScreenShare,
  ScreenShareOff,
  Video,
  VideoOff,
} from "lucide-solid";
import { Avatar } from "./Avatar";
import {
  call,
  canShareScreen,
  checkLivekit,
  endCall,
  joinCall,
  leaveCall,
  livekit,
  setCallHost,
  toggleCamera,
  toggleDeafen,
  toggleMic,
  toggleScreenShare,
} from "./widget";
import { loadMembers, memberOf, state } from "./matrix/client";
import { goToRoom } from "./nav";
import { EmojiText } from "./Twemoji";
import "./Call.css";

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

const [slotted, setSlotted] = createSignal(false);
const [callChat, setCallChat] = createSignal(false);

export { callChat, setCallChat };

const noServer = "Your server doesn't support calls";

export const canJoin = (roomId: string) => livekit() || !!state.rooms[roomId]?.call?.length;

export async function startCall(roomId: string) {
  setCallChat(false);
  if (state.rooms[roomId]?.call?.length || (await checkLivekit())) await joinCall(roomId);
}

export function showCall() {
  setCallChat(false);
  goToRoom(call.roomId);
}

export function CallHost() {
  onCleanup(endCall);
  return <div class="call-frame" classList={{ shown: slotted() }} ref={setCallHost} />;
}

function People(props: { roomId: string; size: number }) {
  createEffect(() => state.rooms[props.roomId]?.call?.length && loadMembers(props.roomId));
  return (
    <For each={state.rooms[props.roomId]?.call ?? []}>
      {(userId) => (
        <Avatar
          id={userId}
          name={memberOf(props.roomId, userId).name || localpart(userId)}
          mxc={memberOf(props.roomId, userId).avatar}
          size={props.size}
        />
      )}
    </For>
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
      disabled={!canJoin(props.roomId)}
      aria-label={state.rooms[props.roomId]?.call?.length ? "Join call" : "Start call"}
      title={canJoin(props.roomId) ? (state.rooms[props.roomId]?.call?.length ? "Join call" : "Start call") : noServer}
    >
      <Phone size={20} />
    </button>
  );
}

export function JoinBar(props: { roomId: string }) {
  return (
    <Show when={state.rooms[props.roomId]?.call?.length && call.roomId !== props.roomId}>
      <div class="join-bar">
        <span class="call-stack">
          <People roomId={props.roomId} size={24} />
        </span>
        <button class="button primary" onClick={() => void startCall(props.roomId)}>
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
          <span class="call-stack">
            <People roomId={props.roomId} size={56} />
          </span>
          <button
            class="button primary"
            onClick={() => void startCall(props.roomId)}
            disabled={!canJoin(props.roomId)}
            title={canJoin(props.roomId) ? undefined : noServer}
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
  const room = () => (call.roomId ? state.rooms[call.roomId] : undefined);
  return (
    <Show when={room()}>
      {(current) => (
        <section class="call-bar" aria-label="Call">
          <div class="call-bar-head">
            <button class="call-bar-room" onClick={showCall} title="Show call">
              <span class="call-bar-status" classList={{ live: call.joined }}>
                {call.joined ? "Connected" : "Connecting"}
              </span>
              <span class="call-bar-name">
                <EmojiText text={current().name} />
              </span>
            </button>
            <button class="icon-button call-leave" onClick={() => void leaveCall()} aria-label="Leave" title="Leave">
              <PhoneOff size={18} />
            </button>
          </div>
          <div class="call-bar-controls">
            <button
              class="icon-button"
              classList={{ off: !call.audio }}
              onClick={toggleMic}
              aria-label={call.audio ? "Mute" : "Unmute"}
              aria-pressed={!call.audio}
              title={call.audio ? "Mute" : "Unmute"}
            >
              <Show when={call.audio} fallback={<MicOff size={18} />}>
                <Mic size={18} />
              </Show>
            </button>
            <button
              class="icon-button"
              classList={{ off: call.deafened }}
              onClick={toggleDeafen}
              aria-label={call.deafened ? "Undeafen" : "Deafen"}
              aria-pressed={call.deafened}
              title={call.deafened ? "Undeafen" : "Deafen"}
            >
              <Show when={call.deafened} fallback={<Headphones size={18} />}>
                <HeadphoneOff size={18} />
              </Show>
            </button>
            <button
              class="icon-button"
              classList={{ active: call.video }}
              onClick={toggleCamera}
              aria-label={call.video ? "Turn off camera" : "Turn on camera"}
              aria-pressed={call.video}
              title={call.video ? "Turn off camera" : "Turn on camera"}
            >
              <Show when={call.video} fallback={<VideoOff size={18} />}>
                <Video size={18} />
              </Show>
            </button>
            <Show when={canShareScreen()}>
              <button
                class="icon-button"
                classList={{ active: call.sharing }}
                onClick={toggleScreenShare}
                disabled={!call.joined}
                aria-label={call.sharing ? "Stop sharing" : "Share screen"}
                aria-pressed={call.sharing}
                title={call.sharing ? "Stop sharing" : "Share screen"}
              >
                <Show when={call.sharing} fallback={<ScreenShare size={18} />}>
                  <ScreenShareOff size={18} />
                </Show>
              </button>
            </Show>
          </div>
        </section>
      )}
    </Show>
  );
}
