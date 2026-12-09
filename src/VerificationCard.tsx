import { Show, type JSX } from "solid-js";
import { Check, CircleCheck, CircleX, Clock, LoaderCircle, ShieldCheck, X, type LucideProps } from "lucide-solid";
import { answerVerification, memberOf, state } from "./matrix/client";
import type { VerificationProgress } from "./matrix/relations";
import { session } from "./matrix/session";
import type { TimelineEvent } from "./matrix/types";
import "./VerificationCard.css";

type Status = {
  icon: (props: LucideProps) => JSX.Element;
  text: string;
  tone?: "good" | "bad";
  busy?: boolean;
  pending?: boolean;
};

const lifetime = 600_000;

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

export function VerificationCard(props: { roomId: string; event: TimelineEvent; progress?: VerificationProgress }) {
  const me = () => session()?.userId;
  const mine = () => props.event.sender === me();
  const other = () => (mine() ? String(props.event.content.to ?? "") : props.event.sender);
  const name = () => memberOf(props.roomId, other()).name || localpart(other());
  const live = () => (state.verification?.flowId === props.event.id ? state.verification : undefined);
  const verified = () =>
    [props.event.sender, String(props.event.content.to ?? "")].every((user) => props.progress?.done?.includes(user));

  const cancelled = (cancel: NonNullable<VerificationProgress["cancel"]>): Status => {
    const text =
      cancel.code === "m.timeout"
        ? "Timed out"
        : cancel.code === "m.mismatched_sas" || cancel.code === "m.key_mismatch"
          ? "Didn't match"
          : cancel.sender === me()
            ? "You cancelled"
            : `${name()} cancelled`;
    return { icon: CircleX, text, tone: "bad" };
  };

  const status = (): Status => {
    const progress = props.progress;
    const flow = live();
    if (verified() || flow?.phase === "done") return { icon: CircleCheck, text: "Verified", tone: "good" };
    if (progress?.cancel) return cancelled(progress.cancel);
    if (flow?.phase === "cancelled") return { icon: CircleX, text: "Cancelled", tone: "bad" };
    if (flow && flow.phase !== "requested") return { icon: LoaderCircle, text: "In progress", busy: true };
    if (Date.now() - props.event.ts > lifetime) return { icon: Clock, text: "Expired" };
    if (progress?.ready) return { icon: LoaderCircle, text: "In progress", busy: true };
    return mine() ? { icon: Clock, text: `Waiting for ${name()}` } : { icon: Clock, text: "Waiting for you", pending: true };
  };

  return (
    <div class="verify-card">
      <span class="verify-card-icon">
        <ShieldCheck size={20} />
      </span>
      <div class="verify-card-text">
        <strong>
          <Show when={mine()} fallback={`${name()} wants to verify you`}>
            You asked {name()} to verify
          </Show>
        </strong>
        <span class={`verify-card-status ${status().tone ?? ""}`}>
          {status().icon({ size: 14, class: status().busy ? "spin" : undefined })}
          {status().text}
        </span>
      </div>
      <Show when={status().pending}>
        <div class="verify-card-actions">
          <button class="button" onClick={() => answerVerification(props.event.sender, props.event.id, false)}>
            <X size={16} />
            Decline
          </button>
          <button class="button primary" onClick={() => answerVerification(props.event.sender, props.event.id, true)}>
            <Check size={16} />
            Accept
          </button>
        </div>
      </Show>
    </div>
  );
}
