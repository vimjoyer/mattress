import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js";
import { ShieldAlert, ShieldCheck, ShieldQuestion, X, type LucideProps } from "lucide-solid";
import { call, joinedMembers, state, watchPresence } from "./matrix/client";
import { session } from "./matrix/session";
import type { Presence, Trust } from "./matrix/types";
import { roomId } from "./nav";
import { myPresence, setSetting } from "./settings";
import "./Presence.css";

export const presenceLabels: Record<Presence["presence"], string> = {
  online: "Online",
  unavailable: "Away",
  offline: "Offline",
};

const choices: { value: Presence["presence"]; label: string }[] = [
  { value: "online", label: "Online" },
  { value: "unavailable", label: "Away" },
  { value: "offline", label: "Invisible" },
];

export const trustLabels: Record<Trust, string> = {
  verified: "Verified",
  unverified: "Not verified",
  warning: "Has sessions they did not verify",
  changed: "Identity changed since you verified them",
  reset: "Identity was reset",
};

const trustIcons: Record<Trust, (props: LucideProps) => JSX.Element> = {
  verified: ShieldCheck,
  unverified: ShieldQuestion,
  warning: ShieldAlert,
  changed: ShieldAlert,
  reset: ShieldQuestion,
};

const me = () => session()?.userId ?? "";

export function trackPresence() {
  const watched = createMemo(() => {
    const open = roomId();
    const users = new Set<string>();
    for (const room of Object.values(state.rooms)) if (room.dmUser) users.add(room.dmUser);
    for (const [userId] of open ? joinedMembers(open) : []) users.add(userId);
    return [...users].sort().join("\n");
  });
  createEffect(on(watched, (users) => watchPresence(users ? users.split("\n") : [])));

  const refresh = () => {
    if (document.visibilityState === "visible") void call("setPresence", myPresence()).catch(() => {});
  };
  createEffect(on(myPresence, refresh));
  const timer = setInterval(refresh, 240_000);
  document.addEventListener("visibilitychange", refresh);
  onCleanup(() => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", refresh);
  });
}

export function presenceOf(userId: string) {
  if (!state.presenceSupported) return undefined;
  if (userId === me()) return { ...state.presence[userId], presence: myPresence() } as Presence;
  return state.presence[userId];
}

export function PresenceDot(props: { userId: string }) {
  const presence = () => presenceOf(props.userId);
  return (
    <Show when={presence()}>
      {(current) => (
        <span
          class={`presence-dot ${current().presence}`}
          title={[presenceLabels[current().presence], current().status].filter(Boolean).join(": ")}
        />
      )}
    </Show>
  );
}

export function TrustShield(props: { roomId?: string; userId: string; size?: number }) {
  const trust = () =>
    !props.roomId || state.rooms[props.roomId]?.encrypted ? state.trust[props.userId] : undefined;
  return (
    <Show when={trust()}>
      {(current) => (
        <span class={`trust-shield ${current()}`} title={trustLabels[current()]} aria-label={trustLabels[current()]}>
          {trustIcons[current()]({ size: props.size ?? 14 })}
        </span>
      )}
    </Show>
  );
}

export function StatusPanel() {
  const status = () => state.presence[me()]?.status ?? "";
  const [draft, setDraft] = createSignal<string>();
  const save = (next: string) => {
    setDraft(undefined);
    if (next.trim() === status()) return;
    void call("setPresence", myPresence(), next.trim()).catch(() => setDraft(next));
  };
  return (
    <div class="status-panel">
      <form
        class="status-form"
        onSubmit={(event) => {
          event.preventDefault();
          save(draft() ?? status());
        }}
      >
        <input
          class="status-input"
          value={draft() ?? status()}
          placeholder="Set a status"
          aria-label="Status"
          maxLength={120}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onBlur={(event) => save(event.currentTarget.value)}
        />
        <Show when={draft() ?? status()}>
          <button type="button" class="icon-button" onClick={() => save("")} aria-label="Clear status" title="Clear status">
            <X size={14} />
          </button>
        </Show>
      </form>
      <For each={choices}>
        {(choice) => (
          <button
            class="status-choice"
            classList={{ active: myPresence() === choice.value }}
            onClick={() => setSetting("presence", choice.value)}
          >
            <span class={`presence-dot static ${choice.value}`} />
            {choice.label}
          </button>
        )}
      </For>
    </div>
  );
}
