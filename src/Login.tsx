import {
  createEffect,
  createResource,
  createSignal,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import {
  ArrowBigUp,
  AtSign,
  BedDouble,
  Check,
  CircleAlert,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LoaderCircle,
  LogIn,
  Pencil,
} from "lucide-solid";
import { createBackdrop } from "./backdrop";
import { login, MatrixError, resolveServer } from "./matrix/api";
import { clearCryptoStore } from "./matrix/cache";
import { expired, saveExpired, saveSession } from "./matrix/session";
import "./Login.css";

const parseIdentity = (identity: string) => {
  const trimmed = identity.trim();
  const match = /^@?([^:@\s]+):(\S+)$/.exec(trimmed);
  return match
    ? { user: match[1]!, server: match[2] }
    : { user: trimmed.replace(/^@/, ""), server: undefined };
};

const debounced = <T,>(source: () => T, delay: number) => {
  const [value, setValue] = createSignal(source());
  createEffect(() => {
    const next = source();
    const timer = setTimeout(() => setValue(() => next), delay);
    onCleanup(() => clearTimeout(timer));
  });
  return value;
};

const describeFailure = (failure: unknown) => {
  if (failure instanceof MatrixError) {
    if (failure.errcode === "M_FORBIDDEN") return "Wrong username or password";
    if (failure.errcode === "M_USER_DEACTIVATED") return "This account is deactivated";
    if (failure.errcode === "M_LIMIT_EXCEEDED") {
      const seconds = Math.ceil((failure.retryAfterMs ?? 1000) / 1000);
      return `Too many attempts. Try again in ${seconds} s`;
    }
    return failure.message;
  }
  if (failure instanceof TypeError) return "Can't reach the server";
  return failure instanceof Error ? failure.message : String(failure);
};

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Login() {
  const [identityInput, setIdentityInput] = createSignal(expired()?.userId ?? "");
  const [chosenServer, setChosenServer] = createSignal("matrix.org");
  const [editingServer, setEditingServer] = createSignal(false);
  const [password, setPassword] = createSignal("");
  const [passwordVisible, setPasswordVisible] = createSignal(false);
  const [capsLock, setCapsLock] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  let card!: HTMLFormElement;
  let canvas!: HTMLCanvasElement;
  let backdrop: ReturnType<typeof createBackdrop> | undefined;

  onMount(() => {
    backdrop = createBackdrop(canvas);
    onCleanup(() => backdrop?.dispose());
  });

  const identity = () => parseIdentity(identityInput());
  const resuming = () => {
    const previous = expired();
    return previous && identityInput().trim() === previous.userId ? previous : undefined;
  };
  const server = () => resuming()?.homeserver ?? identity().server ?? chosenServer();
  const settledServer = debounced(server, 350);
  const [serverInfo] = createResource(settledServer, resolveServer);

  const status = () => {
    if (server() !== settledServer() || serverInfo.loading) return "checking";
    if (serverInfo.state === "errored") return "unreachable";
    if (serverInfo.state === "ready" && !serverInfo().password) return "unsupported";
    if (serverInfo.state === "ready" && !serverInfo().slidingSync) return "outdated";
    return "ready";
  };

  const fail = (message: string) => {
    setError(message);
    backdrop?.burst("red", 6);
    if (reducedMotion()) return;
    card.animate(
      [
        { transform: "translateX(0)" },
        { transform: "translateX(-6px)" },
        { transform: "translateX(5px)" },
        { transform: "translateX(-3px)" },
        { transform: "translateX(0)" },
      ],
      { duration: 320, easing: "ease-out" },
    );
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy()) return;
    setBusy(true);
    setError();
    try {
      const info =
        serverInfo.state === "ready" && settledServer() === server()
          ? serverInfo()
          : await resolveServer(server());
      if (!info.password) throw new Error(`${server()} needs browser sign-in`);
      if (!info.slidingSync) throw new Error(`${server()} doesn't support Sliding Sync`);
      saveSession(await login(info.homeserver, identity().user, password(), resuming()?.deviceId));
    } catch (failure) {
      fail(describeFailure(failure));
    } finally {
      setBusy(false);
    }
  };

  const forgetExpired = () => {
    const previous = expired();
    if (previous) void clearCryptoStore({ ...previous, accessToken: "" });
    saveExpired(undefined);
    setIdentityInput("");
  };

  const commitServer = (value: string) => {
    const next = value.trim();
    if (next) setChosenServer(next);
    setEditingServer(false);
  };

  return (
    <main class="login">
      <div class="login-glow" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <canvas class="login-backdrop" ref={canvas} aria-hidden="true" />
      <form class="login-card" ref={card} onSubmit={submit}>
        <header class="login-header">
          <span class="login-mark">
            <BedDouble size={24} />
          </span>
          <h1>{resuming() ? "Session expired" : "Sign in to Mattress"}</h1>
        </header>

        <Show when={resuming()}>
          <p class="login-resume">
            Sign in again to keep this session and its encrypted messages.
            <button type="button" onClick={forgetExpired}>
              Use another account
            </button>
          </p>
        </Show>

        <div class="server" data-status={status()}>
          <span class="server-status" title={status()}>
            <Switch fallback={<Globe size={16} />}>
              <Match when={status() === "checking"}>
                <LoaderCircle size={16} class="spin" />
              </Match>
              <Match when={status() === "ready"}>
                <Check size={16} />
              </Match>
              <Match when={status() !== "ready"}>
                <CircleAlert size={16} />
              </Match>
            </Switch>
          </span>
          <Show
            when={editingServer()}
            fallback={<span class="server-name">{server()}</span>}
          >
            <input
              class="server-input"
              value={chosenServer()}
              aria-label="Server"
              spellcheck={false}
              autocapitalize="off"
              ref={(input) => queueMicrotask(() => input.select())}
              onBlur={(event) => commitServer(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitServer(event.currentTarget.value);
                }
                if (event.key === "Escape") setEditingServer(false);
              }}
            />
          </Show>
          <Show when={!identity().server && !editingServer()}>
            <button
              class="server-change"
              type="button"
              aria-label="Change server"
              onClick={() => setEditingServer(true)}
            >
              <Pencil size={14} />
            </button>
          </Show>
        </div>

        <Switch>
          <Match when={status() === "unreachable"}>
            <p class="server-note">Can't reach {server()}</p>
          </Match>
          <Match when={status() === "unsupported"}>
            <p class="server-note">{server()} needs browser sign-in</p>
          </Match>
          <Match when={status() === "outdated"}>
            <p class="server-note">{server()} doesn't support Sliding Sync</p>
          </Match>
        </Switch>

        <label class="field">
          <span class="login-label">Username</span>
          <div class="login-input">
            <AtSign size={18} class="input-icon" />
            <input
              value={identityInput()}
              onInput={(event) => {
                setIdentityInput(event.currentTarget.value);
                backdrop?.ping();
              }}
              placeholder="alice or @alice:example.org"
              autocomplete="username"
              autocapitalize="off"
              spellcheck={false}
              autofocus
              required
            />
          </div>
        </label>

        <label class="field">
          <span class="login-label">
            Password
            <Show when={capsLock()}>
              <span class="caps-hint">
                <ArrowBigUp size={14} />
                Caps Lock is on
              </span>
            </Show>
          </span>
          <div class="login-input">
            <KeyRound size={18} class="input-icon" />
            <input
              type={passwordVisible() ? "text" : "password"}
              value={password()}
              onInput={(event) => {
                setPassword(event.currentTarget.value);
                backdrop?.ping();
              }}
              onKeyDown={(event) => setCapsLock(event.getModifierState("CapsLock"))}
              onKeyUp={(event) => setCapsLock(event.getModifierState("CapsLock"))}
              onBlur={() => setCapsLock(false)}
              autocomplete="current-password"
              required
            />
            <button
              class="input-action"
              type="button"
              aria-label={passwordVisible() ? "Hide password" : "Show password"}
              aria-pressed={passwordVisible()}
              onClick={() => setPasswordVisible((visible) => !visible)}
            >
              <Show when={passwordVisible()} fallback={<Eye size={18} />}>
                <EyeOff size={18} />
              </Show>
            </button>
          </div>
        </label>

        <Show when={error()}>
          <p class="login-error" role="alert">
            <CircleAlert size={16} />
            {error()}
          </p>
        </Show>

        <button
          class="button primary login-submit"
          type="submit"
          disabled={busy() || ["unreachable", "unsupported", "outdated"].includes(status())}
        >
          <Show when={busy()} fallback={<LogIn size={18} />}>
            <LoaderCircle size={18} class="spin" />
          </Show>
          {busy() ? "Signing in" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
