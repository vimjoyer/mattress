import {
  createContext,
  createEffect,
  createMemo,
  createResource,
  createSelector,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  useContext,
  type Accessor,
} from "solid-js";
import {
  Copy,
  Ellipsis,
  File,
  ImageIcon,
  Link,
  Lock,
  LoaderCircle,
  Reply,
  SmilePlus,
  Trash2,
  TriangleAlert,
} from "lucide-solid";
import { Avatar } from "./Avatar";
import { colorFor } from "./colors";
import { setReplyTo } from "./compose";
import { openEmojiPicker } from "./EmojiPicker";
import { linkify, plainText, sanitize } from "./html";
import { fetchEvent, loadOlder, markRead, memberOf, react, redact, state } from "./matrix/client";
import { mediaUrl } from "./matrix/media";
import { latestContent, relations, type Relations } from "./matrix/relations";
import { session } from "./matrix/session";
import type { TimelineEvent } from "./matrix/types";
import { openMenu, type MenuItem } from "./menu";
import { openProfile } from "./Profile";
import "./Timeline.css";

const groupGap = 7 * 60 * 1000;
const quickReactions = ["👍", "❤️", "😂"];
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

const replyId = (event: TimelineEvent): string | undefined =>
  event.content["m.relates_to"]?.["m.in_reply_to"]?.event_id;

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const fullFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });
const listFormat = new Intl.ListFormat(undefined);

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

const isHtml = (content: Record<string, any>) =>
  content.format === "org.matrix.custom.html" && typeof content.formatted_body === "string";

const textOf = (content: Record<string, any>) =>
  isHtml(content) ? plainText(content.formatted_body) : stripReplyFallback(String(content.body ?? ""));

const focusComposer = () => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();

type View = {
  roomId: string;
  related: Accessor<Relations>;
  hovered: (id: string) => boolean;
  jumpTo: (id: string) => void;
};

const ViewContext = createContext<View>();
const useView = () => useContext(ViewContext)!;

const nameOf = (roomId: string, userId: string) => memberOf(roomId, userId).name || localpart(userId);

function RichText(props: { content: Record<string, any> }) {
  const html = createMemo(() => (isHtml(props.content) ? (props.content.formatted_body as string) : undefined));
  const body = createMemo(() => stripReplyFallback(String(props.content.body ?? "")));
  const nodes = createMemo(() => {
    const source = html();
    return [...(source === undefined ? linkify(body()) : sanitize(source, session()?.userId ?? "")).childNodes];
  });
  return <>{nodes()}</>;
}

const revealSpoiler = (event: MouseEvent) => {
  const spoiler = (event.target as HTMLElement).closest(".spoiler");
  if (!spoiler || spoiler.classList.contains("revealed")) return;
  event.preventDefault();
  spoiler.classList.add("revealed");
};

function Image(props: { content: Record<string, any>; alt: string }) {
  const info = () => props.content.info ?? {};
  const size = () => {
    const width = info().w || 320;
    const height = info().h || 240;
    const scale = Math.min(1, 400 / width, 320 / height);
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
  };
  const [url] = createResource(
    () => props.content.url as string | undefined,
    (mxc) => mediaUrl(mxc, 800, "scale"),
  );
  return (
    <div
      class="media"
      style={{ width: `${size().width}px`, "aspect-ratio": `${size().width} / ${size().height}` }}
    >
      <Show when={url()}>{(src) => <img src={src()} alt={props.alt} />}</Show>
    </div>
  );
}

