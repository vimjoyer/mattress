import { createEffect, createMemo, createResource, createSignal, For, Match, on, onCleanup, Show, Switch } from "solid-js";
import { File, Lock, LoaderCircle, Trash2, TriangleAlert } from "lucide-solid";
import { Avatar } from "./Avatar";
import { colorFor } from "./colors";
import { loadOlder, markRead, memberOf, previewFor, releasePreview, state } from "./matrix/client";
import { mediaUrl } from "./matrix/media";
import type { TimelineEvent } from "./matrix/types";
import { openProfile, openUserMenu } from "./Profile";
import { editing, editPreview } from "./compose";
import { InlineEditor, UploadProgress } from "./Composer";
import "./Timeline.css";

const groupGap = 7 * 60 * 1000;
const messageTypes = new Set(["m.room.message", "m.sticker", "m.room.encrypted"]);
const noticeTypes = new Set(["m.room.member", "m.room.name", "m.room.topic", "m.room.create"]);

const isMessage = (event: TimelineEvent) => messageTypes.has(event.type);

const isVisible = (event: TimelineEvent) => {
  if (event.content["m.relates_to"]?.rel_type === "m.replace") return false;
  if (isMessage(event)) return true;
  if (!noticeTypes.has(event.type)) return false;
  if (event.type === "m.room.member") {
    return event.content.membership !== "join" || event.prev?.membership !== "join";
  }
  return true;
};

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const fullFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });

const dayLabel = (ts: number) => {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(ts, today.getTime())) return "Today";
  if (sameDay(ts, yesterday.getTime())) return "Yesterday";
  return dayFormat.format(ts);
};

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

const stripReplyFallback = (body: string) =>
  body.startsWith("> ") ? body.replace(/^(> .*\n)+\n?/, "") : body;

const emojiOnly = /^(\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s){1,40}$/u;

const urlPattern = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g;

function Linkified(props: { text: string }) {
  const parts = () => props.text.split(urlPattern);
  return (
    <For each={parts()}>
      {(part, index) =>
        index() % 2 ? (
          <a href={part} target="_blank" rel="noreferrer noopener">
            {part}
          </a>
        ) : (
          part
        )
      }
    </For>
  );
}

function Image(props: { event: TimelineEvent }) {
  const info = () => props.event.content.info ?? {};
  const sticker = () => props.event.type === "m.sticker";
  const size = () => {
    const limit = sticker() ? 176 : 0;
    const width = info().w || limit || 320;
    const height = info().h || limit || 240;
    const scale = Math.min(1, (limit || 400) / width, (limit || 320) / height);
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
  };
  const [url] = createResource(
    () => props.event.content.url as string | undefined,
    (mxc) => mediaUrl(mxc, 800, "scale"),
  );
  const [decoded, setDecoded] = createSignal<string>();
  createEffect(() => {
    const remote = url();
    const txnId = props.event.txnId;
    if (!remote || !previewFor(txnId)) return;
    const image = document.createElement("img");
    image.src = remote;
    void image
      .decode()
      .catch(() => {})
      .then(() => {
        setDecoded(remote);
        releasePreview(txnId);
      });
  });
  const src = () => decoded() ?? previewFor(props.event.txnId) ?? url();
  return (
    <div
      class="media"
      classList={{ sticker: sticker() }}
      style={{ width: `${size().width}px`, "aspect-ratio": `${size().width} / ${size().height}` }}
    >
      <Show when={src()}>{(source) => <img src={source()} alt={props.event.content.body ?? ""} />}</Show>
      <UploadProgress event={props.event} />
    </div>
  );
}

function Body(props: { event: TimelineEvent; name: string }) {
  const content = () => props.event.content;
  const text = () => stripReplyFallback(String(content().body ?? ""));
  const caption = () => (content().filename && content().filename !== content().body ? text() : "");
  return (
    <Switch
      fallback={
        <div class="body" classList={{ jumbo: emojiOnly.test(text()), notice: content().msgtype === "m.notice" }}>
          <Show when={content().msgtype === "m.emote"}>
            <span class="emote">* {props.name} </span>
          </Show>
          <Linkified text={text()} />
        </div>
      }
    >
      <Match when={props.event.redacted}>
        <div class="body muted">
          <Trash2 size={14} />
          Message deleted
        </div>
      </Match>
      <Match when={props.event.type === "m.room.encrypted"}>
        <div class="body muted">
          <Lock size={14} />
          Encrypted message
        </div>
      </Match>
      <Match when={props.event.type === "m.sticker" || content().msgtype === "m.image"}>
        <Image event={props.event} />
        <Show when={caption()}>
          <div class="body">
            <Linkified text={caption()} />
          </div>
        </Show>
      </Match>
      <Match when={["m.file", "m.video", "m.audio"].includes(content().msgtype)}>
        <div class="file">
          <File size={18} />
          <span>{content().filename ?? content().body}</span>
          <UploadProgress event={props.event} />
        </div>
        <Show when={caption()}>
          <div class="body">
            <Linkified text={caption()} />
          </div>
        </Show>
      </Match>
    </Switch>
  );
}

