import { createResource, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import {
  Check,
  ChevronLeft,
  CircleCheck,
  CircleX,
  KeyRound,
  LoaderCircle,
  MonitorSmartphone,
  ScanQrCode,
  ShieldAlert,
  ShieldCheck,
  Smile,
  X,
} from "lucide-solid";
import { Avatar } from "./Avatar";
import { BottomSheet } from "./BottomSheet";
import { failed } from "./controls";
import { call, knownMember, scanQr, state, verify } from "./matrix/client";
import type { Verification as Flow } from "./matrix/types";
import { closeOnBack } from "./nav";
import { phone } from "./panes";
import { askRecoveryKey } from "./sections/Encryption";
import { Emoji } from "./Twemoji";

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

function ended(flow: Flow, name: string): { title: string; text?: string } {
  const cancel = flow.cancel;
  switch (cancel?.code) {
    case "m.mismatched_sas":
      return { title: "Verification failed", text: "The emoji didn't match." };
    case "m.key_mismatch":
      return { title: "Verification failed", text: "The shield didn't match." };
    case "m.timeout":
      return { title: "Request timed out", text: "Start again when you are both ready." };
    case "m.accepted":
      return { title: "Answered on another session" };
    case "m.user":
      if (cancel.byUs) return { title: "Verification cancelled" };
      return { title: flow.self ? "Your other session cancelled" : `${name} cancelled` };
    case "unverified":
      return { title: "Verify this session first", text: "Then you can verify other people." };
    case "no_identity":
      return { title: `Can't verify ${name} yet`, text: "They need to set up encryption first." };
    case "failed":
      return { title: "Couldn't send the request", text: "Check your connection and try again." };
    default:
      return { title: "Verification stopped", text: cancel?.reason };
  }
}

function QrCode(props: { cells: number[] }) {
  const size = () => Math.round(Math.sqrt(props.cells.length));
  const path = () =>
    props.cells.flatMap((cell, index) => (cell ? [`M${(index % size()) + 4} ${Math.floor(index / size()) + 4}h1v1h-1z`] : [])).join("");
  return (
    <svg class="verify-qr" viewBox={`0 0 ${size() + 8} ${size() + 8}`} shape-rendering="crispEdges" role="img" aria-label="QR code">
      <rect width="100%" height="100%" fill="#fff" />
      <path d={path()} fill="#000" />
    </svg>
  );
}

function Scanner(props: { error?: boolean }) {
  let video!: HTMLVideoElement;
  let stream: MediaStream | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let last = "";
  const [blocked, setBlocked] = createSignal(false);

  onMount(async () => {
    try {
      const [{ default: decode }, camera] = await Promise.all([
        import("jsqr"),
        navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }),
      ]);
      stream = camera;
      if (stopped) return stream.getTracks().forEach((track) => track.stop());
      video.srcObject = stream;
      await video.play();
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      const tick = () => {
        if (stopped) return;
        if (video.videoWidth) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          context.drawImage(video, 0, 0);
          const frame = context.getImageData(0, 0, canvas.width, canvas.height);
          const code = decode(frame.data, frame.width, frame.height, { inversionAttempts: "dontInvert" });
          const key = code?.binaryData.join(",");
          if (code && key && key !== last) {
            last = key;
            scanQr(new Uint8Array(code.binaryData));
          }
        }
        timer = setTimeout(tick, 150);
      };
      tick();
    } catch {
      setBlocked(true);
    }
  });

  onCleanup(() => {
    stopped = true;
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
  });

  return (
    <>
      <div class="verify-camera">
        <video ref={video} muted playsinline />
        <Show when={blocked()}>
          <span class="verify-camera-note">Camera unavailable</span>
        </Show>
      </div>
      <Show when={props.error}>
        <p class="verify-error">That code isn't for this verification.</p>
      </Show>
    </>
  );
}

