import type { ClientWidgetApi, IRoomEvent, IWidgetApiRequest } from "matrix-widget-api";
import { call, callHost, idle, setCall } from "./callState";
import { onRtc, state, watchCall } from "./matrix/client";
import { session } from "./matrix/session";

type Controls = { setAudioEnabled: (enabled: boolean) => void };

let frame: HTMLIFrameElement | undefined;
let api: ClientWidgetApi | undefined;
let observer: MutationObserver | undefined;
let micBeforeDeafen = true;

const shareButton = () =>
  frame?.contentDocument?.querySelector<HTMLButtonElement>('[data-testid="incall_screenshare"]') ?? undefined;

function watchSharing() {
  const body = frame?.contentDocument?.body;
  if (!body) return;
  observer = new MutationObserver(() => setCall("sharing", shareButton()?.getAttribute("aria-checked") === "true"));
  observer.observe(body, { subtree: true, attributes: true, attributeFilter: ["aria-checked"] });
}

export function endCall() {
  api?.stop();
  frame?.remove();
  observer?.disconnect();
  api = frame = observer = undefined;
  setCall({ ...idle });
  watchCall(undefined);
}

function intent(roomId: string) {
  const room = state.rooms[roomId];
  const running = !!room?.call?.length;
  if (room?.dm) return running ? "join_existing_dm_voice" : "start_call_dm_voice";
  return running ? "join_existing_voice" : "start_call_voice";
}

export async function joinCall(roomId: string) {
  const current = session();
  const host = callHost();
  if (!host || !current || call.roomId === roomId) return;
  await leaveCall();
  const { connect } = await import("./driver");
  const widgetId = crypto.randomUUID();
  const params = new URLSearchParams({
    widgetId,
    parentUrl: `${location.origin}/`,
    roomId,
    userId: current.userId,
    deviceId: current.deviceId,
    baseUrl: current.homeserver,
    lang: navigator.language,
    theme: "dark",
    intent: intent(roomId),
    skipLobby: "true",
    header: "none",
    confineToRoom: "true",
  });
  frame = document.createElement("iframe");
  frame.allow = "camera; microphone; display-capture; autoplay; clipboard-write";
  frame.title = state.rooms[roomId]?.name ?? "Call";
  frame.src = `/element-call/index.html#?${params}`;
  host.append(frame);
  const messaging = connect(frame, widgetId, roomId);
  api = messaging;
  const on = (action: string, run: (data: Record<string, any>) => void) =>
    messaging.on(`action:${action}`, (event: CustomEvent<IWidgetApiRequest>) => {
      event.preventDefault();
      messaging.transport.reply(event.detail, {});
      run(event.detail.data);
    });
  on("io.element.join", () => {
    setCall("joined", true);
    watchSharing();
  });
  on("set_always_on_screen", () => {});
  on("im.vector.hangup", endCall);
  on("io.element.close", endCall);
  on("io.element.device_mute", (data) =>
    setCall({ audio: data.audio_enabled ?? call.audio, video: data.video_enabled ?? call.video }),
  );
  setCall({ ...idle, roomId });
  watchCall(roomId);
}

export async function leaveCall() {
  const current = api;
  if (!current) return;
  const closed = new Promise((resolve) => current.once("action:io.element.close", resolve));
  const timeout = new Promise((resolve) => setTimeout(resolve, 5000));
  await Promise.race([current.transport.send("im.vector.hangup", {}).then(() => closed), timeout]).catch(() => {});
  if (api === current) endCall();
}

const deviceMute = (data: { audio_enabled?: boolean; video_enabled?: boolean }) =>
  api?.transport.send("io.element.device_mute", data).catch(() => {});

export const toggleMic = () => void deviceMute({ audio_enabled: !call.audio });

export const toggleCamera = () => void deviceMute({ video_enabled: !call.video });

export function toggleDeafen() {
  const deafened = !call.deafened;
  (frame?.contentWindow as (Window & { controls?: Controls }) | null)?.controls?.setAudioEnabled(!deafened);
  if (deafened) micBeforeDeafen = call.audio;
  void deviceMute({ audio_enabled: deafened ? false : micBeforeDeafen });
  setCall("deafened", deafened);
}

export const toggleScreenShare = () => shareButton()?.click();

export const canShareScreen = () => !!navigator.mediaDevices?.getDisplayMedia;

onRtc((event) => {
  if (!api) return;
  if (event.type === "toDevice") {
    for (const { event: message, encrypted } of event.events)
      if (message.content?.room_id === call.roomId) void api.feedToDevice(message, encrypted).catch(() => {});
    return;
  }
  if (event.roomId !== call.roomId) return;
  for (const raw of event.events) {
    const message = raw as unknown as IRoomEvent;
    void api.feedEvent(message).catch(() => {});
    if (raw.state_key !== undefined) void api.feedStateUpdate(message).catch(() => {});
  }
});