function Body(props: { event: TimelineEvent; name: string }) {
  const view = useView();
  const edit = () => view.related().edits.get(props.event.id);
  const content = createMemo(() => latestContent(props.event, view.related()));
  const text = () => stripReplyFallback(String(content().body ?? ""));
  const deleted = () => props.event.redacted || view.related().redacted.has(props.event.id);
  return (
    <Switch
      fallback={
        <div
          class="body"
          classList={{
            jumbo: emojiOnly.test(text()),
            notice: content().msgtype === "m.notice",
            html: isHtml(content()),
          }}
          onClick={revealSpoiler}
        >
          <Show when={content().msgtype === "m.emote"}>
            <span class="emote">* {props.name} </span>
          </Show>
          <RichText content={content()} />
          <Show when={edit()}>
            {(edit) => (
              <span class="edited" title={`Edited ${fullFormat.format(edit().ts)}`}>
                (edited)
              </span>
            )}
          </Show>
        </div>
      }
    >
      <Match when={deleted()}>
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
        <Image content={content()} alt={String(content().body ?? "")} />
      </Match>
      <Match when={["m.file", "m.video", "m.audio"].includes(content().msgtype)}>
        <div class="file">
          <File size={18} />
          <span>{content().body}</span>
        </div>
      </Match>
    </Switch>
  );
}

function ReplyPreview(props: { eventId: string }) {
  const view = useView();
  const target = () => view.related().byId.get(props.eventId) ?? state.events[props.eventId];
  createEffect(() => {
    if (!target()) fetchEvent(view.roomId, props.eventId);
  });
  const preview = () => {
    const event = target()!;
    if (event.redacted || view.related().redacted.has(event.id)) return "Message deleted";
    const content = latestContent(event, view.related());
    if (event.type === "m.sticker" || content.msgtype === "m.image") return "Image";
    return textOf(content).replace(/\s+/g, " ").trim();
  };
  return (
    <button class="reply" type="button" onClick={() => view.jumpTo(props.eventId)}>
      <Show when={target()} fallback={<span class="reply-text">Loading message</span>}>
        {(event) => (
          <>
            <Avatar
              id={event().sender}
              name={nameOf(view.roomId, event().sender)}
              mxc={memberOf(view.roomId, event().sender).avatar}
              size={16}
            />
            <span class="reply-sender" style={{ color: colorFor(event().sender) }}>
              {nameOf(view.roomId, event().sender)}
            </span>
            <Show when={preview() === "Image"}>
              <ImageIcon size={14} />
            </Show>
            <span class="reply-text">{preview()}</span>
          </>
        )}
      </Show>
    </button>
  );
}

function ReactionKey(props: { value: string }) {
  const [url] = createResource(
    () => (props.value.startsWith("mxc://") ? props.value : undefined),
    (mxc) => mediaUrl(mxc, 64, "scale"),
  );
  return (
    <Show when={props.value.startsWith("mxc://")} fallback={<span class="reaction-key">{props.value}</span>}>
      <img class="reaction-image" src={url()} alt="" />
    </Show>
  );
}

function toggleReaction(roomId: string, related: Relations, eventId: string, key: string) {
  const mine = related.reactions.get(eventId)?.find((reaction) => reaction.key === key)?.mine;
  if (!mine) react(roomId, eventId, key);
  else if (mine.startsWith("$")) redact(roomId, mine);
}

function pickReaction(anchor: HTMLElement, roomId: string, related: Relations, eventId: string) {
  openEmojiPicker({ anchor, roomId, onPick: (emoji) => toggleReaction(roomId, related, eventId, emoji) });
}

function Reactions(props: { event: TimelineEvent }) {
  const view = useView();
  const reactions = createMemo(() => view.related().reactions.get(props.event.id) ?? [], [], {
    equals: (a, b) =>
      a.length === b.length &&
      a.every(
        (reaction, index) =>
          reaction.key === b[index]!.key &&
          reaction.mine === b[index]!.mine &&
          reaction.senders.join() === b[index]!.senders.join(),
      ),
  });
  return (
    <Show when={reactions().length}>
      <div class="reactions">
        <For each={reactions()}>
          {(reaction) => (
            <button
              class="reaction"
              classList={{ mine: reaction.mine !== undefined }}
              type="button"
              aria-pressed={reaction.mine !== undefined}
              title={`${listFormat.format(reaction.senders.map((id) => nameOf(view.roomId, id)))} reacted with ${reaction.key}`}
              onClick={() => toggleReaction(view.roomId, view.related(), props.event.id, reaction.key)}
            >
              <ReactionKey value={reaction.key} />
              <span class="reaction-count">{reaction.senders.length}</span>
            </button>
          )}
        </For>
        <button
          class="reaction add"
          type="button"
          aria-label="Add reaction"
          title="Add reaction"
          onClick={(event) => pickReaction(event.currentTarget, view.roomId, view.related(), props.event.id)}
        >
          <SmilePlus size={16} />
        </button>
      </div>
    </Show>
  );
}

