import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { ArrowLeftRight, Bug, ExternalLink, Plus, RotateCcw, TriangleAlert, X } from "lucide-solid";
import { cached, errorText, Group, Row, Selectable } from "../controls";
import { ignoredUsers, setIgnoredUsers } from "../matrix/actions";
import { clearCache } from "../matrix/cache";
import { state } from "../matrix/client";
import { session } from "../matrix/session";
import {
  actionFor,
  bind,
  bindingOf,
  comboOf,
  isChanged,
  keyActions,
  keyLabel,
  keyParts,
  modifiersOf,
  resetKeys,
  type KeyAction,
} from "../keymap";
import { Keys, shortcutGroups } from "../Shortcuts";
import { Entries } from "./registry";

function IgnoredUsers() {
  const [error, setError] = createSignal<string>();
  const [users, { mutate }] = cached("ignored", () =>
    ignoredUsers().catch((failure) => void setError(errorText(failure))),
  );
  let input!: HTMLInputElement;
  const save = (next: string[]) => {
    const previous = users();
    if (!previous) return;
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
    const current = users();
    if (!current) return;
    input.value = "";
    save([...new Set([...current, userId])]);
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

function Binding(props: { action: KeyAction }) {
  let button!: HTMLButtonElement;
  const [recording, setRecording] = createSignal(false);
  const [held, setHeld] = createSignal<string[]>([]);
  const [clash, setClash] = createSignal<{ combo: string; other: KeyAction }>();
  const stop = () => {
    setRecording(false);
    setHeld([]);
  };
  const record = (combo: string) => {
    stop();
    const other = actionFor(combo);
    if (!other || other.id === props.action.id) bind(props.action.id, combo);
    else setClash({ combo, other });
  };
  const swap = () => {
    const current = clash();
    if (!current) return;
    bind(current.other.id, bindingOf(props.action.id));
    bind(props.action.id, current.combo);
    setClash(undefined);
  };
  const onKey = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "keyup") return setHeld(modifiersOf(event));
    if (event.key === "Escape" && !modifiersOf(event).length) return stop();
    const combo = comboOf(event);
    if (combo) record(combo);
    else setHeld(modifiersOf(event));
  };
  const onPointer = (event: PointerEvent) => {
    if (event.target !== button && !button.contains(event.target as Node)) stop();
  };
  createEffect(() => {
    if (!recording()) return;
    setClash(undefined);
    addEventListener("keydown", onKey, true);
    addEventListener("keyup", onKey, true);
    addEventListener("pointerdown", onPointer, true);
    addEventListener("blur", stop);
    onCleanup(() => {
      removeEventListener("keydown", onKey, true);
      removeEventListener("keyup", onKey, true);
      removeEventListener("pointerdown", onPointer, true);
      removeEventListener("blur", stop);
    });
  });
  return (
    <div class="keybind" classList={{ clashing: !!clash() }} data-setting={`key-${props.action.id}`}>
      <div class="keybind-row">
        <span class="keybind-label">{props.action.label}</span>
        <Show when={isChanged(props.action.id) && !recording()}>
          <button
            type="button"
            class="icon-button keybind-reset"
            aria-label={`Reset ${props.action.label}`}
            title="Reset to default"
            onClick={() => bind(props.action.id, keyActions.find((action) => action.id === props.action.id)!.keys)}
          >
            <RotateCcw size={15} />
          </button>
        </Show>
        <button
          ref={button}
          type="button"
          class="keybind-keys"
          classList={{ recording: recording(), changed: isChanged(props.action.id) }}
          aria-label={recording() ? "Press a new shortcut" : `Change ${props.action.label}, now ${keyLabel(bindingOf(props.action.id))}`}
          onClick={() => setRecording(!recording())}
        >
          <Show
            when={recording()}
            fallback={<Keys combo={bindingOf(props.action.id)} />}
          >
            <Show when={held().length} fallback={<span class="keybind-prompt">Press keys</span>}>
              <span class="key-combo">
                <For each={keyParts(held().join("+"))}>{(part) => <kbd>{part}</kbd>}</For>
              </span>
            </Show>
          </Show>
        </button>
      </div>
      <Show when={clash()}>
        {(current) => (
          <div class="keybind-clash" role="alert">
            <TriangleAlert size={16} />
            <span class="keybind-clash-text">
              <Keys combo={current().combo} /> is used by <b>{current().other.label}</b>
            </span>
            <button type="button" class="button" onClick={() => setClash(undefined)}>
              Cancel
            </button>
            <button type="button" class="button primary" onClick={swap}>
              <ArrowLeftRight size={15} />
              Swap
            </button>
          </div>
        )}
      </Show>
    </div>
  );
}

export function Keyboard() {
  const changed = () => keyActions.some((action) => isChanged(action.id));
  return (
    <>
      <For each={shortcutGroups()}>
        {(group) => (
          <Group title={group.title} anchor={group.title === "Navigation" ? "shortcuts" : undefined}>
            <For each={group.actions}>{(action) => <Binding action={action} />}</For>
            <For each={group.fixed}>
              {(key) => (
                <div class="keybind">
                  <div class="keybind-row">
                    <span class="keybind-label">{key.label}</span>
                    <span class="keybind-fixed">
                      <For each={key.keys}>{(combo) => <Keys combo={combo} />}</For>
                    </span>
                  </div>
                </div>
              )}
            </For>
          </Group>
        )}
      </For>
      <Show when={changed()}>
        <button type="button" class="button keybind-reset-all" onClick={resetKeys}>
          <RotateCcw size={16} />
          Reset all shortcuts
        </button>
      </Show>
    </>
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
        <img class="about-logo" src="/logo.svg" alt="" />
        <div class="about-title">
          <strong>Mattress</strong>
          <span>Thanks for using Mattress ❤️ Please report any issues on GitHub.</span>
        </div>
      </div>
      <div class="about-links">
        <a class="button" href="https://github.com/vimjoyer/mattress" target="_blank" rel="noreferrer">
          <ExternalLink size={16} />
          GitHub
        </a>
        <a class="button" href="https://github.com/vimjoyer/mattress/issues/new" target="_blank" rel="noreferrer">
          <Bug size={16} />
          Report an issue
        </a>
      </div>
      <p class="about-credit">
        Calls use{" "}
        <a href="https://github.com/element-hq/element-call" target="_blank" rel="noreferrer">
          Element Call
        </a>
      </p>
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
