import { createSignal, onCleanup } from "solid-js";
import { memberOf, onNotify, state } from "./matrix/client";
import type { TimelineEvent } from "./matrix/types";
import { goToRoom, roomId } from "./nav";
import { desktopNotifications, notificationPreview, notificationSound, setSetting, soundVolume } from "./settings";

const askedKey = "mattress.notificationsAsked";

const permission = () => (typeof Notification === "undefined" ? "denied" : Notification.permission);

const [asking, setAsking] = createSignal(false);

export const askingForNotifications = asking;

export function stopAskingForNotifications() {
  localStorage.setItem(askedKey, "1");
  setAsking(false);
}

export async function enableNotifications() {
  stopAskingForNotifications();
  if ((await Notification.requestPermission()) === "granted") setSetting("desktopNotifications", true);
}

const tones: Record<string, [number, number, number, OscillatorType][]> = {
  ping: [[880, 0, 0.18, "sine"], [1320, 0.07, 0.2, "sine"]],
  pop: [[520, 0, 0.09, "triangle"]],
  chime: [[660, 0, 0.35, "triangle"], [990, 0.12, 0.4, "triangle"]],
};

let audio: AudioContext | undefined;

export function playSound(name = notificationSound(), volume = soundVolume()) {
  const notes = tones[name];
  if (!notes || volume <= 0) return;
  audio ??= new AudioContext();
  const start = audio.currentTime;
  for (const [frequency, offset, length, type] of notes) {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start + offset);
    gain.gain.linearRampToValueAtTime(volume * 0.25, start + offset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + length);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start + offset);
    oscillator.stop(start + offset + length);
  }
}

function preview(roomId: string, event: TimelineEvent) {
  if (!notificationPreview()) return undefined;
  const name = memberOf(roomId, event.sender).name ?? event.sender;
  if (event.type === "m.room.encrypted") return `${name}: Encrypted message`;
  const body = typeof event.content.body === "string" ? event.content.body : "";
  return body ? `${name}: ${body.slice(0, 200)}` : undefined;
}

export function trackNotifications() {
  onNotify(({ roomId: id, event, highlight, sound }) => {
    if (!state.loaded) return;
    if (highlight && !desktopNotifications() && permission() === "default" && !localStorage.getItem(askedKey))
      setAsking(true);
    if (document.hasFocus() && roomId() === id) return;
    if (sound) playSound();
    if (!desktopNotifications() || permission() !== "granted") return;
    const notification = new Notification(state.rooms[id]?.name ?? id, { body: preview(id, event), tag: id });
    notification.onclick = () => {
      focus();
      goToRoom(id);
    };
  });
  onCleanup(() => onNotify(undefined));
}
