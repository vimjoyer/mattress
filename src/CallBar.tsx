import { Show } from "solid-js";
import {
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  PhoneOff,
  ScreenShare,
  ScreenShareOff,
  Video,
  VideoOff,
} from "lucide-solid";
import { call } from "./callState";
import { showCall } from "./Call";
import { state } from "./matrix/client";
import { EmojiText } from "./Twemoji";
import { canShareScreen, leaveCall, toggleCamera, toggleDeafen, toggleMic, toggleScreenShare } from "./widget";
import "./CallBar.css";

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
