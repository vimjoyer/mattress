import { createMemo, createSignal, For, Show } from "solid-js";
import { ChartNoAxesColumn, Check } from "lucide-solid";
import { sendEvent } from "./matrix/client";
import type { Relations } from "./matrix/relations";
import { session } from "./matrix/session";
import type { TimelineEvent } from "./matrix/types";
import "./Poll.css";

type Content = Record<string, any>;

export const pollOf = (content: Content): Content | undefined =>
  content["m.poll"] ?? content["org.matrix.msc3381.poll.start"];

export const pollText = (value: any): string =>
  value?.["m.text"]?.[0]?.body ?? value?.["org.matrix.msc1767.text"] ?? value?.body ?? "";

const percentFormat = new Intl.NumberFormat(undefined, { style: "percent" });

export function Poll(props: { roomId: string; event: TimelineEvent; content: Content; related: Relations }) {
  const me = session()?.userId ?? "";
  const stable = () => props.event.type === "m.poll.start";
  const poll = () => pollOf(props.content) ?? {};
  const answers = createMemo(() =>
    ((poll().answers ?? []) as Content[])
      .map((answer) => ({ id: answer["m.id"] ?? answer.id, text: pollText(answer) }))
      .filter((answer): answer is { id: string; text: string } => typeof answer.id === "string")
      .slice(0, 20),
  );
  const limit = () => Math.max(1, Number(poll().max_selections) || 1);
  const disclosed = () => !String(poll().kind ?? "").endsWith("undisclosed");
  const state = () => props.related.polls[props.event.id];
  const ended = () => state()?.ended !== undefined;
  const valid = (selection: string[] = []) => {
    const ids = new Set(answers().map((answer) => answer.id));
    return [...new Set(selection)].filter((id) => ids.has(id)).slice(0, limit());
  };
  const mine = () => valid(state()?.votes[me]);
  const tally = createMemo(() => {
    const counts: Record<string, number> = {};
    let voters = 0;
    for (const selection of Object.values(state()?.votes ?? {})) {
      const chosen = valid(selection);
      if (!chosen.length) continue;
      voters++;
      for (const id of chosen) counts[id] = (counts[id] ?? 0) + 1;
    }
    return { counts, voters, top: Math.max(0, ...Object.values(counts)) };
  });
  const results = () => ended() || (disclosed() && mine().length > 0);
  const share = (id: string) => (tally().voters ? (tally().counts[id] ?? 0) / tally().voters : 0);
  const [confirming, setConfirming] = createSignal(false);
  const reference = () => ({ rel_type: "m.reference", event_id: props.event.id });

  const vote = (id: string) => {
    if (ended()) return;
    const current = mine();
    const next =
      limit() === 1
        ? [id]
        : current.includes(id)
          ? current.filter((chosen) => chosen !== id)
          : [...current, id].slice(-limit());
    if (next.length === current.length && next.every((chosen, index) => chosen === current[index])) return;
    if (stable())
      sendEvent(props.roomId, "m.poll.response", { "m.relates_to": reference(), "m.selections": next });
    else
      sendEvent(props.roomId, "org.matrix.msc3381.poll.response", {
        "m.relates_to": reference(),
        "org.matrix.msc3381.poll.response": { answers: next },
      });
  };

  const end = () => {
    if (!confirming()) {
      setConfirming(true);
      setTimeout(() => setConfirming(false), 3000);
      return;
    }
    setConfirming(false);
    if (stable())
      sendEvent(props.roomId, "m.poll.end", {
        "m.relates_to": reference(),
        "m.text": [{ body: "Ended poll" }],
      });
    else
      sendEvent(props.roomId, "org.matrix.msc3381.poll.end", {
        "m.relates_to": reference(),
        "org.matrix.msc3381.poll.end": {},
        "org.matrix.msc1767.text": "Ended poll",
      });
  };

  const summary = () => {
    const votes = tally().voters === 1 ? "1 vote" : `${tally().voters} votes`;
    if (ended()) return `Final results · ${votes}`;
    if (!disclosed()) return "Results appear when the poll ends";
    return results() ? votes : `${votes} · Vote to see results`;
  };

  return (
    <div class="poll" classList={{ ended: ended() }} role="group" aria-label={pollText(poll().question)}>
      <div class="poll-question">
        <ChartNoAxesColumn size={18} />
        <span>{pollText(poll().question)}</span>
      </div>
      <span class="poll-hint">{limit() > 1 ? `Choose up to ${limit()}` : "Choose one"}</span>
      <div class="poll-answers">
        <For each={answers()}>
          {(answer) => (
            <button
              class="poll-answer"
              classList={{
                chosen: mine().includes(answer.id),
                winner: ended() && tally().top > 0 && tally().counts[answer.id] === tally().top,
              }}
              type="button"
              role={limit() > 1 ? "checkbox" : "radio"}
              aria-checked={mine().includes(answer.id)}
              disabled={ended()}
              onClick={() => vote(answer.id)}
            >
              <Show when={results()}>
                <span class="poll-bar" style={{ "--share": share(answer.id) }} />
              </Show>
              <span class="poll-check" classList={{ round: limit() === 1 }}>
                <Check size={12} strokeWidth={3} />
              </span>
              <span class="poll-text">{answer.text}</span>
              <Show when={results()}>
                <span class="poll-share">{percentFormat.format(share(answer.id))}</span>
              </Show>
            </button>
          )}
        </For>
      </div>
      <footer>
        <span>{summary()}</span>
        <Show when={props.event.sender === me && !ended() && props.event.id.startsWith("$")}>
          <button class="poll-end" classList={{ confirming: confirming() }} type="button" onClick={end}>
            {confirming() ? "Click again to end" : "End poll"}
          </button>
        </Show>
      </footer>
    </div>
  );
}
