import {
  createEffect,
  createResource,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import {
  ArrowBigUp,
  AtSign,
  Check,
  CircleAlert,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LoaderCircle,
  LogIn,
  Pencil,
  Ticket,
  UserPlus,
} from "lucide-solid";
import { createFoam } from "./foam";
import {
  authFallback,
  login,
  MatrixError,
  register,
  registrationTokenValid,
  resolveServer,
  usernameAvailable,
  type Session,
} from "./matrix/api";
import { clearCryptoStore } from "./matrix/cache";
import { dummyStage, nextStage, pickFlow, termsPolicies, termsStage, tokenStage, windowStages } from "./matrix/register";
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

const closedText = "Sign-up is closed on this server";

const describeSignupFailure = (failure: unknown) => {
  if (failure instanceof MatrixError) {
    if (failure.errcode === "M_FORBIDDEN" || failure.errcode === "M_UNRECOGNIZED") return closedText;
    if (failure.errcode === "M_USER_IN_USE") return "This username is taken";
    if (failure.errcode === "M_EXCLUSIVE") return "This username is reserved";
    if (failure.errcode === "M_INVALID_USERNAME") return "Usernames can only use a-z, 0-9 and . _ = - / +";
    if (failure.errcode === "M_WEAK_PASSWORD") return failure.message || "Choose a stronger password";
  }
  return describeFailure(failure);
};

type UsernameCheck = "available" | "taken" | "invalid";

const usernameHints: Record<UsernameCheck, string> = {
  available: "Available",
  taken: "Taken",
  invalid: "Invalid",
};

const checkUsername = (homeserver: string, username: string) =>
  usernameAvailable(homeserver, username).then(
    (available): UsernameCheck | undefined => (available ? "available" : "taken"),
    (failure): UsernameCheck | undefined => {
      if (!(failure instanceof MatrixError)) return undefined;
      if (failure.errcode === "M_INVALID_USERNAME") return "invalid";
      if (failure.errcode === "M_USER_IN_USE" || failure.errcode === "M_EXCLUSIVE") return "taken";
      return undefined;
    },
  );

const stageNames: Record<string, string> = {
  "m.login.recaptcha": "Captcha",
  "m.login.email.identity": "Email check",
  "m.login.msisdn": "Phone check",
};

const stageName = (stage: string) => stageNames[stage] ?? "Extra check";

const completeInWindow = (url: string) =>
  new Promise<void>((resolve, reject) => {
    const popup = window.open(url, "_blank", "popup,width=480,height=640");
    if (!popup) return reject(new Error("Allow pop-ups to finish sign-up"));
    const done = () => {
      clearInterval(timer);
      removeEventListener("message", onMessage);
      removeEventListener("focus", done);
      resolve();
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== popup || event.data !== "authDone") return;
      popup.close();
      done();
    };
    const timer = setInterval(() => popup.closed && done(), 500);
    addEventListener("message", onMessage);
    addEventListener("focus", done);
  });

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
  const [signingUp, setSigningUp] = createSignal(false);
  const [usernameInput, setUsernameInput] = createSignal("");
  const [confirm, setConfirm] = createSignal("");
  const [token, setToken] = createSignal("");
  let card!: HTMLFormElement;
  let canvas!: HTMLCanvasElement;
  let backdrop: ReturnType<typeof createFoam> | undefined;

  onMount(() => {
    backdrop = createFoam(canvas);
    onCleanup(() => backdrop?.dispose());
  });

  const identity = () => parseIdentity(identityInput());
  const resuming = () => {
    const previous = expired();
    return !signingUp() && previous && identityInput().trim() === previous.userId ? previous : undefined;
  };
  const server = () =>
    signingUp() ? chosenServer() : (resuming()?.homeserver ?? identity().server ?? chosenServer());
  const settledServer = debounced(server, 350);
  const [serverInfo] = createResource(settledServer, resolveServer);
  const homeserver = () => {
    const info = serverInfo.state === "ready" && settledServer() === server() ? serverInfo() : undefined;
    return info?.password && info.slidingSync ? info.homeserver : undefined;
  };

  const [registration] = createResource(
    () => signingUp() && homeserver(),
    (base) => register(base, {}).then((step) => ("flows" in step ? step : undefined)),
  );
  const flow = () => (registration.state === "ready" ? pickFlow(registration()?.flows ?? []) : undefined);
  const needs = (stage: string) => !!flow()?.stages.includes(stage);
  const extraStages = () => {
    const chosen = flow();
    return chosen ? windowStages(chosen) : [];
  };
  const policies = () =>
    registration.state === "ready" ? termsPolicies(registration()?.params ?? {}, navigator.language) : [];

  const status = () => {
    if (server() !== settledServer() || serverInfo.loading) return "checking";
    if (serverInfo.state === "errored") return "unreachable";
    if (serverInfo.state === "ready" && !serverInfo().password) return "unsupported";
    if (serverInfo.state === "ready" && !serverInfo().slidingSync) return "outdated";
    if (signingUp() && registration.loading) return "checking";
    if (signingUp() && !flow()) return "closed";
    return "ready";
  };

  const withServer = (value: () => string) => () => {
    const base = homeserver();
    const current = value();
    return signingUp() && base && current ? ([base, current] as const) : undefined;
  };

  const username = () => usernameInput().trim().replace(/^@/, "");
  const settledUsername = debounced(username, 400);
  const [availability] = createResource(withServer(settledUsername), ([base, name]) => checkUsername(base, name));
  const usernameCheck = () =>
    settledUsername() === username() && availability.state === "ready" ? availability() : undefined;

  const settledToken = debounced(() => token().trim(), 400);
  const [tokenValidity] = createResource(withServer(settledToken), ([base, value]) =>
    registrationTokenValid(base, value).catch(() => undefined),
  );
  const tokenCheck = () =>
    settledToken() === token().trim() && tokenValidity.state === "ready" ? tokenValidity() : undefined;

  const mismatch = () =>
    confirm().length > 0 && confirm().length >= password().length && confirm() !== password();

  const fail = (message: string) => {
    setError(message);
    backdrop?.burst(6);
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
      saveSession(
        signingUp()
          ? await createAccount(info.homeserver)
          : await login(info.homeserver, identity().user, password(), resuming()?.deviceId),
      );
    } catch (failure) {
      fail(signingUp() ? describeSignupFailure(failure) : describeFailure(failure));
    } finally {
      setBusy(false);
    }
  };

  const stageAuth = async (base: string, stage: string, session: string) => {
    if (stage === tokenStage) return { type: stage, token: token().trim(), session };
    if (stage === termsStage || stage === dummyStage) return { type: stage, session };
    await completeInWindow(authFallback(base, stage, session));
    return { session };
  };

  const createAccount = async (base: string): Promise<Session> => {
    if (password() !== confirm()) throw new Error("Passwords don't match");
    if (needs(tokenStage) && !(await registrationTokenValid(base, token().trim()).catch(() => true))) {
      throw new Error("This registration token isn't valid");
    }
    const body = {
      username: username(),
      password: password(),
      initial_device_display_name: "Mattress",
      refresh_token: true,
    };
    const tried = new Set<string>();
    let step = await register(base, body);
    while (!("accessToken" in step)) {
      const chosen = pickFlow(step.flows);
      const stage = chosen && nextStage(chosen, step.completed);
      if (!stage) throw new Error(closedText);
      if (step.errcode) {
        throw new Error(stage === tokenStage ? "This registration token isn't valid" : (step.error ?? "Sign-up failed"));
      }
      if (tried.has(stage)) throw new Error(`Finish the ${stageName(stage).toLowerCase()} to continue`);
      tried.add(stage);
      step = await register(base, { ...body, auth: await stageAuth(base, stage, step.session ?? "") });
    }
    return step;
  };

  const showSignUp = () => {
    const { user, server: typed } = resuming() ? { user: "", server: undefined } : identity();
    if (typed) setChosenServer(typed);
    setUsernameInput(user);
    setError();
    setSigningUp(true);
  };

  const showSignIn = () => {
    if (username()) setIdentityInput(username());
    setError();
    setSigningUp(false);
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
      <canvas class="login-backdrop" ref={canvas} aria-hidden="true" />
      <form class="login-card" ref={card} onSubmit={submit}>
        <header class="login-header">
          <img class="login-mark" src="/logo.svg" alt="" />
          <h1>{signingUp() ? "Create an account" : resuming() ? "Session expired" : "Sign in to Mattress"}</h1>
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
          <Show when={(signingUp() || !identity().server) && !editingServer()}>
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
          <Match when={status() === "closed"}>
            <p class="server-note">{closedText}</p>
          </Match>
        </Switch>

        <Show
          when={signingUp()}
          fallback={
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
          }
        >
          <label class="field">
            <span class="login-label">
              Username
              <Show when={usernameCheck()}>
                {(check) => (
                  <span class="check-hint" classList={{ good: check() === "available" }}>
                    <Show when={check() === "available"} fallback={<CircleAlert size={14} />}>
                      <Check size={14} />
                    </Show>
                    {usernameHints[check()]}
                  </span>
                )}
              </Show>
            </span>
            <div class="login-input">
              <AtSign size={18} class="input-icon" />
              <input
                value={usernameInput()}
                onInput={(event) => {
                  setUsernameInput(event.currentTarget.value);
                  backdrop?.ping();
                }}
                placeholder="alice"
                autocomplete="username"
                autocapitalize="off"
                spellcheck={false}
                ref={(input) => queueMicrotask(() => input.focus())}
                required
              />
            </div>
          </label>
        </Show>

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
              autocomplete={signingUp() ? "new-password" : "current-password"}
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

        <Show when={signingUp()}>
          <label class="field">
            <span class="login-label">
              Confirm password
              <Show when={mismatch()}>
                <span class="check-hint">
                  <CircleAlert size={14} />
                  Doesn't match
                </span>
              </Show>
            </span>
            <div class="login-input">
              <KeyRound size={18} class="input-icon" />
              <input
                type={passwordVisible() ? "text" : "password"}
                value={confirm()}
                onInput={(event) => {
                  setConfirm(event.currentTarget.value);
                  backdrop?.ping();
                }}
                autocomplete="new-password"
                required
              />
            </div>
          </label>

          <Show when={needs(tokenStage)}>
            <label class="field">
              <span class="login-label">
                Registration token
                <Show when={tokenCheck() !== undefined}>
                  <span class="check-hint" classList={{ good: tokenCheck() }}>
                    <Show when={tokenCheck()} fallback={<CircleAlert size={14} />}>
                      <Check size={14} />
                    </Show>
                    {tokenCheck() ? "Valid" : "Invalid"}
                  </span>
                </Show>
              </span>
              <div class="login-input">
                <Ticket size={18} class="input-icon" />
                <input
                  value={token()}
                  onInput={(event) => {
                    setToken(event.currentTarget.value);
                    backdrop?.ping();
                  }}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  required
                />
              </div>
            </label>
          </Show>

          <Show when={needs(termsStage)}>
            <label class="signup-terms">
              <input type="checkbox" required />
              <span>
                I accept the{" "}
                <For each={policies()} fallback="server's terms">
                  {(policy, index) => (
                    <>
                      {index() === 0 ? "" : index() === policies().length - 1 ? " and " : ", "}
                      <a href={policy.url} target="_blank" rel="noreferrer">
                        {policy.name}
                      </a>
                    </>
                  )}
                </For>
              </span>
            </label>
          </Show>

          <For each={extraStages()}>
            {(stage) => (
              <p class="signup-step">
                <ExternalLink size={16} />
                {stageName(stage)} opens in a new window
              </p>
            )}
          </For>
        </Show>

        <Show when={error()}>
          <p class="login-error" role="alert">
            <CircleAlert size={16} />
            {error()}
          </p>
        </Show>

        <button
          class="button primary login-submit"
          type="submit"
          disabled={busy() || ["unreachable", "unsupported", "outdated", "closed"].includes(status())}
        >
          <Show when={busy()} fallback={signingUp() ? <UserPlus size={18} /> : <LogIn size={18} />}>
            <LoaderCircle size={18} class="spin" />
          </Show>
          {signingUp() ? (busy() ? "Creating account" : "Create account") : busy() ? "Signing in" : "Sign in"}
        </button>

        <p class="login-switch">
          <Show
            when={signingUp()}
            fallback={
              <>
                No account yet?{" "}
                <button type="button" onClick={showSignUp}>
                  Create account
                </button>
              </>
            }
          >
            Have an account?{" "}
            <button type="button" onClick={showSignIn}>
              Sign in
            </button>
          </Show>
        </p>
      </form>
    </main>
  );
}
