import { For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import { Check, CircleCheck, CircleX, LoaderCircle, MonitorSmartphone, X } from "lucide-solid";
import { state, verify } from "./matrix/client";
import { closeOnBack } from "./nav";
import { Emoji } from "./Twemoji";

export function Verification() {
  const current = () => state.verification!;
  const finished = () => current().phase === "done" || current().phase === "cancelled";
  const dismiss = () => verify(finished() ? "close" : "cancel");
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    dismiss();
  };
  onMount(() => addEventListener("keydown", onKey, true));
  onCleanup(() => removeEventListener("keydown", onKey, true));
  onCleanup(closeOnBack(dismiss));

  const waiting = (text: string) => (
    <p class="verify-wait">
      <LoaderCircle size={18} class="spin" />
      {text}
    </p>
  );

  return (
    <Portal>
      <div class="ask-backdrop verify-backdrop">
        <div class="ask verify" role="dialog" aria-modal="true" aria-label="Verify session">
          <Switch>
            <Match when={current().phase === "requested" && current().incoming}>
              <span class="verify-icon">
                <MonitorSmartphone size={30} />
              </span>
              <h2>Verify your other session?</h2>
              <p>
                Session <span class="mono">{current().device}</span> asks to verify with this one. Accept only if you
                started it.
              </p>
              <div class="ask-actions">
                <button class="button" onClick={() => verify("cancel")}>
                  <X size={16} />
                  Decline
                </button>
                <button class="button primary" onClick={() => verify("accept")}>
                  <Check size={16} />
                  Accept
                </button>
              </div>
            </Match>
            <Match when={current().phase === "requested"}>
              <span class="verify-icon">
                <MonitorSmartphone size={30} />
              </span>
              <h2>Accept on your other session</h2>
              <p>Open a session where you are already signed in and accept the request.</p>
              {waiting("Waiting for your other session")}
              <div class="ask-actions">
                <button class="button" onClick={() => verify("cancel")}>
                  Cancel
                </button>
              </div>
            </Match>
            <Match when={current().phase === "ready"}>
              <h2>Verify session</h2>
              {waiting("Exchanging keys")}
              <div class="ask-actions">
                <button class="button" onClick={() => verify("cancel")}>
                  Cancel
                </button>
              </div>
            </Match>
            <Match when={current().phase === "emoji" || current().phase === "confirmed"}>
              <h2>Compare emoji</h2>
              <p>Check that your other session shows the same emoji in the same order.</p>
              <div class="sas-grid" classList={{ dim: current().phase === "confirmed" }}>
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
              <Show
                when={current().phase === "emoji"}
                fallback={waiting("Waiting for your other session to confirm")}
              >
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
              </Show>
            </Match>
            <Match when={current().phase === "done"}>
              <span class="verify-icon good">
                <CircleCheck size={34} />
              </span>
              <h2>Session verified</h2>
              <p>Your sessions now trust each other and share message keys.</p>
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
              <h2>Verification stopped</h2>
              <Show when={current().reason}>
                <p>{current().reason}</p>
              </Show>
              <div class="ask-actions">
                <button class="button" onClick={() => verify("close")}>
                  Close
                </button>
              </div>
            </Match>
          </Switch>
        </div>
      </div>
    </Portal>
  );
}