function menuItems(view: View, event: TimelineEvent): MenuItem[] {
  const content = latestContent(event, view.related());
  const own = event.sender === session()?.userId;
  return [
    { label: "Reply", icon: Reply, action: () => startReply(event) },
    { label: "Copy text", icon: Copy, action: () => void navigator.clipboard.writeText(textOf(content)) },
    {
      label: "Copy link",
      icon: Link,
      action: () => void navigator.clipboard.writeText(`https://matrix.to/#/${view.roomId}/${event.id}`),
    },
    ...(own ? [{ label: "Delete", icon: Trash2, danger: true, action: () => redact(view.roomId, event.id) }] : []),
  ];
}

function startReply(event: TimelineEvent) {
  setReplyTo(event);
  focusComposer();
}

function Toolbar(props: { event: TimelineEvent }) {
  const view = useView();
  return (
    <div class="toolbar" role="toolbar" aria-label="Message actions">
      <For each={quickReactions}>
        {(key) => (
          <button
            class="toolbar-emoji"
            type="button"
            title={`React with ${key}`}
            onClick={() => toggleReaction(view.roomId, view.related(), props.event.id, key)}
          >
            {key}
          </button>
        )}
      </For>
      <span class="toolbar-divider" />
      <button
        class="icon-button"
        type="button"
        aria-label="Add reaction"
        title="Add reaction"
        onClick={(event) => pickReaction(event.currentTarget, view.roomId, view.related(), props.event.id)}
      >
        <SmilePlus size={18} />
      </button>
      <button class="icon-button" type="button" aria-label="Reply" title="Reply" onClick={() => startReply(props.event)}>
        <Reply size={18} />
      </button>
      <button
        class="icon-button"
        type="button"
        aria-label="More"
        title="More"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          openMenu({ x: rect.right, y: rect.bottom + 4, items: menuItems(view, props.event) });
        }}
      >
        <Ellipsis size={18} />
      </button>
    </div>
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

function Row(props: { event: TimelineEvent; previous?: TimelineEvent }) {
  const view = useView();
  const member = () => memberOf(view.roomId, props.event.sender);
  const name = () => member().name || localpart(props.event.sender);
  const reply = () => replyId(props.event);
  const actionable = () =>
    props.event.id.startsWith("$") && !props.event.redacted && !view.related().redacted.has(props.event.id);
  const newDay = () => !props.previous || !sameDay(props.previous.ts, props.event.ts);
  const head = () =>
    newDay() ||
    !props.previous ||
    reply() !== undefined ||
    !isMessage(props.previous) ||
    props.previous.sender !== props.event.sender ||
    props.event.ts - props.previous.ts > groupGap;
  const profile = (event: MouseEvent & { currentTarget: HTMLElement }) =>
    openProfile(props.event.sender, event.currentTarget, view.roomId);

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
          data-id={props.event.id}
          classList={{
            head: head(),
            hovered: view.hovered(props.event.id),
            sending: props.event.status === "sending",
            failed: props.event.status === "failed",
          }}
          onContextMenu={(event) => {
            if (!actionable() || getSelection()?.toString() || (event.target as HTMLElement).closest("a")) return;
            event.preventDefault();
            openMenu({ x: event.clientX, y: event.clientY, items: menuItems(view, props.event) });
          }}
        >
          <Show when={reply()}>{(id) => <ReplyPreview eventId={id()} />}</Show>
          <Show
            when={head()}
            fallback={
              <time class="gutter-time" title={fullFormat.format(props.event.ts)}>
                {timeFormat.format(props.event.ts)}
              </time>
            }
          >
            <button class="avatar-button" type="button" aria-label={name()} onClick={profile}>
              <Avatar id={props.event.sender} name={name()} mxc={member().avatar} size={40} />
            </button>
          </Show>
          <div class="message-main">
            <Show when={head()}>
              <header>
                <button
                  class="sender"
                  type="button"
                  style={{ color: colorFor(props.event.sender) }}
                  onClick={profile}
                >
                  {name()}
                </button>
                <time title={fullFormat.format(props.event.ts)}>{timeFormat.format(props.event.ts)}</time>
              </header>
            </Show>
            <Body event={props.event} name={name()} />
            <Show when={actionable()}>
              <Reactions event={props.event} />
            </Show>
            <Show when={props.event.status === "failed"}>
              <div class="send-error">
                <TriangleAlert size={14} />
                Not sent
              </div>
            </Show>
          </div>
          <Show when={actionable() && view.hovered(props.event.id)}>
            <Toolbar event={props.event} />
          </Show>
        </article>
      </Show>
    </>
  );
}

