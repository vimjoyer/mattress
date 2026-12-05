import { createSignal, For, Show } from "solid-js";
import { BedDouble, Plus, RotateCcw, X } from "lucide-solid";
import { cached, errorText, Group, Row, Selectable } from "../controls";
import { ignoredUsers, setIgnoredUsers } from "../matrix/actions";
import { clearCache } from "../matrix/cache";
import { state } from "../matrix/client";
import { session } from "../matrix/session";
import { Entries } from "./registry";

function IgnoredUsers() {
  const [users, { mutate }] = cached("ignored", ignoredUsers);
  const [error, setError] = createSignal<string>();
  let input!: HTMLInputElement;
  const save = (next: string[]) => {
    const previous = users();
    mutate(next);
    setError(undefined);
    setIgnoredUsers(next).catch((failure) => {
      mutate(previous);
      setError(errorText(failure));
    });
  };
  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const userId = input.value.trim();
    if (!/^@[^:]+:.+$/.test(userId)) return setError("Enter a full user ID, like @name:server.org");
    input.value = "";
    save([...new Set([...(users() ?? []), userId])]);
  };
  return (
    <Group title="Ignored users" anchor="ignored" hint="You will not see messages or invites from them.">
      <For each={users()}>
        {(userId) => (
          <div class="list-row">
            <span class="list-main selectable">{userId}</span>
            <button
              class="icon-button"
              onClick={() => save((users() ?? []).filter((user) => user !== userId))}
              aria-label={`Stop ignoring ${userId}`}
              title="Stop ignoring"
            >
              <X size={16} />
            </button>
          </div>
        )}
      </For>
      <form class="inline-form" onSubmit={add}>
        <input ref={input} class="input" placeholder="@someone:server.org" />
        <button class="button">
          <Plus size={16} />
          Ignore
        </button>
      </form>
      <Show when={error()}>
        <span class="field-error">{error()}</span>
      </Show>
    </Group>
  );
}

export function Privacy() {
  return (
    <>
      <Entries section="privacy" />
      <IgnoredUsers />
    </>
  );
}

export function Media() {
  return <Entries section="media" />;
}

export function Behavior() {
  return <Entries section="behavior" />;
}

const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl";

const shortcuts = [
  { label: "Open settings", keys: [mod, ","] },
  { label: "Close a dialog or menu", keys: ["Esc"] },
  { label: "Send message", keys: ["Enter"] },
  { label: "New line", keys: ["Shift", "Enter"] },
  { label: "Start typing a message", keys: ["Any letter"] },
];

export function Keyboard() {
  return (
    <Group anchor="shortcuts">
      <For each={shortcuts}>
        {(shortcut) => (
          <Row label={shortcut.label}>
            <span class="keys">
              <For each={shortcut.keys}>{(key) => <kbd>{key}</kbd>}</For>
            </span>
          </Row>
        )}
      </For>
    </Group>
  );
}

export function Advanced() {
  const reload = async () => {
    await clearCache().catch(() => {});
    location.reload();
  };
  return (
    <>
      <Entries section="advanced" />
      <Group title="Cache" anchor="cache">
        <Row label="Clear cache and reload" hint="Rooms and messages load again from the server.">
          <button class="button" onClick={reload}>
            <RotateCcw size={16} />
            Clear
          </button>
        </Row>
      </Group>
    </>
  );
}

export function About() {
  return (
    <>
      <div class="about-hero">
        <span class="about-logo">
          <BedDouble size={30} />
        </span>
        <strong>Mattress</strong>
      </div>
      <Group anchor="about">
        <Row label="Homeserver">
          <Selectable text={session()?.homeserver ?? ""} label="Copy homeserver" />
        </Row>
        <Row label="User ID">
          <Selectable text={session()?.userId ?? ""} label="Copy user ID" />
        </Row>
        <Row label="Session ID">
          <Selectable text={session()?.deviceId ?? ""} mono label="Copy session ID" />
        </Row>
        <Show when={state.crypto.version}>
          <Row label="Encryption">
            <span class="selectable mono">matrix-sdk-crypto {state.crypto.version}</span>
          </Row>
        </Show>
      </Group>
    </>
  );
}