function noticeText(event: TimelineEvent, name: string) {
  const content = event.content;
  if (event.type === "m.room.create") return `${name} created the room`;
  if (event.type === "m.room.name") return `${name} renamed the room to ${content.name ?? ""}`;
  if (event.type === "m.room.topic") return `${name} changed the topic`;
  const target = content.displayname || localpart(event.stateKey ?? "");
  switch (content.membership) {
    case "join":
      return `${target} joined`;
    case "invite":
      return `${name} invited ${target}`;
    case "ban":
      return `${name} banned ${target}`;
    case "leave":
      return event.sender === event.stateKey ? `${target} left` : `${name} removed ${target}`;
    default:
      return `${target} updated their membership`;
  }
}

function Row(props: { roomId: string; event: TimelineEvent; previous?: TimelineEvent }) {
  const member = () => memberOf(props.roomId, props.event.sender);
  const name = () => member().name || localpart(props.event.sender);
  const newDay = () => !props.previous || !sameDay(props.previous.ts, props.event.ts);
  const head = () =>
    newDay() ||
    !props.previous ||
    !isMessage(props.previous) ||
    props.previous.sender !== props.event.sender ||
    props.event.ts - props.previous.ts > groupGap;

  return (
    <>
      <Show when={newDay()}>
        <div class="day">
          <span>{dayLabel(props.event.ts)}</span>
        </div>
      </Show>
      <Show
        when={isMessage(props.event)}
        fallback={
          <div class="notice-row">
            <span>{noticeText(props.event, name())}</span>
            <time title={fullFormat.format(props.event.ts)}>{timeFormat.format(props.event.ts)}</time>
          </div>
        }
      >
        <article
          class="message"
          classList={{
            head: head(),
            sending: props.event.status === "sending",
            failed: props.event.status === "failed",
          }}
        >
          <Show
            when={head()}
            fallback={
              <time class="gutter-time" title={fullFormat.format(props.event.ts)}>
                {timeFormat.format(props.event.ts)}
              </time>
            }
          >
            <button
              type="button"
              class="avatar-button"
              tabIndex={-1}
              aria-label={name()}
              onClick={(event) => openProfile(props.event.sender, event.currentTarget, props.roomId)}
              onContextMenu={(event) => openUserMenu(event, props.event.sender, props.roomId)}
            >
              <Avatar id={props.event.sender} name={name()} mxc={member().avatar} size={40} />
            </button>
          </Show>
          <div class="message-main">
            <Show when={head()}>
              <header>
                <button
                  type="button"
                  class="sender"
                  style={{ color: colorFor(props.event.sender) }}
                  onClick={(event) => openProfile(props.event.sender, event.currentTarget, props.roomId)}
              onContextMenu={(event) => openUserMenu(event, props.event.sender, props.roomId)}
                >
                  {name()}
                </button>
                <time title={fullFormat.format(props.event.ts)}>{timeFormat.format(props.event.ts)}</time>
              </header>
            </Show>
            <Switch fallback={<Body event={props.event} name={name()} />}>
              <Match when={editing()?.id === props.event.id}>
                <InlineEditor event={props.event} />
              </Match>
              <Match when={editPreview()?.eventId === props.event.id && editPreview()}>
                {(preview) => (
                  <div class="body">
                    <For each={preview().parts}>{(part) => <span class={`edit-${part.kind}`}>{part.text}</span>}</For>
                  </div>
                )}
              </Match>
            </Switch>
            <Show when={props.event.status === "failed"}>
              <div class="send-error">
                <TriangleAlert size={14} />
                Not sent
              </div>
            </Show>
          </div>
        </article>
      </Show>
    </>
  );
}

export function Timeline(props: { roomId: string; name: string }) {
  let scroller!: HTMLDivElement;
  const timeline = () => state.timelines[props.roomId];
  const events = createMemo(() => (timeline()?.events ?? []).filter(isVisible));

  const fillOrLoad = () => {
    if (!scroller || timeline()?.start) return;
    const fromTop = scroller.scrollHeight - scroller.clientHeight + scroller.scrollTop;
    if (fromTop < 1000) loadOlder(props.roomId);
  };

  const readLatest = () => {
    const last = timeline()?.events.at(-1);
    if (last && document.hasFocus() && scroller.scrollTop > -80) markRead(props.roomId, last.id);
  };

  createEffect(on(() => timeline()?.events.length, () => requestAnimationFrame(fillOrLoad)));
  createEffect(on(() => timeline()?.events.at(-1)?.id, readLatest));
  addEventListener("focus", readLatest);
  onCleanup(() => removeEventListener("focus", readLatest));

  return (
    <div
      class="timeline"
      ref={scroller}
      onScroll={() => {
        fillOrLoad();
        readLatest();
      }}
    >
      <div class="timeline-content">
        <Show
          when={timeline()?.start}
          fallback={
            <div class="timeline-loading">
              <LoaderCircle size={20} class="spin" />
            </div>
          }
        >
          <div class="timeline-start">
            <h2>{props.name}</h2>
            <p>Start of the conversation</p>
          </div>
        </Show>
        <For each={events()}>
          {(event, index) => <Row roomId={props.roomId} event={event} previous={events()[index() - 1]} />}
        </For>
      </div>
    </div>
  );
}
