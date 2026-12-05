import { createMemo, createResource, createSignal, For, Match, onCleanup, Show, Switch, type JSX } from "solid-js";
import { ArrowLeft, Bookmark, Check, Copy, Layers, MessagesSquare, Pencil, Save, Search, Send, SmilePlus, UserCog } from "lucide-solid";
import { authed, type Session } from "./matrix/api";
import { fetchAccountData, memberOf, state } from "./matrix/client";
import { session } from "./matrix/session";
import type { TimelineEvent } from "./matrix/types";
import { Modal } from "./Modal";
import "./Devtools.css";

type RawEvent = {
  event_id?: string;
  type: string;
  sender?: string;
  origin_server_ts?: number;
  state_key?: string;
  content: Record<string, unknown>;
  unsigned?: Record<string, unknown>;
};

type Kind = "event" | "state" | "account" | "room-account";

type Draft = { kind: Kind; type: string; stateKey: string; content: string };

type Entry = { id: string; title: string; detail?: string; value: unknown; draft: Draft };

type View = { kind: "source"; roomId: string; eventId: string } | { kind: "room"; roomId: string };

type Tab = "state" | "room-account" | "account" | "send";

const [views, setViews] = createSignal<View[]>([]);

const focusModal = () => document.querySelector<HTMLElement>(".modal")?.focus({ preventScroll: true });

const push = (view: View) => {
  setViews((list) => [...list, view]);
  focusModal();
};

export const openSource = (roomId: string, eventId: string) => push({ kind: "source", roomId, eventId });

export const openDevtools = (roomId: string) => push({ kind: "room", roomId });

const encode = encodeURIComponent;
const api = () => authed(session() as Session);
const roomPath = (roomId: string) => `/_matrix/client/v3/rooms/${encode(roomId)}`;
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const blankDraft: Draft = { kind: "event", type: "", stateKey: "", content: "{\n  \n}" };

const keyOrder = ["event_id", "type", "sender", "origin_server_ts", "state_key", "room_id", "content", "unsigned"];

const ordered = (event: RawEvent) =>
  Object.fromEntries(
    Object.entries(event).sort(([a], [b]) => {
      const rank = (key: string) => (keyOrder.includes(key) ? keyOrder.indexOf(key) : keyOrder.length);
      return rank(a) - rank(b);
    }),
  );

const fromLocal = (event: TimelineEvent): RawEvent => ({
  event_id: event.id,
  type: event.type,
  sender: event.sender,
  origin_server_ts: event.ts,
  ...(event.stateKey !== undefined && { state_key: event.stateKey }),
  content: event.content,
  ...(event.prev && { unsigned: { prev_content: event.prev } }),
});

const formatTime = (ts: number) =>
  new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function CopyButton(props: { value: string; label: string }) {
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));

  return (
    <button
      type="button"
      class="icon-button copy-button"
      classList={{ copied: copied() }}
      aria-label={props.label}
      title={props.label}
      onClick={() => {
        void navigator.clipboard.writeText(props.value);
        setCopied(true);
        clearTimeout(timer);
        timer = setTimeout(() => setCopied(false), 1200);
      }}
    >
      <Show when={copied()} fallback={<Copy size={16} />}>
        <Check size={16} />
      </Show>
    </button>
  );
}

const tokenPattern = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

type Token = { text: string; kind?: "key" | "string" | "literal" | "number" | "event" };

function tokenize(json: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const match of json.matchAll(tokenPattern)) {
    if (match.index > last) tokens.push({ text: json.slice(last, match.index) });
    const [whole, string, colon, literal] = match;
    if (string && colon) tokens.push({ text: string, kind: "key" }, { text: colon });
    else if (string) tokens.push({ text: string, kind: /^"\$[^"\s]+"$/.test(string) ? "event" : "string" });
    else tokens.push({ text: whole, kind: literal ? "literal" : "number" });
    last = match.index + whole.length;
  }
  if (last < json.length) tokens.push({ text: json.slice(last) });
  return tokens;
}

