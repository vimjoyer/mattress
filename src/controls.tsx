import { createResource, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { ArrowRight, Check, Copy, LoaderCircle } from "lucide-solid";
import { session } from "./matrix/session";
import { closeOnBack } from "./nav";

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const cache = new Map<string, unknown>();

const scoped = (key: string) => `${session()?.userId ?? ""} ${key}`;

export function cached<T>(key: string, fetcher: () => Promise<T>) {
  return createResource(() => warm(key, fetcher), { initialValue: cache.get(scoped(key)) as T });
}

export async function warm<T>(key: string, fetcher: () => Promise<T>) {
  const owner = scoped(key);
  const value = await fetcher();
  cache.set(owner, value);
  return value;
}

export function Group(props: { title?: string; hint?: string; anchor?: string; children: JSX.Element }) {
  return (
    <section class="group" data-setting={props.anchor}>
      <Show when={props.title}>
        <h3>{props.title}</h3>
      </Show>
      <Show when={props.hint}>
        <p class="hint">{props.hint}</p>
      </Show>
      {props.children}
    </section>
  );
}

export function Row(props: { label: string; hint?: string; children?: JSX.Element }) {
  return (
    <div class="row">
      <div class="row-text">
        <span class="row-label">{props.label}</span>
        <Show when={props.hint}>
          <span class="row-hint">{props.hint}</span>
        </Show>
      </div>
      {props.children}
    </div>
  );
}

export function Toggle(props: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label class="row toggle-row">
      <div class="row-text">
        <span class="row-label">{props.label}</span>
        <Show when={props.hint}>
          <span class="row-hint">{props.hint}</span>
        </Show>
      </div>
      <input
        type="checkbox"
        role="switch"
        class="switch"
        checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
    </label>
  );
}

export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div class="segmented" role="radiogroup" aria-label={props.label}>
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            role="radio"
            aria-checked={props.value === option.value}
            classList={{ active: props.value === option.value }}
            onClick={() => props.onChange(option.value)}
          >
            {option.label}
          </button>
        )}
      </For>
    </div>
  );
}

export function useSaving() {
  const [status, setStatus] = createSignal<"idle" | "saving" | "saved">("idle");
  const [error, setError] = createSignal<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  const run = async (task: () => Promise<unknown>) => {
    clearTimeout(timer);
    setStatus("saving");
    setError(undefined);
    try {
      await task();
      setStatus("saved");
      timer = setTimeout(() => setStatus("idle"), 1600);
      return true;
    } catch (failure) {
      setStatus("idle");
      setError(errorText(failure));
      return false;
    }
  };
  return { status, error, run };
}

export function useOptimistic<T>(source: () => T) {
  const saving = useSaving();
  const [pending, setPending] = createSignal<{ value: T }>();
  const value = () => (pending() ? pending()!.value : source());
  const set = (next: T, task: () => Promise<unknown>) => {
    setPending({ value: next });
    void saving.run(task).then((done) => done || setPending(undefined));
  };
  return { value, set, saving };
}

export function SaveState(props: { status: "idle" | "saving" | "saved" }) {
  return (
    <span class="save-state" classList={{ shown: props.status !== "idle" }} aria-live="polite">
      <Show when={props.status === "saving"} fallback={<Check size={15} />}>
        <LoaderCircle size={15} class="spin" />
      </Show>
    </span>
  );
}

