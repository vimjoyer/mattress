import {
  createEffect,
  createResource,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import {
  ArrowBigUp,
  ArrowLeft,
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
  Mail,
  MailCheck,
  Pencil,
  RotateCw,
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
  requestEmailToken,
  resolveServer,
  usernameAvailable,
  type Registration,
  type Server,
  type Session,
} from "./matrix/api";
import { clearCryptoStore } from "./matrix/cache";
import { finishOAuth, startOAuth, takeCallback } from "./matrix/oauth";
import {
  dummyStage,
  emailStage,
  fitsAny,
  nextStage,
  pickFlow,
  termsPolicies,
  termsStage,
  tokenStage,
  usableFlows,
  windowStages,
} from "./matrix/register";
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
    if (failure.errcode === "M_THREEPID_IN_USE") return "This email is already in use";
    if (failure.errcode === "M_THREEPID_DENIED") return "This server doesn't accept this email";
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

const nextPoll = (signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const listening = new AbortController();
    const settle = (done: () => void) => {
      clearTimeout(timer);
      listening.abort();
      done();
    };
    const timer = setTimeout(() => settle(resolve), 3000);
    addEventListener("focus", () => settle(resolve), { signal: listening.signal });
    signal.addEventListener("abort", () => settle(() => reject(signal.reason)), { signal: listening.signal });
  });

const offline = (failure: unknown) => {
  if (failure instanceof TypeError) return undefined;
  throw failure;
};

type Inbox = { address: string; resend: () => Promise<void>; back: () => void };

const Optional = () => <span class="optional-hint">Optional</span>;