function flash(element: Element) {
  element.classList.remove("flash");
  requestAnimationFrame(() => element.classList.add("flash"));
  element.addEventListener("animationend", () => element.classList.remove("flash"), { once: true });
}

export function Timeline(props: { roomId: string; name: string }) {
  let scroller!: HTMLDivElement;
  const timeline = () => state.timelines[props.roomId];
  const events = createMemo(() => (timeline()?.events ?? []).filter(isVisible));
  const related = createMemo(() => relations(timeline()?.events ?? [], session()?.userId ?? ""));
  const [hoveredId, setHoveredId] = createSignal<string>();
  const [seeking, setSeeking] = createSignal<string>();

  const fillOrLoad = () => {
    if (!scroller || timeline()?.start) return;
    const fromTop = scroller.scrollHeight - scroller.clientHeight + scroller.scrollTop;
    if (fromTop < 1000) loadOlder(props.roomId);
  };

  const readLatest = () => {
    const last = timeline()?.events.at(-1);
    if (last && document.hasFocus() && scroller.scrollTop > -80) markRead(props.roomId, last.id);
  };

  const seek = () => {
    const id = seeking();
    if (!id) return;
    const element = scroller.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (element) {
      setSeeking(undefined);
      element.scrollIntoView({ block: "center" });
      requestAnimationFrame(() => element.scrollIntoView({ block: "center" }));
      flash(element);
    } else if (timeline()?.start || related().byId.has(id)) {
      setSeeking(undefined);
    } else {
      loadOlder(props.roomId);
    }
  };

  const view: View = {
    roomId: props.roomId,
    related,
    hovered: createSelector(hoveredId),
    jumpTo: (id) => {
      setSeeking(id);
      seek();
    },
  };

  createEffect(
    on(
      () => timeline()?.events.length,
      () =>
        requestAnimationFrame(() => {
          fillOrLoad();
          seek();
        }),
    ),
  );
  createEffect(on(() => timeline()?.events.at(-1)?.id, readLatest));
  addEventListener("focus", readLatest);
  onCleanup(() => removeEventListener("focus", readLatest));

  return (
    <ViewContext.Provider value={view}>
      <div
        class="timeline"
        ref={scroller}
        onScroll={() => {
          fillOrLoad();
          readLatest();
        }}
        onMouseOver={(event) =>
          setHoveredId((event.target as HTMLElement).closest<HTMLElement>(".message")?.dataset.id)
        }
        onMouseLeave={() => setHoveredId(undefined)}
        onFocusIn={(event) =>
          setHoveredId((event.target as HTMLElement).closest<HTMLElement>(".message")?.dataset.id)
        }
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
          <For each={events()}>{(event, index) => <Row event={event} previous={events()[index() - 1]} />}</For>
        </div>
      </div>
    </ViewContext.Provider>
  );
}