function JsonView(props: { value: unknown; roomId: string }) {
  const json = createMemo(() => pretty(props.value));
  return (
    <div class="json-panel">
      <pre class="json selectable">
        <code>
          <For each={tokenize(json())}>
            {(token) =>
              token.kind === "event" ? (
                <span
                  class="json-event"
                  role="link"
                  tabIndex={0}
                  title="View source"
                  onClick={() => openSource(props.roomId, token.text.slice(1, -1))}
                  onKeyDown={(event) => event.key === "Enter" && openSource(props.roomId, token.text.slice(1, -1))}
                >
                  {token.text}
                </span>
              ) : token.kind ? (
                <span class={`json-${token.kind}`}>{token.text}</span>
              ) : (
                token.text
              )
            }
          </For>
        </code>
      </pre>
      <CopyButton value={json()} label="Copy JSON" />
    </div>
  );
}

function Tabs<T extends string>(props: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: JSX.Element }[];
}) {
  return (
    <div class="devtools-tabs" role="tablist">
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            role="tab"
            aria-selected={props.value === option.value}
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

const relationLabel = (event: RawEvent) => {
  const relation = event.content["m.relates_to"] as { rel_type?: string; key?: string } | undefined;
  if (relation?.rel_type === "m.annotation") return { icon: SmilePlus, text: relation.key ?? "Reaction" };
  if (relation?.rel_type === "m.replace") return { icon: Pencil, text: "Edit" };
  if (relation?.rel_type === "m.thread") return { icon: MessagesSquare, text: "Thread reply" };
  return { icon: Layers, text: relation?.rel_type ?? event.type };
};

function Source(props: { roomId: string; eventId: string }) {
  const [tab, setTab] = createSignal<"event" | "encrypted" | "relations">("event");
  const remoteId = () => (props.eventId.startsWith("$") ? props.eventId : false);
  const local = createMemo(() =>
    state.timelines[props.roomId]?.events.find(
      (event) => event.id === props.eventId || event.txnId === props.eventId,
    ),
  );
  const [remote] = createResource(remoteId, (id) => api()<RawEvent>(`${roomPath(props.roomId)}/event/${encode(id)}`));
  const [relations] = createResource(remoteId, (id) =>
    api()<{ chunk: RawEvent[] }>(
      `/_matrix/client/v1/rooms/${encode(props.roomId)}/relations/${encode(id)}?limit=100`,
    ).then((result) => result.chunk),
  );

  const encrypted = () => {
    const server = remote.latest;
    const decrypted = local();
    return server?.type === "m.room.encrypted" && decrypted && decrypted.type !== server.type ? server : undefined;
  };

  const event = createMemo<RawEvent | undefined>(() => {
    const server = encrypted();
    const decrypted = local();
    if (server && decrypted) return { ...server, type: decrypted.type, content: decrypted.content };
    return remote.latest ?? (decrypted && fromLocal(decrypted));
  });

  const sender = () => event()?.sender;

  return (
    <div class="source">
      <Show
        when={event()}
        fallback={
          <Show when={remote.error} fallback={<div class="source-loading skeleton-line" />}>
            <p class="devtools-error">{errorText(remote.error)}</p>
          </Show>
        }
      >
        {(current) => (
          <>
            <dl class="source-meta">
              <dt>Event ID</dt>
              <dd class="selectable">{current().event_id ?? props.eventId}</dd>
              <CopyButton value={current().event_id ?? props.eventId} label="Copy event ID" />
              <dt>Sender</dt>
              <dd class="selectable">
                <Show when={memberOf(props.roomId, sender() ?? "").name}>
                  {(name) => <strong>{name()}</strong>}
                </Show>
                {sender()}
              </dd>
              <CopyButton value={sender() ?? ""} label="Copy user ID" />
              <dt>Sent</dt>
              <dd>{current().origin_server_ts ? formatTime(current().origin_server_ts!) : ""}</dd>
              <span />
            </dl>
            <Tabs
              value={tab()}
              onChange={setTab}
              options={[
                { value: "event", label: encrypted() ? "Decrypted" : "Event" },
                ...(encrypted() ? [{ value: "encrypted" as const, label: "Encrypted" }] : []),
                {
                  value: "relations",
                  label: (
                    <>
                      Relations
                      <span class="tab-count">{relations.latest?.length ?? ""}</span>
                    </>
                  ),
                },
              ]}
            />
            <Switch>
              <Match when={tab() === "event"}>
                <JsonView value={ordered(current())} roomId={props.roomId} />
              </Match>
              <Match when={tab() === "encrypted" && encrypted()}>
                {(server) => <JsonView value={ordered(server())} roomId={props.roomId} />}
              </Match>
              <Match when={tab() === "relations"}>
                <div class="relations">
                  <For
                    each={relations.latest}
                    fallback={<p class="devtools-empty">{relations.loading ? "" : "No relations"}</p>}
                  >
                    {(relation) => {
                      const label = relationLabel(relation);
                      return (
                        <button
                          type="button"
                          class="relation"
                          onClick={() => relation.event_id && openSource(props.roomId, relation.event_id)}
                        >
                          <label.icon size={16} />
                          <span class="relation-label">{label.text}</span>
                          <span class="relation-sender">
                            {memberOf(props.roomId, relation.sender ?? "").name ?? relation.sender}
                          </span>
                          <time>{relation.origin_server_ts ? formatTime(relation.origin_server_ts) : ""}</time>
                        </button>
                      );
                    }}
                  </For>
                </div>
              </Match>
            </Switch>
          </>
        )}
      </Show>
    </div>
  );
}

function Explorer(props: { entries: Entry[] | undefined; roomId: string; onEdit: (draft: Draft) => void }) {
  const [filter, setFilter] = createSignal("");
  const [selected, setSelected] = createSignal<string>();
  const [detail, setDetail] = createSignal(false);
  let list!: HTMLDivElement;

  const shown = createMemo(() => {
    const query = filter().trim().toLowerCase();
    return (props.entries ?? []).filter(
      (entry) =>
        !query || entry.title.toLowerCase().includes(query) || entry.detail?.toLowerCase().includes(query),
    );
  });

  const current = () => shown().find((entry) => entry.id === selected()) ?? shown()[0];

  const select = (entry: Entry | undefined) => {
    if (!entry) return;
    setSelected(entry.id);
    list.querySelector(`[data-index="${shown().indexOf(entry)}"]`)?.scrollIntoView({ block: "nearest" });
  };

  const step = (delta: number) => {
    const entries = shown();
    const index = current() ? entries.indexOf(current()!) : -1;
    select(entries[Math.min(entries.length - 1, Math.max(0, index + delta))]);
  };

  return (
    <div class="explorer" classList={{ "show-detail": detail() }}>
      <div class="explorer-list">
        <label class="explorer-filter">
          <Search size={16} />
          <input
            value={filter()}
            placeholder="Filter"
            aria-label="Filter"
            onInput={(event) => setFilter(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") step(1);
              else if (event.key === "ArrowUp") step(-1);
              else return;
              event.preventDefault();
            }}
          />
        </label>
        <div class="explorer-entries" ref={list} role="listbox">
          <Show when={props.entries} fallback={<For each={[0, 1, 2, 3, 4, 5]}>{() => <div class="explorer-skeleton skeleton-line" />}</For>}>
            <For each={shown()} fallback={<p class="devtools-empty">Nothing here</p>}>
              {(entry, index) => (
                <button
                  type="button"
                  role="option"
                  data-index={index()}
                  aria-selected={entry === current()}
                  classList={{ active: entry === current() }}
                  title={entry.detail ? `${entry.title} ${entry.detail}` : entry.title}
                  onClick={() => {
                    setSelected(entry.id);
                    setDetail(true);
                  }}
                >
                  <span class="entry-title">{entry.title}</span>
                  <Show when={entry.detail}>
                    <span class="entry-detail">{entry.detail}</span>
                  </Show>
                </button>
              )}
            </For>
          </Show>
        </div>
      </div>
      <div class="explorer-detail">
        <Show when={current()}>
          {(entry) => (
            <>
              <div class="explorer-toolbar">
                <button type="button" class="icon-button explorer-back" onClick={() => setDetail(false)} aria-label="Back">
                  <ArrowLeft size={18} />
                </button>
                <span class="entry-title">{entry().title}</span>
                <Show when={entry().detail}>
                  <span class="entry-detail">{entry().detail}</span>
                </Show>
                <button type="button" class="button" onClick={() => props.onEdit(entry().draft)}>
                  <Pencil size={16} />
                  Edit
                </button>
              </div>
              <JsonView value={entry().value} roomId={props.roomId} />
            </>
          )}
        </Show>
      </div>
    </div>
  );
}

const kinds: { value: Kind; label: string }[] = [
  { value: "event", label: "Timeline" },
  { value: "state", label: "State" },
  { value: "room-account", label: "Room data" },
  { value: "account", label: "Account data" },
];

const typeHints: Record<Kind, string> = {
  event: "m.room.message",
  state: "m.room.topic",
  "room-account": "m.tag",
  account: "m.direct",
};

function SendForm(props: { roomId: string; draft: Draft; onChange: (draft: Draft) => void }) {
  const [status, setStatus] = createSignal<{ busy?: boolean; eventId?: string; saved?: boolean; error?: string }>({});
  const update = (patch: Partial<Draft>) => {
    setStatus({});
    props.onChange({ ...props.draft, ...patch });
  };

  const parsed = createMemo(() => {
    try {
      const value: unknown = JSON.parse(props.draft.content);
      return value && typeof value === "object" && !Array.isArray(value)
        ? { value }
        : { error: "Content must be a JSON object" };
    } catch (error) {
      return { error: errorText(error) };
    }
  });

  const path = () => {
    const { kind, type, stateKey } = props.draft;
    const user = `/_matrix/client/v3/user/${encode(session()!.userId)}`;
    if (kind === "event") return `${roomPath(props.roomId)}/send/${encode(type)}/d${Date.now()}`;
    if (kind === "state") return `${roomPath(props.roomId)}/state/${encode(type)}/${encode(stateKey)}`;
    if (kind === "room-account") return `${user}/rooms/${encode(props.roomId)}/account_data/${encode(type)}`;
    return `${user}/account_data/${encode(type)}`;
  };

  const ready = () => !!props.draft.type.trim() && !parsed().error && !status().busy;

  const submit = async () => {
    if (!ready()) return;
    setStatus({ busy: true });
    try {
      const result = await api()<{ event_id?: string }>(path(), {
        method: "PUT",
        body: JSON.stringify(parsed().value),
      });
      setStatus(result.event_id ? { eventId: result.event_id } : { saved: true });
    } catch (error) {
      setStatus({ error: errorText(error) });
    }
  };

  return (
    <form
      class="send-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Tabs value={props.draft.kind} onChange={(kind) => update({ kind })} options={kinds} />
      <div class="send-fields" classList={{ "with-key": props.draft.kind === "state" }}>
        <label class="field">
          Type
          <input
            value={props.draft.type}
            placeholder={typeHints[props.draft.kind]}
            spellcheck={false}
            onInput={(event) => update({ type: event.currentTarget.value })}
          />
        </label>
        <Show when={props.draft.kind === "state"}>
          <label class="field">
            State key
            <input
              value={props.draft.stateKey}
              spellcheck={false}
              onInput={(event) => update({ stateKey: event.currentTarget.value })}
            />
          </label>
        </Show>
      </div>
      <label class="field send-content">
        Content
        <textarea
          value={props.draft.content}
          spellcheck={false}
          classList={{ invalid: !!parsed().error }}
          onInput={(event) => update({ content: event.currentTarget.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void submit();
            } else if (event.key === "Tab" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.setRangeText("  ", event.currentTarget.selectionStart, event.currentTarget.selectionEnd, "end");
              update({ content: event.currentTarget.value });
            }
          }}
        />
      </label>
      <footer class="send-footer">
        <span class="send-status" classList={{ error: !!(status().error || parsed().error) }}>
          <Switch>
            <Match when={status().error}>{(error) => error()}</Match>
            <Match when={parsed().error}>{(error) => error()}</Match>
            <Match when={status().eventId}>
              {(eventId) => (
                <button type="button" class="send-result" onClick={() => openSource(props.roomId, eventId())}>
                  <Check size={16} />
                  {eventId()}
                </button>
              )}
            </Match>
            <Match when={status().saved}>
              <Check size={16} />
              Saved
            </Match>
          </Switch>
        </span>
        <button class="button primary" disabled={!ready()}>
          <Show when={props.draft.kind === "event" || props.draft.kind === "state"} fallback={<Save size={16} />}>
            <Send size={16} />
          </Show>
          {props.draft.kind === "event" || props.draft.kind === "state" ? "Send" : "Save"}
        </button>
      </footer>
    </form>
  );
}

const navItems: { value: Tab; label: string; icon: typeof Layers }[] = [
  { value: "state", label: "Room state", icon: Layers },
  { value: "room-account", label: "Room account data", icon: Bookmark },
  { value: "account", label: "Account data", icon: UserCog },
  { value: "send", label: "Send event", icon: Send },
];

const dataEntries = (kind: Kind, data: Record<string, Record<string, unknown>>): Entry[] =>
  Object.entries(data)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([type, content]) => ({
      id: type,
      title: type,
      value: content,
      draft: { kind, type, stateKey: "", content: pretty(content) },
    }));

function RoomDevtools(props: { roomId: string }) {
  const [tab, setTab] = createSignal<Tab>("state");
  const [draft, setDraft] = createSignal<Draft>(blankDraft);
  const room = () => state.rooms[props.roomId];

  const [roomState] = createResource(
    () => tab() === "state" && props.roomId,
    (roomId) => api()<RawEvent[]>(`${roomPath(roomId)}/state`),
  );
  const [roomData] = createResource(() => tab() === "room-account" && props.roomId, fetchAccountData);
  const [accountData] = createResource(() => tab() === "account", () => fetchAccountData());

  const stateEntries = createMemo(() =>
    roomState.latest
      ?.map((event) => ({
        id: `${event.type}\u0000${event.state_key ?? ""}`,
        title: event.type,
        detail: event.state_key || undefined,
        value: ordered(event),
        draft: { kind: "state" as const, type: event.type, stateKey: event.state_key ?? "", content: pretty(event.content) },
      }))
      .sort((a, b) => a.title.localeCompare(b.title) || (a.detail ?? "").localeCompare(b.detail ?? "")),
  );

  const edit = (next: Draft) => {
    setDraft(next);
    setTab("send");
  };

  return (
    <div class="devtools-room">
      <nav class="devtools-nav">
        <div class="devtools-room-id">
          <strong>{room()?.name}</strong>
          <span class="selectable">{props.roomId}</span>
          <CopyButton value={props.roomId} label="Copy room ID" />
        </div>
        <For each={navItems}>
          {(item) => (
            <button type="button" classList={{ active: tab() === item.value }} onClick={() => setTab(item.value)}>
              <item.icon size={18} />
              {item.label}
            </button>
          )}
        </For>
      </nav>
      <Switch>
        <Match when={tab() === "state"}>
          <Show when={!roomState.error} fallback={<p class="devtools-error">{errorText(roomState.error)}</p>}>
            <Explorer entries={stateEntries()} roomId={props.roomId} onEdit={edit} />
          </Show>
        </Match>
        <Match when={tab() === "room-account"}>
          <Explorer
            entries={roomData.latest ? dataEntries("room-account", roomData.latest) : undefined}
            roomId={props.roomId}
            onEdit={edit}
          />
        </Match>
        <Match when={tab() === "account"}>
          <Explorer
            entries={accountData.latest ? dataEntries("account", accountData.latest) : undefined}
            roomId={props.roomId}
            onEdit={edit}
          />
        </Match>
        <Match when={tab() === "send"}>
          <SendForm roomId={props.roomId} draft={draft()} onChange={setDraft} />
        </Match>
      </Switch>
    </div>
  );
}

export function DevtoolsHost() {
  const top = () => views().at(-1);
  const close = () => setViews([]);
  const back = () => {
    setViews((list) => list.slice(0, -1));
    focusModal();
  };

  return (
    <Show when={top()}>
      {(current) => (
        <Modal
          class={views()[0]?.kind === "room" ? "devtools" : "devtools source-modal"}
          title={current().kind === "room" ? "Devtools" : "Event source"}
          onClose={close}
          onBack={views().length > 1 ? back : undefined}
        >
          <For each={views()}>
            {(view) => (
              <div class="devtools-view" classList={{ top: view === current() }}>
                {view.kind === "room" ? (
                  <RoomDevtools roomId={view.roomId} />
                ) : (
                  <Source roomId={view.roomId} eventId={view.eventId} />
                )}
              </div>
            )}
          </For>
        </Modal>
      )}
    </Show>
  );
}