export function Field(props: {
  label: JSX.Element;
  value: string;
  placeholder?: string;
  multiline?: boolean;
  disabled?: boolean;
  onSave: (value: string) => Promise<unknown>;
}) {
  const saving = useSaving();
  const save = (element: HTMLInputElement | HTMLTextAreaElement) => {
    const next = element.value.trim();
    if (next === props.value) return;
    void saving.run(() => props.onSave(next)).then((done) => {
      if (!done) element.value = props.value;
    });
  };
  const onKeyDown = (event: KeyboardEvent & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => {
    if (event.key === "Enter" && !(props.multiline && event.shiftKey)) {
      event.preventDefault();
      save(event.currentTarget);
    }
    if (event.key === "Escape" && event.currentTarget.value !== props.value) {
      event.stopPropagation();
      event.currentTarget.value = props.value;
    }
  };
  return (
    <label class="field setting-field">
      <span class="field-label">
        {props.label}
        <SaveState status={saving.status()} />
      </span>
      <Show
        when={props.multiline}
        fallback={
          <input
            value={props.value}
            placeholder={props.placeholder}
            disabled={props.disabled}
            onBlur={(event) => save(event.currentTarget)}
            onKeyDown={onKeyDown}
          />
        }
      >
        <textarea
          value={props.value}
          placeholder={props.placeholder}
          disabled={props.disabled}
          rows={3}
          onBlur={(event) => save(event.currentTarget)}
          onKeyDown={onKeyDown}
        />
      </Show>
      <Show when={saving.error()}>
        <span class="field-error">{saving.error()}</span>
      </Show>
    </label>
  );
}

export function CopyButton(props: { text: string; label?: string }) {
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  const copy = async () => {
    await navigator.clipboard.writeText(props.text);
    setCopied(true);
    clearTimeout(timer);
    timer = setTimeout(() => setCopied(false), 1400);
  };
  return (
    <button type="button" class="icon-button" onClick={copy} aria-label={props.label ?? "Copy"} title={props.label ?? "Copy"}>
      <Show when={copied()} fallback={<Copy size={16} />}>
        <Check size={16} class="copied" />
      </Show>
    </button>
  );
}

export function Selectable(props: { text: string; mono?: boolean; label?: string }) {
  return (
    <span class="copyable">
      <span class="selectable" classList={{ mono: props.mono }}>
        {props.text}
      </span>
      <CopyButton text={props.text} label={props.label} />
    </span>
  );
}

type Ask = {
  title: string;
  message?: string;
  input?: "password" | "text";
  placeholder?: string;
  confirm: string;
  icon?: (props: { size: number }) => JSX.Element;
  danger?: boolean;
  cancel?: boolean;
  resolve: (value: string | undefined) => void;
};

const [asking, setAsking] = createSignal<Ask>();

export const isAsking = () => asking() !== undefined;

export const ask = (options: Omit<Ask, "resolve">) =>
  new Promise<string | undefined>((resolve) => {
    asking()?.resolve(undefined);
    setAsking({ ...options, resolve });
  });

export const failed = (title: string) => (error: unknown) =>
  void ask({ title, message: errorText(error), confirm: "OK", cancel: false });

export const askPassword = (title: string, confirm = "Continue", icon: Ask["icon"] = ArrowRight) =>
  ask({ title, confirm, icon, input: "password", placeholder: "Password" });

function AskDialog(props: Ask) {
  let input: HTMLInputElement | undefined;
  let form!: HTMLFormElement;
  const finish = (value: string | undefined) => {
    setAsking(undefined);
    props.resolve(value);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    finish(undefined);
  };
  onMount(() => {
    (input ?? form.querySelector<HTMLButtonElement>("button[type=submit]"))?.focus();
    addEventListener("keydown", onKey, true);
  });
  onCleanup(() => removeEventListener("keydown", onKey, true));
  onCleanup(closeOnBack(() => finish(undefined)));
  return (
    <div class="ask-backdrop" onPointerDown={(event) => event.target === event.currentTarget && finish(undefined)}>
      <form
        ref={form}
        class="ask"
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        onSubmit={(event) => {
          event.preventDefault();
          if (props.input && !input?.value) return;
          finish(input?.value ?? "");
        }}
      >
        <h2>{props.title}</h2>
        <Show when={props.message}>
          <p>{props.message}</p>
        </Show>
        <Show when={props.input}>
          <input
            ref={input}
            class="ask-input"
            type={props.input}
            placeholder={props.placeholder}
            autocomplete={props.input === "password" ? "current-password" : "off"}
          />
        </Show>
        <div class="ask-actions">
          <Show when={props.cancel !== false}>
            <button type="button" class="button" onClick={() => finish(undefined)}>
              Cancel
            </button>
          </Show>
          <button type="submit" class="button" classList={{ primary: !props.danger, danger: props.danger }}>
            <Show when={props.icon}>{(Icon) => Icon()({ size: 16 })}</Show>
            {props.confirm}
          </button>
        </div>
      </form>
    </div>
  );
}

export function AskHost() {
  return (
    <Show when={asking()}>
      {(current) => (
        <Portal>
          <AskDialog {...current()} />
        </Portal>
      )}
    </Show>
  );
}

export function SkeletonRows(props: { count: number }) {
  return (
    <div class="skeleton-rows" aria-hidden="true">
      <For each={Array.from({ length: props.count })}>
        {(_, index) => (
          <div class="row">
            <span class="skeleton-line" style={{ width: `${30 + ((index() * 17) % 35)}%` }} />
          </div>
        )}
      </For>
    </div>
  );
}