export function Verification() {
  const current = () => state.verification!;
  const [scanning, setScanning] = createSignal(false);
  const [camera] = createResource(() =>
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((devices) => devices.some((device) => device.kind === "videoinput"))
      .catch(() => false) ?? Promise.resolve(false),
  );
  const finished = () => current().phase === "done" || current().phase === "cancelled";
  const dismiss = () => verify(finished() ? "close" : "cancel");
  const member = () => knownMember(current().user);
  const name = () => member().name || localpart(current().user);
  const them = () => (current().self ? "your other session" : name());
  const label = () => (current().self ? "Verify session" : `Verify ${name()}`);
  const compared = () => (current().decimals ? "numbers" : "emoji");

  const useRecoveryKey = async () => {
    await verify("close");
    const secret = await askRecoveryKey();
    if (secret) await call("recover", secret).catch(failed("Couldn't restore your keys"));
  };

  onMount(() => {
    if (phone()) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      dismiss();
    };
    addEventListener("keydown", onKey, true);
    onCleanup(() => removeEventListener("keydown", onKey, true));
    onCleanup(closeOnBack(dismiss));
  });

  const waiting = (text: string) => (
    <p class="verify-wait">
      <LoaderCircle size={18} class="spin" />
      {text}
    </p>
  );

  const cancel = (text = "Cancel") => (
    <button class="button" onClick={() => verify("cancel")}>
      <X size={16} />
      {text}
    </button>
  );

  const header = () => (
    <Show
      when={!current().self}
      fallback={
        <span class="verify-icon">
          <MonitorSmartphone size={30} />
        </span>
      }
    >
      <Avatar id={current().user} name={name()} mxc={member().avatar} size={64} />
    </Show>
  );

  const shield = () => (
    <span class="verify-icon good large">
      <ShieldCheck size={44} />
    </span>
  );

  const content = () => (
    <Switch>
      <Match when={current().phase === "requested" && current().incoming}>
        {header()}
        <Show
          when={current().self}
          fallback={
            <>
              <h2>{name()} wants to verify you</h2>
              <p class="mono">{current().user}</p>
            </>
          }
        >
          <h2>Verify your other session?</h2>
          <p>
            Session <span class="mono">{current().device}</span> asks to verify with this one. Accept only if you
            started it.
          </p>
        </Show>
        <div class="ask-actions">
          {cancel("Decline")}
          <button class="button primary" onClick={() => verify("accept")}>
            <Check size={16} />
            Accept
          </button>
        </div>
      </Match>
      <Match when={current().phase === "requested"}>
        {header()}
        <Show
          when={current().self}
          fallback={
            <>
              <h2>Verify {name()}</h2>
              <p>They get the request in your chat with them.</p>
              {waiting(`Waiting for ${name()} to accept`)}
            </>
          }
        >
          <h2>Accept on your other session</h2>
          <Show
            when={current().device}
            fallback={<p>Open a session where you are already signed in and accept the request.</p>}
          >
            <p>
              Open session <span class="mono">{current().device}</span> and accept the request.
            </p>
          </Show>
          {waiting("Waiting for your other session")}
        </Show>
        <div class="ask-actions">
          <Show when={current().self && state.crypto.recovery}>
            <button class="button" onClick={useRecoveryKey}>
              <KeyRound size={16} />
              Use recovery key
            </button>
          </Show>
          {cancel()}
        </div>
      </Match>
      <Match when={current().phase === "ready" && scanning()}>
        <h2>Scan their code</h2>
        <p>Point your camera at the code on {current().self ? "your other session" : `${name()}'s screen`}.</p>
        <Scanner error={current().scanError} />
        <div class="ask-actions">
          <button class="button" onClick={() => setScanning(false)}>
            <ChevronLeft size={16} />
            Back
          </button>
          <button class="button" onClick={() => verify("emoji")}>
            <Smile size={16} />
            Compare emoji
          </button>
        </div>
      </Match>
      <Match when={current().phase === "ready"}>
        <h2>{label()}</h2>
        <Show when={current().qr} fallback={<p>Compare emoji with {them()} to finish.</p>}>
          {(cells) => (
            <>
              <QrCode cells={cells()} />
              <p>Scan this code with {current().self ? "your other session" : `${name()}'s device`}.</p>
            </>
          )}
        </Show>
        <div class="ask-actions">
          {cancel()}
          <Show when={current().scan && camera()}>
            <button class="button" onClick={() => setScanning(true)}>
              <ScanQrCode size={16} />
              Scan their code
            </button>
          </Show>
          <button class="button" classList={{ primary: !current().qr }} onClick={() => verify("emoji")}>
            <Smile size={16} />
            Compare emoji
          </button>
        </div>
      </Match>
      <Match when={current().phase === "starting"}>
        <h2>Compare emoji</h2>
        {waiting("Exchanging keys")}
        <div class="ask-actions">{cancel()}</div>
      </Match>
      <Match when={current().phase === "emoji"}>
        <h2>{current().decimals ? "Compare numbers" : "Compare emoji"}</h2>
        <p>
          {current().self
            ? `Check that your other session shows the same ${compared()} in the same order.`
            : `Check that ${name()} sees the same ${compared()} in the same order.`}
        </p>
        <Show
          when={current().decimals}
          fallback={
            <div class="sas-grid">
              <For each={current().emoji}>
                {(emoji) => (
                  <div class="sas-cell">
                    <span class="sas-symbol">
                      <Emoji emoji={emoji.symbol} />
                    </span>
                    <span class="sas-name">{emoji.description}</span>
                  </div>
                )}
              </For>
            </div>
          }
        >
          {(decimals) => (
            <div class="sas-grid">
              <For each={decimals()}>{(number) => <span class="sas-cell sas-number">{number}</span>}</For>
            </div>
          )}
        </Show>
        <div class="ask-actions">
          <button class="button danger" onClick={() => verify("mismatch")}>
            <X size={16} />
            They don't match
          </button>
          <button class="button primary" onClick={() => verify("confirm")}>
            <Check size={16} />
            They match
          </button>
        </div>
      </Match>
      <Match when={current().phase === "confirmed"}>
        {header()}
        <h2>{label()}</h2>
        {waiting(`Waiting for ${them()} to confirm`)}
        <div class="ask-actions">{cancel()}</div>
      </Match>
      <Match when={current().phase === "scanned"}>
        {shield()}
        <h2>{current().self ? "Does your other session show this shield?" : `Does ${name()} see this shield?`}</h2>
        <p>Your code was scanned. Confirm only if the other screen shows it too.</p>
        <div class="ask-actions">
          <button class="button danger" onClick={() => verify("mismatch")}>
            <X size={16} />
            No
          </button>
          <button class="button primary" onClick={() => verify("confirm")}>
            <Check size={16} />
            Yes, I see it
          </button>
        </div>
      </Match>
      <Match when={current().phase === "reciprocated"}>
        {shield()}
        <h2>Code scanned</h2>
        {waiting(`Waiting for ${them()} to confirm`)}
        <div class="ask-actions">{cancel()}</div>
      </Match>
      <Match when={current().phase === "done" && current().trust === "pending"}>
        {header()}
        <h2>{label()}</h2>
        {waiting("Saving the verification")}
      </Match>
      <Match when={current().phase === "done" && current().trust?.startsWith("unverified")}>
        <span class="verify-icon">
          <ShieldAlert size={34} />
        </span>
        <Show
          when={current().trust === "unverifiedHere"}
          fallback={
            <>
              <h2>{name()} needs to verify their session</h2>
              <p>That session isn't verified yet. Verify {name()} again once it is.</p>
            </>
          }
        >
          <h2>Verify this session first</h2>
          <p>This session can't vouch for {name()} yet. Verify it, then verify {name()} again.</p>
        </Show>
        <div class="ask-actions">
          <button class="button" onClick={() => verify("close")}>
            <X size={16} />
            Close
          </button>
        </div>
      </Match>
      <Match when={current().phase === "done"}>
        <span class="verify-icon good">
          <CircleCheck size={34} />
        </span>
        <Show
          when={current().self}
          fallback={<h2>{name()} is verified</h2>}
        >
          <h2>Session verified</h2>
          <p>Your sessions now trust each other and share message keys.</p>
        </Show>
        <div class="ask-actions">
          <button class="button primary" onClick={() => verify("close")}>
            <Check size={16} />
            Done
          </button>
        </div>
      </Match>
      <Match when={current().phase === "cancelled"}>
        <span class="verify-icon bad">
          <CircleX size={34} />
        </span>
        <h2>{ended(current(), name()).title}</h2>
        <Show when={ended(current(), name()).text}>
          <p>{ended(current(), name()).text}</p>
        </Show>
        <div class="ask-actions">
          <button class="button" onClick={() => verify("close")}>
            <X size={16} />
            Close
          </button>
        </div>
      </Match>
    </Switch>
  );

  return (
    <Show
      when={phone()}
      fallback={
        <Portal>
          <div class="ask-backdrop verify-backdrop">
            <div class="ask verify" role="dialog" aria-modal="true" aria-label={label()}>
              {content()}
            </div>
          </div>
        </Portal>
      }
    >
      <BottomSheet label={label()} class="verify-sheet" onClose={() => verify("close")}>
        <div class="verify">{content()}</div>
      </BottomSheet>
    </Show>
  );
}
