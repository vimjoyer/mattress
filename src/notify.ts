import { createEffect, createSignal, onCleanup } from "solid-js";
import { memberOf, state } from "./matrix/client";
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

function preview(id: string) {
  const event = state.timelines[id]?.events.at(-1);
  if (!event || !notificationPreview()) return undefined;
  const name = memberOf(id, event.sender).name ?? event.sender;
  if (event.type === "m.room.encrypted") return `${name}: Encrypted message`;
  const body = typeof event.content.body === "string" ? event.content.body : "";
  return body ? `${name}: ${body.slice(0, 200)}` : undefined;
}

export function trackNotifications() {
  const counts = new Map<string, { unread: number; highlights: number; marked: boolean }>();
  createEffect(() => {
    if (state.status !== "live") return;
    for (const room of Object.values(state.rooms)) {
      const previous = counts.get(room.id) ?? (state.loaded ? { unread: 0, highlights: 0, marked: false } : undefined);
      counts.set(room.id, { unread: room.unread, highlights: room.highlights, marked: room.marked });
      if (!previous) continue;
      const mention = room.highlights > previous.highlights;
      if (!mention && (room.unread <= previous.unread || (room.marked && !previous.marked))) continue;
      if (mention && !desktopNotifications() && permission() === "default" && !localStorage.getItem(askedKey))
        setAsking(true);
      if (document.hasFocus() && roomId() === room.id) continue;
      if (room.noisy) playSound();
      if (!desktopNotifications() || permission() !== "granted") continue;
      const notification = new Notification(room.name, { body: preview(room.id), tag: room.id });
      notification.onclick = () => {
        focus();
        goToRoom(room.id);
      };
    }
  });
  onCleanup(() => counts.clear());
}