const creates = (info: Server) => !!info.oauth?.prompt_values_supported?.includes("create");

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Login() {
  const [identityInput, setIdentityInput] = createSignal(expired()?.userId ?? "");
  const [chosenServer, setChosenServer] = createSignal("matrix.org");
  const [editingServer, setEditingServer] = createSignal(false);
  const [password, setPassword] = createSignal("");
  const [passwordVisible, setPasswordVisible] = createSignal(false);
  const [capsLock, setCapsLock] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [busy, setBusy] = createSignal<"form" | "oauth">();
  const [signingUp, setSigningUp] = createSignal(false);
  const [usernameInput, setUsernameInput] = createSignal("");
  const [confirm, setConfirm] = createSignal("");
  const [token, setToken] = createSignal("");
  const [email, setEmail] = createSignal("");
  const [inbox, setInbox] = createSignal<Inbox>();
  const [resent, setResent] = createSignal<"idle" | "sending" | "sent">("idle");
  let card!: HTMLFormElement;
  let canvas!: HTMLCanvasElement;
  let backdrop: ReturnType<typeof createFoam> | undefined;

  onMount(() => {
    backdrop = createFoam(canvas);
    onCleanup(() => backdrop?.dispose());
  });

  const restored = (event: PageTransitionEvent) => event.persisted && setBusy();
  addEventListener("pageshow", restored);
  onCleanup(() => removeEventListener("pageshow", restored));

  const identity = () => parseIdentity(identityInput());
  const resuming = () => {
    const previous = expired();
    return !signingUp() && previous && identityInput().trim() === previous.userId ? previous : undefined;
  };
  const server = () =>
    signingUp() ? chosenServer() : (resuming()?.homeserver ?? identity().server ?? chosenServer());
  const settledServer = debounced(server, 350);
  const [serverInfo] = createResource(settledServer, resolveServer);
  const ready = () => (serverInfo.state === "ready" && settledServer() === server() ? serverInfo() : undefined);
  const homeserver = () => {
    const info = ready();
    return info && (info.password || info.oauth) && info.slidingSync ? info.homeserver : undefined;
  };

  const [registration] = createResource(
    () => signingUp() && homeserver(),
    (base) => register(base, {}).then((step) => ("flows" in step ? step : undefined)),
  );
  const flows = () => (registration.state === "ready" ? usableFlows(registration()?.flows ?? []) : []);
  const viaOAuth = (info = ready()) =>
    !!info?.oauth &&
    (signingUp()
      ? creates(info) && !(registration.state === "ready" && flows().length)
      : !info.password || info.oauthPreferred);
  const alsoOAuth = () => {
    const info = ready();
    return !!info?.oauth && !viaOAuth() && (!signingUp() || creates(info));
  };
  const filled = () => ({ token: !!token().trim(), email: !!email().trim() });
  const flow = () => pickFlow(flows(), filled());
  const needs = (stage: string) => !!flow()?.stages.includes(stage);
  const offers = (stage: string) => flows().some((option) => option.stages.includes(stage));
  const eitherOr = () =>
    offers(tokenStage) &&
    offers(emailStage) &&
    !flows().some((option) => option.stages.includes(tokenStage) && option.stages.includes(emailStage));
  const tokenRequired = () => !fitsAny(flows(), { token: false, email: true });
  const emailRequired = () => !fitsAny(flows(), { ...filled(), email: false });
  const extraStages = () => {
    const chosen = flow();
    return chosen ? windowStages(chosen) : [];
  };
  const policies = () =>
    registration.state === "ready" ? termsPolicies(registration()?.params ?? {}, navigator.language) : [];

  const status = () => {
    if (server() !== settledServer() || serverInfo.loading) return "checking";
    if (serverInfo.state === "errored") return "unreachable";
    if (serverInfo.state === "ready" && !serverInfo().password && !serverInfo().oauth) return "unsupported";
    if (serverInfo.state === "ready" && !serverInfo().slidingSync) return "outdated";
    if (signingUp() && registration.loading) return "checking";
    if (viaOAuth()) return "ready";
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

  createEffect(on(chosenServer, () => setToken(""), { defer: true }));
  const settledToken = debounced(() => token().trim(), 400);
  const typedToken = () => (settledToken() === token().trim() ? settledToken() : "");
  const [tokenValidity] = createResource(withServer(typedToken), ([base, value]) =>
    registrationTokenValid(base, value).catch(() => undefined),
  );
  const tokenCheck = () => (typedToken() && tokenValidity.state === "ready" ? tokenValidity() : undefined);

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

  const attempt = async (kind: "form" | "oauth", action: () => Promise<void>) => {
    if (busy()) return;
    setBusy(kind);
    setError();
    try {
      await action();
    } catch (failure) {
      setBusy();
      if (failure instanceof DOMException && failure.name === "AbortError") return;
      fail(signingUp() ? describeSignupFailure(failure) : describeFailure(failure));
    }
  };

  const usable = async () => {
    const info = ready() ?? (await resolveServer(server()));
    if (!info.password && !info.oauth) throw new Error(`${server()} needs browser sign-in`);
    if (!info.slidingSync) throw new Error(`${server()} doesn't support Sliding Sync`);
    return info;
  };

  const redirect = (info: Server) =>
    startOAuth({
      server: server(),
      homeserver: info.homeserver,
      metadata: info.oauth!,
      create: signingUp() && creates(info),
      deviceId: resuming()?.deviceId,
    });

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    void attempt(viaOAuth() ? "oauth" : "form", async () => {
      const info = await usable();
      if (viaOAuth(info)) return redirect(info);
      saveSession(
        signingUp()
          ? await createAccount(info.homeserver)
          : await login(info.homeserver, identity().user, password(), resuming()?.deviceId),
      );
    });
  };

  const continueOAuth = () => attempt("oauth", async () => redirect(await usable()));

  onMount(() => {
    const returned = takeCallback();
    if (!returned) return;
    if (returned.pending) {
      setChosenServer(returned.pending.server);
      setSigningUp(returned.pending.create);
    }
    void attempt("oauth", () => finishOAuth(returned));
  });

  const stageAuth = async (base: string, stage: string, session: string) => {
    if (stage === tokenStage) return { type: stage, token: token().trim(), session };
    if (stage === termsStage || stage === dummyStage) return { type: stage, session };
    await completeInWindow(authFallback(base, stage, session));
    return { session };
  };

  const waitingForEmail = (step: Session | Registration) =>
    !("accessToken" in step) &&
    !step.completed.includes(emailStage) &&
    (!step.errcode || step.errcode === "M_UNAUTHORIZED");

  const confirmEmail = async (base: string, body: Record<string, unknown>, session: string) => {
    const address = email().trim();
    const clientSecret = crypto.randomUUID();
    let attempt = 1;
    let sid = await requestEmailToken(base, address, clientSecret, attempt);
    const leaving = new AbortController();
    setInbox({
      address,
      resend: async () => {
        sid = await requestEmailToken(base, address, clientSecret, ++attempt);
      },
      back: () => leaving.abort(),
    });
    try {
      for (;;) {
        await nextPoll(leaving.signal);
        const auth = { type: emailStage, threepid_creds: { sid, client_secret: clientSecret }, session };
        const step = await register(base, { ...body, auth }).catch(offline);
        leaving.signal.throwIfAborted();
        if (step && !waitingForEmail(step)) return step;
      }
    } finally {
      setInbox();
    }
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
      const chosen = pickFlow(step.flows, filled());
      const stage = chosen && nextStage(chosen, step.completed);
      if (!stage) throw new Error(closedText);
      if (step.errcode) {
        throw new Error(stage === tokenStage ? "This registration token isn't valid" : (step.error ?? "Sign-up failed"));
      }
      if (tried.has(stage)) throw new Error(`Finish the ${stageName(stage).toLowerCase()} to continue`);
      tried.add(stage);
      const session = step.session ?? "";
      step =
        stage === emailStage
          ? await confirmEmail(base, body, session)
          : await register(base, { ...body, auth: await stageAuth(base, stage, session) });
    }
    return step;
  };

  const resend = async () => {
    setResent("sending");
    setError();
    try {
      await inbox()?.resend();
      setResent("sent");
      setTimeout(() => setResent((state) => (state === "sent" ? "idle" : state)), 4000);
    } catch (failure) {
      setResent("idle");
      fail(describeSignupFailure(failure));
    }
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
    if (next && identity().server) setIdentityInput(identity().user);
    setEditingServer(false);
  };

  return (
    <main class="login">
      <canvas class="login-backdrop" ref={canvas} aria-hidden="true" />
      <form class="login-card" ref={card} onSubmit={submit}>
        <header class="login-header">
          <Show when={inbox()} fallback={<img class="login-mark" src="/logo.svg" alt="" />}>
            <span class="login-mark inbox-mark">
              <MailCheck size={28} />
            </span>
          </Show>
          <h1>
            {inbox()
              ? "Check your inbox"
              : signingUp()
                ? "Create an account"
                : resuming()
                  ? "Session expired"
                  : "Sign in to Mattress"}
          </h1>
        </header>

        <Show when={inbox()}>
          {(waiting) => (
            <p class="inbox-note">
              Open the link we sent to <strong>{waiting().address}</strong> to finish creating your account.
            </p>
          )}
        </Show>

        <Show when={!inbox()}>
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
            <Show when={(signingUp() || !identity().server || viaOAuth()) && !editingServer()}>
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

          <Show when={!viaOAuth()}>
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

              <Show when={offers(tokenStage)}>
                <label class="field">
                  <span class="login-label">
                    Registration token
                    <Show
                      when={tokenCheck() !== undefined}
                      fallback={
                        <Show when={!eitherOr() && !tokenRequired()}>
                          <Optional />
                        </Show>
                      }
                    >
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
                      required={tokenRequired()}
                    />
                  </div>
                </label>
              </Show>

              <Show when={eitherOr()}>
                <p class="signup-or">or</p>
              </Show>

              <Show when={offers(emailStage)}>
                <label class="field">
                  <span class="login-label">
                    Email
                    <Show when={!eitherOr() && !emailRequired()}>
                      <Optional />
                    </Show>
                  </span>
                  <div class="login-input">
                    <Mail size={18} class="input-icon" />
                    <input
                      type="email"
                      value={email()}
                      onInput={(event) => {
                        setEmail(event.currentTarget.value);
                        backdrop?.ping();
                      }}
                      placeholder="alice@example.org"
                      autocomplete="email"
                      autocapitalize="off"
                      spellcheck={false}
                      required={emailRequired()}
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
          </Show>
        </Show>

        <Show when={error()}>
          <p class="login-error" role="alert">
            <CircleAlert size={16} />
            {error()}
          </p>
        </Show>

        <Show when={inbox()}>
          {(waiting) => (
            <>
              <button class="button inbox-resend" type="button" disabled={resent() !== "idle"} onClick={resend}>
                <Switch fallback={<RotateCw size={18} />}>
                  <Match when={resent() === "sending"}>
                    <LoaderCircle size={18} class="spin" />
                  </Match>
                  <Match when={resent() === "sent"}>
                    <Check size={18} />
                  </Match>
                </Switch>
                {resent() === "sent" ? "Email sent" : "Resend email"}
              </button>
              <p class="login-switch">
                <button class="inbox-back" type="button" onClick={() => waiting().back()}>
                  <ArrowLeft size={16} />
                  Back
                </button>
              </p>
            </>
          )}
        </Show>

        <Show when={!inbox()}>
          <button
            class="button primary login-submit"
            type="submit"
            disabled={!!busy() || ["unreachable", "unsupported", "outdated", "closed"].includes(status())}
          >
            <Show
              when={busy() === (viaOAuth() ? "oauth" : "form")}
              fallback={signingUp() ? <UserPlus size={18} /> : viaOAuth() ? <Globe size={18} /> : <LogIn size={18} />}
            >
              <LoaderCircle size={18} class="spin" />
            </Show>
            {viaOAuth()
              ? `Continue ${signingUp() ? "to" : "with"} ${server()}`
              : signingUp()
                ? busy() === "form"
                  ? "Creating account"
                  : "Create account"
                : busy() === "form"
                  ? "Signing in"
                  : "Sign in"}
          </button>

          <Show when={alsoOAuth()}>
            <p class="signup-or">or</p>
            <button class="button login-submit" type="button" disabled={!!busy()} onClick={continueOAuth}>
              <Show when={busy() === "oauth"} fallback={<Globe size={18} />}>
                <LoaderCircle size={18} class="spin" />
              </Show>
              Continue {signingUp() ? "to" : "with"} {server()}
            </button>
          </Show>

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
        </Show>
      </form>
    </main>
  );
}
