import {
  createComputed,
  createContext,
  createRoot,
  createSelector,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
  useContext,
  type Accessor,
  type JSX,
  type Setter,
} from "solid-js";
import { Portal } from "solid-js/web";
import {
  ChevronRight,
  Code,
  Copy,
  Ellipsis,
  ExternalLink,
  EyeOff,
  Flag,
  Forward,
  History,
  ImageIcon,
  Link,
  Link2,
  Lock,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Reply,
  RotateCw,
  SmilePlus,
  Trash2,
  TriangleAlert,
} from "lucide-solid";
import { AudioPlayer } from "./Audio";
import { Avatar } from "./Avatar";
import { colorFor } from "./colors";
import { eventLink } from "./complete";
import { InlineEditor, insertMention } from "./Composer";
import { useSaving } from "./controls";
import { reportMessage } from "./matrix/actions";
import { openSource } from "./Devtools";
import { confirmDelete, DialogHeader, showDialog } from "./dialog";
import { editing, editPreview, setEditing, setReplyTo, setThreadReply, setThreadRoot } from "./compose";
import { showForward } from "./Forward";
import { forwardContent } from "./matrix/forward";
import { findUnicode } from "./emoji";
import { openEmojiPicker } from "./EmojiPicker";
import { linkify, plainText, sanitize } from "./html";
import { call, discardSend, fetchEvent, memberOf, react, redact, retrySend, roomRelations, setPinned, state } from "./matrix/client";
import { openLightbox } from "./Lightbox";
import { LocationCard, locationOf } from "./Location";
import { emojiUrl, sourceOf } from "./matrix/media";
import { pushActions } from "./matrix/mentions";
import { editHistory, latestContent, replyId, type Reaction, type Relations } from "./matrix/relations";
import { session } from "./matrix/session";
import type { TimelineEvent, Undecryptable } from "./matrix/types";
import { keyName } from "./keymap";
import { FileCard, Image, Video } from "./Media";
import { closeMenu, openMenu, openSheet, type MenuItem } from "./menu";
import { closeOnBack, closeOnNavigate } from "./nav";
import { phone } from "./panes";
import { Poll, pollOf, pollText } from "./Poll";
import { LinkPreviews } from "./Preview";
import { canDelete, canSendState, powerLevel } from "./matrix/permissions";
import { openProfile, roleOf } from "./Profile";
import { openSettings } from "./SettingsHost";
import {
  animatedEmoji,
  bigEmoji,
  density,
  encryptedImages,
  encryptedUrlPreviews,
  fullTimeFormat,
  groupMinutes,
  learnReactions,
  quickReactions as pinnedReactions,
  reduceMotion,
  relativeTimes,
  showHiddenEvents,
  showJoinLeave,
  showProfileChanges,
  showReadReceipts,
  showUsernames,
  timeFormat,
  urlPreviews,
  viewSource,
} from "./settings";
import { edge } from "./swipe";
import { emojify, emojiOnly, EmojiText } from "./Twemoji";
import { VerificationCard } from "./VerificationCard";
import "./Message.css";

const undecryptableText: Record<Undecryptable, string> = {
  missing: "Waiting for the key",
  partial: "This session got the key after this message",
  unverified: "Sender shares keys only with verified sessions",
  blocked: "Sender blocked this session",
  unauthorised: "Sender didn't share this message with you",
  unavailable: "Can't decrypt this message",
};
const captioned = new Set(["m.image", "m.video", "m.audio", "m.file"]);
const messageTypes = new Set([
  "m.room.message",
  "m.sticker",
  "m.room.encrypted",
  "m.poll.start",
  "org.matrix.msc3381.poll.start",
]);
const noticeTypes = new Set(["m.room.member", "m.room.name", "m.room.topic", "m.room.create"]);

export const isMessage = (event: TimelineEvent) => messageTypes.has(event.type);

export const threadOf = (event: TimelineEvent): string | undefined => {
  const relation = event.content["m.relates_to"];
  return relation?.rel_type === "m.thread" ? relation.event_id : undefined;
};

export const isVisible = (event: TimelineEvent) => {
  if (threadOf(event)) return false;
  if (event.content["m.relates_to"]?.rel_type === "m.replace") return showHiddenEvents();
  if (isMessage(event)) return true;
  if (showHiddenEvents()) return true;
  if (!noticeTypes.has(event.type)) return false;
  if (event.type === "m.room.member") {
    if (isProfileChange(event)) return showProfileChanges();
    return showJoinLeave() || !isJoinOrLeave(event);
  }
  return true;
};

const isProfileChange = (event: TimelineEvent) =>
  event.type === "m.room.member" &&
  event.content.membership === "join" &&
  event.prev?.membership === "join";

const isJoinOrLeave = (event: TimelineEvent) =>
  event.content.membership === "join" ||
  (event.content.membership === "leave" && event.sender === event.stateKey);

export const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const relativeFormat = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });

const [now, setNow] = createSignal(Date.now());

createRoot(() =>
  createEffect(() => {
    if (!relativeTimes()) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 20000);
    onCleanup(() => clearInterval(timer));
  }),
);

const [fontsReady, setFontsReady] = createSignal(false);
void document.fonts.ready.then(() => setFontsReady(true));

createRoot(() =>
  createEffect(() => {
    fontsReady();
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = `100px ${getComputedStyle(document.body).fontFamily}`;
    const sample = timeFormat().format(new Date(2000, 0, 1, 22, 22, 22)).replace(/\d/g, "0");
    document.documentElement.style.setProperty("--stamp", `${context.measureText(sample).width / 100 + 0.15}em`);
  }),
);

const ago = (ts: number) => {
  const minutes = Math.round((ts - now()) / 60000);
  if (minutes === 0) return relativeFormat.format(0, "second");
  if (minutes > -60) return relativeFormat.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  return hours > -24
    ? relativeFormat.format(hours, "hour")
    : relativeFormat.format(Math.round(hours / 24), "day");
};
export const listFormat = new Intl.ListFormat(undefined);

const stamp = (ts: number) => (relativeTimes() && now() - ts < 864e5 ? ago(ts) : timeFormat().format(ts));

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

const isHtml = (content: Record<string, any>) =>
  content.format === "org.matrix.custom.html" && typeof content.formatted_body === "string";

const textOf = (content: Record<string, any>) =>
  isHtml(content) ? plainText(content.formatted_body) : stripReplyFallback(String(content.body ?? ""));

export function eventPreview(event: TimelineEvent, related?: Relations) {
  if (event.redacted || related?.redacted[event.id]) return "Message deleted";
  if (event.type === "m.room.encrypted") return "Encrypted message";
  if (event.type === "m.reaction") {
    const key = event.content["m.relates_to"]?.key;
    return typeof key === "string" && !key.startsWith("mxc://") ? `Reacted ${key}` : "Reaction";
  }
  const content = related ? latestContent(event, related) : event.content;
  const poll = pollOf(content);
  if (poll) return `Poll: ${pollText(poll.question)}`;
  if (event.type === "m.sticker" || content.msgtype === "m.image") return "Image";
  if (content.msgtype === "m.video") return "Video";
  if (content.msgtype === "m.key.verification.request") return "Verification request";
  if (content.msgtype === "m.location") return "Location";
  if (content.msgtype === "m.audio" && content["org.matrix.msc3245.voice"] !== undefined)
    return "Voice message";
  if (content.msgtype === "m.file" || content.msgtype === "m.audio")
    return String(content.filename || content.body || "File");
  return textOf(content).replace(/\s+/g, " ").trim();
}

const focusComposer = (view: View) =>
  document
    .querySelector<HTMLTextAreaElement>(
      view.thread ? ".thread-panel .composer textarea" : ".room-main .composer textarea",
    )
    ?.focus();

export type Run = { start: string; events: TimelineEvent[] };

export type View = {
  roomId: string;
  related: Relations;
  readers: Record<string, string[]>;
  byId: Accessor<Map<string, TimelineEvent>>;
  runs: Accessor<Map<string, Run>>;
  expanded: (id: string) => boolean;
  toggleRun: (id: string) => void;
  isDivider: (id: string) => boolean;
  hovered: (id: string) => boolean;
  jumpTo: (id: string) => void;
  markUnread: (id: string) => void;
  thread?: string;
};

export const ViewContext = createContext<View>();
const useView = () => useContext(ViewContext)!;

export const nameOf = (roomId: string, userId: string) => memberOf(roomId, userId).name || localpart(userId);

const serverOf = (userId: string) => userId.slice(userId.indexOf(":") + 1);

function usernameOf(userId: string, name: string) {
  if (!showUsernames() || name === localpart(userId)) return undefined;
  return serverOf(userId) === serverOf(session()?.userId ?? "") ? localpart(userId) : userId;
}

function Username(props: { userId: string; name: string }) {
  return (
    <Show when={usernameOf(props.userId, props.name)}>
      {(username) => <span class="username">{username()}</span>}
    </Show>
  );
}

function RichText(props: { content: Record<string, any> }) {
  const html = createMemo(() =>
    isHtml(props.content) ? (props.content.formatted_body as string) : undefined,
  );
  const body = createMemo(() => stripReplyFallback(String(props.content.body ?? "")));
  const nodes = createMemo(() => {
    const source = html();
    const fragment = source === undefined ? linkify(body()) : sanitize(source, session()?.userId ?? "");
    emojify(fragment);
    return [...fragment.childNodes];
  });
  return <>{nodes()}</>;
}

const revealSpoiler = (event: MouseEvent) => {
  const spoiler = (event.target as HTMLElement).closest(".spoiler");
  if (!spoiler || spoiler.classList.contains("revealed")) return;
  event.preventDefault();
  spoiler.classList.add("revealed");
};

const selectors = createRoot(() => ({
  editing: createSelector(() => editing()?.id),
  previewing: createSelector(() => editPreview()?.eventId),
}));

function EditPreview() {
  return (
    <div class="body edit-preview">
      <For each={editPreview()?.parts ?? []}>{(part) => <span class={part.kind}>{part.text}</span>}</For>
    </div>
  );
}

function onBodyClick(event: MouseEvent, roomId: string) {
  revealSpoiler(event);
  const mention = (event.target as HTMLElement).closest<HTMLElement>(".mention");
  const target = mention?.dataset.target;
  if (mention && target?.startsWith("@")) openProfile(target, mention, roomId);
}

function showEdits(view: View, event: TimelineEvent) {
  const title = "Edit history";
  showDialog((close) => {
    const [error, setError] = createSignal(false);
    const [remote, { refetch }] = createResource(async () => {
      setError(false);
      return call("edits", view.roomId, event.id).catch(() => {
        setError(true);
        return [];
      });
    });
    const versions = createMemo(() => editHistory(
      event, [...view.byId().values(), ...(remote() ?? [])], view.related,
    ));
    return (
      <>
        <DialogHeader title={title} close={close} />
        <div class="dialog-body edit-history">
          <For each={versions()} fallback={<span>Message deleted</span>}>
            {(version, index) => (
              <section>
                <header>
                  <strong>{version.id === event.id ? "Original" : index() === 0 ? "Latest" : "Edited"}</strong>
                  <time title={fullTimeFormat().format(version.ts)}>{dayLabel(version.ts)} {timeFormat().format(version.ts)}</time>
                </header>
                <div class="body" classList={{ html: isHtml(version.content) }} onClick={revealSpoiler}>
                  <RichText content={version.content} />
                </div>
              </section>
            )}
          </For>
          <Show when={remote.loading}>Loading edits…</Show>
          <Show when={error() || remote()?.some((item) => item.type === "m.room.encrypted")}>
            <div>Some edits are unavailable. <button class="button" onClick={() => refetch()}>Retry</button></div>
          </Show>
        </div>
      </>
    );
  }, title);
}

function Body(props: { event: TimelineEvent; name: string }) {
  const view = useView();
  const edit = () => view.related.edits[props.event.id];
  const content = createMemo(() => latestContent(props.event, view.related));
  const text = () => stripReplyFallback(String(content().body ?? ""));
  const deleted = () => props.event.redacted || view.related.redacted[props.event.id];
  const blocked = () => !!state.rooms[view.roomId]?.encrypted && !encryptedImages();
  const caption = () => {
    const current = content();
    return captioned.has(current.msgtype) && !deleted() && typeof current.filename === "string" && current.body && current.body !== current.filename
      ? current
      : undefined;
  };
  return (
    <>
      <Switch
        fallback={
          <div
            class="body"
            classList={{
              jumbo: bigEmoji() && emojiOnly.test(text()),
              notice: content().msgtype === "m.notice",
              "server-notice": content().msgtype === "m.server_notice",
              html: isHtml(content()),
            }}
            onClick={(event) => onBodyClick(event, view.roomId)}
          >
            <Show when={content().msgtype === "m.emote"}>
              <span class="emote">* <EmojiText text={props.name} /> </span>
            </Show>
            <RichText content={content()} />
            <Show when={edit()}>
              {(edit) => (
                <button
                  class="edited"
                  type="button"
                  aria-label="View edit history"
                  title={`Edited ${fullTimeFormat().format(edit().ts)}`}
                  onClick={() => showEdits(view, props.event)}
                >
                  (edited)
                </button>
              )}
            </Show>
          </div>
        }
      >
        <Match when={selectors.editing(props.event.id)}>
          <InlineEditor event={props.event} />
        </Match>
        <Match when={selectors.previewing(props.event.id)}>
          <EditPreview />
        </Match>
        <Match when={deleted()}>
          <div class="body muted">
            <Trash2 size={14} />
            Message deleted
          </div>
        </Match>
        <Match when={props.event.type === "m.room.encrypted"}>
          <Show
            when={!state.crypto.verified || !state.crypto.backup}
            fallback={
              <div class="body muted">
                <Lock size={14} />
                {undecryptableText[props.event.undecryptable ?? "missing"]}
              </div>
            }
          >
            <button
              class="body muted key-help"
              type="button"
              title="Verify this session or enter your recovery key to read this"
              onClick={() => openSettings("encryption")}
            >
              <Lock size={14} />
              {undecryptableText[props.event.undecryptable ?? "missing"]}
            </button>
          </Show>
        </Match>
        <Match when={content().msgtype === "m.key.verification.request"}>
          <VerificationCard roomId={view.roomId} event={props.event} progress={view.related.verifications[props.event.id]} />
        </Match>
        <Match when={pollOf(content())}>
          <Poll roomId={view.roomId} event={props.event} content={content()} related={view.related} />
        </Match>
        <Match when={props.event.type === "m.sticker" || content().msgtype === "m.image"}>
          <Image
            event={props.event}
            content={content()}
            blocked={blocked()}
            onOpen={() => openLightbox(view.roomId, props.event.id, [...view.byId().values()])}
          />
        </Match>
        <Match when={content().msgtype === "m.video" && sourceOf(content())}>
          <Video event={props.event} content={content()} />
        </Match>
        <Match when={content().msgtype === "m.location" && locationOf(content())}>
          <LocationCard content={content()} />
        </Match>
        <Match when={content().msgtype === "m.audio" && sourceOf(content())}>
          <AudioPlayer event={props.event} content={content()} />
        </Match>
        <Match when={["m.file", "m.video", "m.audio"].includes(content().msgtype)}>
          <FileCard event={props.event} content={content()} />
        </Match>
      </Switch>
      <Show when={caption()}>
        {(current) => (
          <div class="body caption" onClick={(event) => onBodyClick(event, view.roomId)}>
            <RichText content={current()} />
          </div>
        )}
      </Show>
    </>
  );
}

export function ReplyPreview(props: { roomId: string; eventId: string; onClick: () => void }) {
  const view = useContext(ViewContext);
  const target = () => view?.byId().get(props.eventId) ?? state.events[props.eventId];
  createEffect(() => {
    if (!target()) fetchEvent(props.roomId, props.eventId);
  });
  const preview = () => eventPreview(target()!, view?.related ?? roomRelations(props.roomId, target()!));
  let original: Element | null | undefined;
  const unmark = () => original?.classList.remove("previewed");
  onCleanup(unmark);
  return (
    <button
      class="reply"
      type="button"
      onClick={props.onClick}
      onPointerEnter={(event) => {
        if (event.pointerType === "touch") return;
        original = event.currentTarget
          .closest(".timeline")
          ?.querySelector(`.message[data-id="${CSS.escape(props.eventId)}"]`);
        original?.classList.add("previewed");
      }}
      onPointerLeave={unmark}
    >
      <Show
        when={target()}
        fallback={
          <Show
            when={target() === null}
            fallback={<span class="skeleton-line" style={{ "--width": "14rem" }} />}
          >
            <span class="reply-text">Message unavailable</span>
          </Show>
        }
      >
        {(event) => (
          <>
            <Avatar
              id={event().sender}
              name={nameOf(props.roomId, event().sender)}
              mxc={memberOf(props.roomId, event().sender).avatar}
              size={16}
            />
            <span class="reply-sender" style={{ color: colorFor(event().sender) }}>
              <EmojiText text={nameOf(props.roomId, event().sender)} />
            </span>
            <Username userId={event().sender} name={nameOf(props.roomId, event().sender)} />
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

export function ReactionKey(props: { value: string }) {
  const [url] = createResource(
    () => (props.value.startsWith("mxc://") ? { mxc: props.value, animated: animatedEmoji() } : undefined),
    ({ mxc, animated }) => emojiUrl(mxc, animated),
  );
  return (
    <Show
      when={props.value.startsWith("mxc://")}
      fallback={
        <span class="reaction-key">
          <EmojiText text={props.value} />
        </span>
      }
    >
      <img class="reaction-image" src={url()} alt="" />
    </Show>
  );
}

function toggleReaction(roomId: string, related: Relations, eventId: string, key: string) {
  const mine = related.reactions[eventId]?.find((reaction) => reaction.key === key)?.mine;
  if (!mine) {
    countReaction(key);
    react(roomId, eventId, key);
  } else redact(roomId, mine);
}

function pickReaction(anchor: HTMLElement, roomId: string, related: Relations, eventId: string) {
  openEmojiPicker({
    anchor,
    roomId,
    onPick: (emoji) => toggleReaction(roomId, related, eventId, emoji.kind === "unicode" ? emoji.unicode : emoji.url),
  });
}

function ReactionTooltip(props: { anchor: HTMLElement; reaction: Reaction; roomId: string }) {
  let panel!: HTMLDivElement;
  const [position, setPosition] = createSignal<{ left: number; top: number }>();
  const names = () => props.reaction.senders.map((id) => nameOf(props.roomId, id));
  const shown = () => names().slice(0, 3);
  const others = () => names().length - shown().length;
  const label = () =>
    props.reaction.key.startsWith("mxc://")
      ? undefined
      : findUnicode(props.reaction.key)?.shortcodes[0];
  onMount(() => {
    const anchor = props.anchor.getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const below = anchor.top - height - 8 < 8;
    setPosition({
      left: Math.max(8, Math.min(anchor.left + anchor.width / 2 - width / 2, innerWidth - width - 8)),
      top: below ? anchor.bottom + 8 : anchor.top - height - 8,
    });
  });
  return (
    <Portal>
      <div
        ref={panel}
        class="reaction-tooltip"
        role="tooltip"
        style={{
          left: `${position()?.left ?? 0}px`,
          top: `${position()?.top ?? 0}px`,
          visibility: position() ? "visible" : "hidden",
        }}
      >
        <span class="reaction-tooltip-emoji">
          <ReactionKey value={props.reaction.key} />
        </span>
        <span class="reaction-tooltip-text">
          <For each={shown()}>
            {(name, index) => (
              <>
                <strong>
                  <EmojiText text={name} />
                </strong>
                {index() < shown().length - 2 || (index() === shown().length - 2 && others() > 0)
                  ? ", "
                  : index() === shown().length - 2
                    ? " and "
                    : ""}
              </>
            )}
          </For>
          {others() > 0 ? ` and ${others()} ${others() === 1 ? "other" : "others"}` : ""}
          {label() ? ` reacted with :${label()}:` : " reacted"}
        </span>
      </div>
    </Portal>
  );
}

function ReactionPill(props: { event: TimelineEvent; reaction: Reaction }) {
  const view = useView();
  const [hinted, setHinted] = createSignal<HTMLElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (anchor: HTMLElement) => {
    clearTimeout(timer);
    timer = setTimeout(() => setHinted(anchor), 250);
  };
  const hide = () => {
    clearTimeout(timer);
    setHinted(undefined);
  };
  onCleanup(hide);
  return (
    <button
      class="reaction"
      classList={{ mine: props.reaction.mine !== undefined }}
      type="button"
      aria-pressed={props.reaction.mine !== undefined}
      aria-label={`${listFormat.format(props.reaction.senders.map((id) => nameOf(view.roomId, id)))} reacted with ${props.reaction.key}`}
      onPointerEnter={(event) => show(event.currentTarget)}
      onPointerLeave={hide}
      onFocus={(event) => show(event.currentTarget)}
      onBlur={hide}
      onClick={() => toggleReaction(view.roomId, view.related, props.event.id, props.reaction.key)}
    >
      <ReactionKey value={props.reaction.key} />
      <span class="reaction-count">{props.reaction.senders.length}</span>
      <Show when={hinted()}>
        {(anchor) => <ReactionTooltip anchor={anchor()} reaction={props.reaction} roomId={view.roomId} />}
      </Show>
    </button>
  );
}

function Reactions(props: { event: TimelineEvent }) {
  const view = useView();
  const reactions = () => view.related.reactions[props.event.id] ?? [];
  return (
    <Show when={reactions().length}>
      <div class="reactions">
        <For each={reactions()}>{(reaction) => <ReactionPill event={props.event} reaction={reaction} />}</For>
        <button
          class="reaction add"
          type="button"
          aria-label="Add reaction"
          title="Add reaction"
          onClick={(event) => pickReaction(event.currentTarget, view.roomId, view.related, props.event.id)}
        >
          <SmilePlus size={16} />
        </button>
      </div>
    </Show>
  );
}

const usageKey = "mattress.reactions";
const [usage, setUsage] = createSignal<Record<string, number>>(
  JSON.parse(localStorage.getItem(usageKey) ?? "{}"),
);
const [shiftHeld, setShiftHeld] = createSignal(false);

addEventListener("keydown", (event: KeyboardEvent) => setShiftHeld(event.shiftKey));
addEventListener("keyup", (event: KeyboardEvent) => setShiftHeld(event.shiftKey));
addEventListener("blur", () => setShiftHeld(false));

const quickReactions = () =>
  [
    ...new Set([
      ...(learnReactions()
        ? Object.entries(usage())
            .sort((a, b) => b[1] - a[1])
            .map(([key]) => key)
        : []),
      ...pinnedReactions(),
    ]),
  ].slice(0, Math.max(1, pinnedReactions().length));

function countReaction(key: string) {
  const next = { ...usage(), [key]: (usage()[key] ?? 0) + 1 };
  setUsage(next);
  localStorage.setItem(usageKey, JSON.stringify(next));
}

const swipeReply = 64;

const isOwn = (event: TimelineEvent) => event.sender === session()?.userId;

const isEditable = (event: TimelineEvent) =>
  isOwn(event) && ["m.text", "m.notice", "m.emote"].includes(event.content.msgtype);

function startReply(view: View, event: TimelineEvent) {
  if (view.thread) setThreadReply(event);
  else setReplyTo(event);
  focusComposer(view);
}

const startThread = (roomId: string, event: TimelineEvent) => setThreadRoot({ roomId, eventId: event.id });

const copy = (text: string) => void navigator.clipboard.writeText(text);

const deletable = (view: View, event: TimelineEvent) => {
  const room = state.rooms[view.roomId];
  return room && canDelete(room, session()?.userId ?? "", event.sender);
};

function pinItem(roomId: string, eventId: string): MenuItem | undefined {
  if (!canSendState(state.rooms[roomId], session()?.userId ?? "", "m.room.pinned_events")) return;
  const pinned = state.rooms[roomId]?.pinnedEvents ?? [];
  return pinned.includes(eventId)
    ? {
        label: "Unpin message",
        icon: PinOff,
        action: () =>
          setPinned(
            roomId,
            pinned.filter((id) => id !== eventId),
          ),
      }
    : { label: "Pin message", icon: Pin, action: () => setPinned(roomId, [...pinned, eventId]) };
}

function showReport(view: View, event: TimelineEvent) {
  const title = "Report message";
  const eventId = view.related.edits[event.id]?.id ?? event.id;
  const preview = eventPreview(event, view.related);
  showDialog((close) => {
    const [reason, setReason] = createSignal("");
    const [sent, setSent] = createSignal(false);
    const saving = useSaving();
    const busy = () => saving.status() === "saving";
    return (
      <form onSubmit={async (submit) => {
        submit.preventDefault();
        if (busy() || !reason().trim() || sent()) return;
        setSent(await saving.run(() => reportMessage(view.roomId, eventId, reason().trim())));
      }}>
        <DialogHeader title={sent() ? "Report sent" : title} close={close} />
        <Show when={!sent()} fallback={
          <footer class="dialog-actions"><button type="button" class="button" onClick={close}>Done</button></footer>
        }>
          <div class="dialog-body report-body">
            <p class="dialog-preview">{preview}</p>
            <label class="field">
              Reason
              <textarea data-autofocus rows={3} required disabled={busy()} onInput={(input) => setReason(input.currentTarget.value)} />
            </label>
            <span>Your homeserver receives the event ID and your reason.</span>
            <Show when={saving.error()}>{(error) => <span role="alert">{error()}</span>}</Show>
          </div>
          <footer class="dialog-actions">
            <button type="button" class="button" onClick={close}>Cancel</button>
            <button type="submit" class="button primary" disabled={busy() || !reason().trim()}>
              <Flag size={16} />
              {busy() ? "Sending…" : "Send report"}
            </button>
          </footer>
        </Show>
      </form>
    );
  }, title);
}

function menuItems(view: View, event: TimelineEvent, link?: string): MenuItem[] {
  const content = latestContent(event, view.related);
  const pin = pinItem(view.roomId, event.id);
  const forward = () => showForward(
    view.roomId, event, latestContent(event, view.related), eventPreview(event, view.related),
    () => !!(view.byId().get(event.id)?.redacted || view.related.redacted[event.id]),
  );
  return [
    ...(link
      ? [
          { label: "Open link", icon: ExternalLink, action: () => void open(link, "_blank", "noopener,noreferrer") },
          { label: "Copy link address", icon: Link2, action: () => copy(link) },
        ]
      : []),
    { label: "Reply", icon: Reply, action: () => startReply(view, event) },
    ...(view.thread || threadOf(event)
      ? []
      : [{ label: "Reply in thread", icon: MessageSquare, action: () => startThread(view.roomId, event) }]),
    ...(isEditable(event) ? [{ label: "Edit", icon: Pencil, action: () => setEditing(event) }] : []),
    ...(view.related.edits[event.id]
      ? [{ label: "Edit history", icon: History, action: () => showEdits(view, event) }]
      : []),
    ...(forwardContent(event, content) ? [{ label: "Forward", icon: Forward, action: forward }] : []),
    { label: "Copy text", icon: Copy, action: () => copy(textOf(content)) },
    { label: "Copy message link", icon: Link, action: () => copy(eventLink(view.roomId, event.id)) },
    ...(pin ? [pin] : []),
    { label: "Mark unread", icon: EyeOff, action: () => view.markUnread(event.id) },
    ...(viewSource() ? [{ label: "View source", icon: Code, action: () => openSource(view.roomId, event.id) }] : []),
    ...(!isOwn(event) ? [{ label: "Report message", icon: Flag, action: () => showReport(view, event) }] : []),
    ...(deletable(view, event)
      ? [{ label: "Delete", icon: Trash2, danger: true, action: () => deleteSelected(view, event, true) }]
      : []),
  ];
}

function stepMessage(article: HTMLElement, view: View, step: 1 | -1) {
  const messages = [...(article.closest(".timeline")?.querySelectorAll<HTMLElement>(".message") ?? [])];
  const next = messages[messages.indexOf(article) + step];
  if (!next) return step > 0 && focusComposer(view);
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest" });
}

async function deleteSelected(view: View, event: TimelineEvent, ask: boolean) {
  const confirmed =
    !ask || (await confirmDelete({ title: "Delete message", preview: eventPreview(event, view.related), confirm: "Delete" }));
  if (confirmed && deletable(view, event)) redact(view.roomId, event.id);
}

function messageKey(view: View, event: TimelineEvent, key: KeyboardEvent & { currentTarget: HTMLElement }, actionable: boolean) {
  const article = key.currentTarget;
  const name = key.key === "+" ? "Plus" : keyName(key);
  const moves: Record<string, () => void> = {
    ArrowUp: () => stepMessage(article, view, -1),
    ArrowDown: () => stepMessage(article, view, 1),
    Escape: () => focusComposer(view),
  };
  const actions: Record<string, () => unknown> = {
    E: () => isEditable(event) && setEditing(event),
    R: () => startReply(view, event),
    T: () => !view.thread && !threadOf(event) && startThread(view.roomId, event),
    P: () => pinItem(view.roomId, event.id)?.action(),
    C: () => copy(textOf(latestContent(event, view.related))),
    Plus: () =>
      pickReaction(
        article.querySelector<HTMLElement>(".toolbar [aria-label='Add reaction']") ?? article,
        view.roomId,
        view.related,
        event.id,
      ),
    Delete: () => deletable(view, event) && deleteSelected(view, event, !key.shiftKey || !isOwn(event)),
    Backspace: () => deletable(view, event) && deleteSelected(view, event, !key.shiftKey || !isOwn(event)),
  };
  const run = moves[name ?? ""] ?? (actionable ? actions[name ?? ""] : undefined);
  if (!run) return;
  key.preventDefault();
  run();
}

type ToolProps = {
  label: string;
  danger?: boolean;
  onClick: (event: MouseEvent & { currentTarget: HTMLButtonElement }) => void;
  children: JSX.Element;
};

function ToolButton(props: ToolProps) {
  return (
    <button
      class="icon-button"
      classList={{ danger: props.danger }}
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

function Toolbar(props: { event: TimelineEvent }) {
  const view = useView();
  return (
    <div class="toolbar" role="toolbar" aria-label="Message actions">
      <For each={quickReactions()}>
        {(key) => (
          <button
            class="toolbar-emoji"
            type="button"
            title={`React with ${key}`}
            onClick={() => toggleReaction(view.roomId, view.related, props.event.id, key)}
          >
            <ReactionKey value={key} />
          </button>
        )}
      </For>
      <span class="toolbar-divider" />
      <ToolButton
        label="Add reaction"
        onClick={(event) => pickReaction(event.currentTarget, view.roomId, view.related, props.event.id)}
      >
        <SmilePlus size={18} />
      </ToolButton>
      <ToolButton label="Reply" onClick={() => startReply(view, props.event)}>
        <Reply size={18} />
      </ToolButton>
      <Show when={isEditable(props.event)}>
        <ToolButton label="Edit" onClick={() => setEditing(props.event)}>
          <Pencil size={17} />
        </ToolButton>
      </Show>
      <Show when={!view.thread && !threadOf(props.event)}>
        <ToolButton label="Reply in thread" onClick={() => startThread(view.roomId, props.event)}>
          <MessageSquare size={17} />
        </ToolButton>
      </Show>
      <Show
        when={shiftHeld() && isOwn(props.event) && deletable(view, props.event)}
        fallback={
          <ToolButton
            label="More"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              openMenu({ x: rect.right, y: rect.bottom + 4, items: menuItems(view, props.event) });
            }}
          >
            <Ellipsis size={18} />
          </ToolButton>
        }
      >
        <ToolButton label="Delete" danger onClick={() => redact(view.roomId, props.event.id)}>
          <Trash2 size={17} />
        </ToolButton>
      </Show>
    </div>
  );
}

function SheetReactions(props: { view: View; event: TimelineEvent }) {
  const react = (key: string) => {
    closeMenu();
    toggleReaction(props.view.roomId, props.view.related, props.event.id, key);
  };
  return (
    <div class="sheet-reactions">
      <For each={quickReactions()}>
        {(key) => (
          <button class="sheet-reaction" type="button" aria-label={`React with ${key}`} onClick={() => react(key)}>
            <ReactionKey value={key} />
          </button>
        )}
      </For>
      <button
        class="sheet-reaction"
        type="button"
        aria-label="Add reaction"
        onClick={(event) => {
          closeMenu();
          pickReaction(event.currentTarget, props.view.roomId, props.view.related, props.event.id);
        }}
      >
        <SmilePlus size={22} />
      </button>
    </div>
  );
}

function noticeText(event: TimelineEvent, name: string) {
  const content = event.content;
  if (event.type === "m.room.create") return `${name} created the room`;
  if (event.type === "m.room.name") return `${name} renamed the room to ${content.name ?? ""}`;
  if (event.type === "m.room.topic") return `${name} changed the topic`;
  if (event.type !== "m.room.member") return `${name} sent ${event.type}`;
  const target = content.displayname || localpart(event.stateKey ?? "");
  if (isProfileChange(event)) return profileText(event, target);
  switch (content.membership) {
    case "join":
      return `${target} joined`;
    case "invite":
      return `${name} invited ${target}`;
    case "ban":
      return `${name} banned ${target}`;
    case "leave":
      return event.sender === event.stateKey ? `${target} left` : `${name} removed ${target}`;
    case undefined:
      return `${name} sent ${event.type}`;
    default:
      return `${target} updated their membership`;
  }
}

function profileText(event: TimelineEvent, target: string) {
  const before = event.prev?.displayname || localpart(event.stateKey ?? "");
  if (event.content.displayname !== event.prev?.displayname) {
    if (!event.content.displayname) return `${before} removed their display name`;
    return event.prev?.displayname
      ? `${before} changed their name to ${target}`
      : `${before} set their name to ${target}`;
  }
  if (event.content.avatar_url !== event.prev?.avatar_url)
    return event.content.avatar_url ? `${target} changed their avatar` : `${target} removed their avatar`;
  return `${target} updated their profile`;
}

const names = (roomId: string, userIds: string[]) => {
  const unique = [...new Set(userIds)].map((id) => nameOf(roomId, id));
  return unique.length > 3
    ? listFormat.format([...unique.slice(0, 2), `${unique.length - 2} others`])
    : listFormat.format(unique);
};

function runSummary(roomId: string, events: TimelineEvent[]) {
  const target = (event: TimelineEvent) => event.stateKey ?? event.sender;
  const profiles = events.filter(isProfileChange);
  const members = events.filter((event) => event.type === "m.room.member" && !isProfileChange(event));
  const by = (membership: string) =>
    members.filter((event) => event.content.membership === membership).map(target);
  const left = members.filter(
    (event) => event.content.membership === "leave" && event.sender === event.stateKey,
  );
  const removed = members.filter(
    (event) => event.content.membership === "leave" && event.sender !== event.stateKey,
  );
  const changes = events.length - members.length - profiles.length;
  return [
    by("join").length ? `${names(roomId, by("join"))} joined` : "",
    by("invite").length
      ? `${names(roomId, by("invite"))} ${by("invite").length > 1 ? "were" : "was"} invited`
      : "",
    left.length ? `${names(roomId, left.map(target))} left` : "",
    removed.length
      ? `${names(roomId, removed.map(target))} ${removed.length > 1 ? "were" : "was"} removed`
      : "",
    by("ban").length ? `${names(roomId, by("ban"))} ${by("ban").length > 1 ? "were" : "was"} banned` : "",
    profiles.length ? `${names(roomId, profiles.map(target))} updated their profile` : "",
    changes ? `${changes} room ${changes > 1 ? "changes" : "change"}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

function Notice(props: { event: TimelineEvent; name: string }) {
  const view = useView();
  const run = () => view.runs().get(props.event.id);
  const notice = () => (
    <div class="notice-row" classList={{ nested: run() !== undefined }} data-id={props.event.id}>
      <span>{noticeText(props.event, props.name)}</span>
      <time title={fullTimeFormat().format(props.event.ts)}>{stamp(props.event.ts)}</time>
    </div>
  );
  return (
    <Show when={run()} fallback={notice()}>
      {(run) => (
        <>
          <Show when={run().start === props.event.id}>
            <button
              class="notice-summary"
              type="button"
              data-id={run().start}
              aria-expanded={view.expanded(run().start)}
              onClick={() => view.toggleRun(run().start)}
            >
              <ChevronRight size={14} class="notice-chevron" />
              <span>{runSummary(view.roomId, run().events)}</span>
              <time>{stamp(run().events.at(-1)!.ts)}</time>
            </button>
          </Show>
          <Show when={view.expanded(run().start)}>{notice()}</Show>
        </>
      )}
    </Show>
  );
}

function SendError(props: { event: TimelineEvent }) {
  const view = useView();
  const label = () => {
    const event = props.event;
    if (event.type === "m.room.redaction") return "Couldn’t delete";
    if (event.type === "m.reaction") return "Reaction not sent";
    if (threadOf(event) && !view.thread) return "Thread reply not sent";
    if (event.content["m.relates_to"]?.rel_type === "m.replace") return "Edit not sent";
    return "Not sent";
  };
  const detail = () => {
    const content = props.event.content;
    if (props.event.type === "m.reaction") return content["m.relates_to"]?.key;
    if (threadOf(props.event) && !view.thread) return content.body;
    return content["m.new_content"]?.body;
  };
  return (
    <div class="send-error" role="alert">
      <TriangleAlert size={14} />
      {label()}
      <button type="button" onClick={() => retrySend(props.event.txnId!)}>
        <RotateCw size={13} />
        Retry
      </button>
      <button type="button" onClick={() => discardSend(view.roomId, props.event.txnId!)}>
        <Trash2 size={13} />
        Discard
      </button>
      <Show when={detail()}>{(text) => <span>{String(text())}</span>}</Show>
    </div>
  );
}

export function Row(props: { event: TimelineEvent; previous?: TimelineEvent }) {
  const view = useView();
  const previous = createMemo(() => props.previous);
  const member = () => memberOf(view.roomId, props.event.sender);
  const name = () => member().name || localpart(props.event.sender);
  const reply = () => replyId(props.event);
  const actionable = () =>
    props.event.id.startsWith("$") && !props.event.redacted && !view.related.redacted[props.event.id];
  const newDay = createMemo(() => !previous() || !sameDay(previous()!.ts, props.event.ts));
  const head = createMemo(() => {
    const before = previous();
    return (
      density() === "irc" ||
      newDay() ||
      view.isDivider(props.event.id) ||
      !before ||
      reply() !== undefined ||
      !isMessage(before) ||
      before.id === view.thread ||
      before.sender !== props.event.sender ||
      props.event.ts - before.ts > groupMinutes() * 60000
    );
  });
  const profile = (event: MouseEvent & { currentTarget: HTMLElement }) =>
    event.shiftKey
      ? insertMention(props.event.sender, name())
      : openProfile(props.event.sender, event.currentTarget, view.roomId);
  const previewable = () =>
    !props.event.redacted &&
    !view.related.redacted[props.event.id] &&
    (state.rooms[view.roomId]?.encrypted ? encryptedUrlPreviews() : urlPreviews()) &&
    ["m.text", "m.notice", "m.emote"].includes(latestContent(props.event, view.related).msgtype);
  const role = () => roleOf(powerLevel(state.rooms[view.roomId], props.event.sender));
  const [swipe, setSwipe] = createSignal(0);
  let press: { x: number; y: number; link?: string; timer?: ReturnType<typeof setTimeout>; swiping?: boolean } | undefined;
  let held = false;
  const showActions = () => {
    press!.timer = undefined;
    held = true;
    navigator.vibrate?.(10);
    openSheet({
      label: "Message actions",
      head: () => <SheetReactions view={view} event={props.event} />,
      items: menuItems(view, props.event, press?.link),
    });
  };
  const settle = (article: HTMLElement) => {
    const from = swipe();
    clearTimeout(press?.timer);
    press = undefined;
    if (!from) return;
    const options = { duration: reduceMotion() ? 0 : 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };
    void article
      .animate([{ transform: `translateX(${from}px)` }, { transform: "none" }], options)
      .finished.then(() => setSwipe(0));
  };
  const mentioned = createMemo(() => {
    const userId = session()?.userId;
    const room = state.rooms[view.roomId];
    if (!userId || !room) return false;
    const { type, sender, content, stateKey } = props.event;
    return pushActions(state.pushRules, { type, sender, content, state_key: stateKey }, {
      roomId: room.id,
      userId,
      name: memberOf(room.id, userId).name ?? state.profile.name,
      members: room.joined,
      power: room.power,
    }).highlight;
  });

  return (
    <>
      <Show when={newDay()}>
        <div class="day">
          <span>{dayLabel(props.event.ts)}</span>
        </div>
      </Show>
      <Show when={view.isDivider(props.event.id)}>
        <div class="new-divider" role="separator">
          <span>New messages</span>
        </div>
      </Show>
      <Show when={isMessage(props.event)} fallback={<Notice event={props.event} name={name()} />}>
        <article
          class="message"
          tabIndex={-1}
          data-id={props.event.id}
          data-sender={name()}
          classList={{
            head: head(),
            mentioned: mentioned(),
            hovered: view.hovered(props.event.id),
            sending: props.event.status === "sending",
            failed: props.event.status === "failed",
          }}
          style={{ transform: swipe() ? `translateX(${swipe()}px)` : undefined }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
            messageKey(view, props.event, event, actionable());
          }}
          onClick={(event) => {
            if (!event.altKey || !actionable()) return;
            event.preventDefault();
            view.markUnread(props.event.id);
          }}
          onPointerDown={(event) => {
            if (event.pointerType !== "touch" || !event.isPrimary || !actionable()) return;
            if ((event.target as HTMLElement).closest("textarea, input")) return;
            press = {
              x: event.clientX,
              y: event.clientY,
              link: (event.target as HTMLElement).closest("a")?.href,
              timer: setTimeout(showActions, 450),
            };
          }}
          onPointerMove={(event) => {
            if (!press) return;
            const dx = event.clientX - press.x;
            const dy = event.clientY - press.y;
            if (!press.swiping) {
              if (Math.hypot(dx, dy) < 10) return;
              if (!press.timer || -dx < Math.abs(dy) * 1.5 || (phone() && press.x > innerWidth - edge))
                return settle(event.currentTarget);
              clearTimeout(press.timer);
              press.swiping = true;
            }
            const offset = Math.min(0, dx > -swipeReply ? dx : -swipeReply + (dx + swipeReply) / 4);
            if (offset <= -swipeReply && swipe() > -swipeReply) navigator.vibrate?.(10);
            setSwipe(offset);
          }}
          onPointerUp={(event) => {
            if (press?.swiping && swipe() <= -swipeReply) startReply(view, props.event);
            settle(event.currentTarget);
          }}
          onPointerCancel={(event) => settle(event.currentTarget)}
          onTouchEnd={(event) => {
            if (held) event.preventDefault();
            held = false;
          }}
          onContextMenu={(event) => {
            if (press) return event.preventDefault();
            if (!actionable() || getSelection()?.toString() || (event.target as HTMLElement).closest("a"))
              return;
            event.preventDefault();
            openMenu({ x: event.clientX, y: event.clientY, items: menuItems(view, props.event) });
          }}
        >
          <Show when={reply()}>
            {(id) => <ReplyPreview roomId={view.roomId} eventId={id()} onClick={() => view.jumpTo(id())} />}
          </Show>
          <Show
            when={head() && density() === "cozy"}
            fallback={
              <time class="gutter-time" title={fullTimeFormat().format(props.event.ts)}>
                {timeFormat().format(props.event.ts)}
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
                  <EmojiText text={name()} />
                </button>
                <Username userId={props.event.sender} name={name()} />
                <Show when={role()}>
                  <span class="role">{role()}</span>
                </Show>
                <time title={fullTimeFormat().format(props.event.ts)}>{stamp(props.event.ts)}</time>
              </header>
            </Show>
            <Body event={props.event} name={name()} />
            <Show when={previewable()}>
              <LinkPreviews text={textOf(latestContent(props.event, view.related))} />
            </Show>
            <Show when={actionable()}>
              <Reactions event={props.event} />
            </Show>
            <Show when={!view.thread}>
              <ThreadSummary event={props.event} />
            </Show>
            <Show when={props.event.status === "failed" && props.event.txnId}>
              <SendError event={props.event} />
            </Show>
            <For each={view.related.failures[props.event.id]}>
              {(failure) => <Show when={!view.thread || !threadOf(failure)}><SendError event={failure} /></Show>}
            </For>
          </div>
          <Show when={showReadReceipts()}>
            <ReadBy eventId={props.event.id} />
          </Show>
          <Show when={actionable() && view.hovered(props.event.id)}>
            <Toolbar event={props.event} />
          </Show>
          <Show when={swipe()}>
            <span
              class="swipe-reply"
              classList={{ ready: swipe() <= -swipeReply }}
              style={{ opacity: Math.min(1, -swipe() / swipeReply) }}
            >
              <Reply size={20} />
            </span>
          </Show>
        </article>
      </Show>
    </>
  );
}

const nobody: string[] = [];

function ThreadSummary(props: { event: TimelineEvent }) {
  const view = useView();
  const replies = () =>
    (view.related.threads[props.event.id] ?? nobody).flatMap((id) => view.byId().get(id) ?? []);
  const server = () => props.event.thread;
  const count = () => {
    const after = server()?.latest?.ts ?? 0;
    return (server()?.count ?? 0) + replies().filter((reply) => reply.ts > after).length;
  };
  const latest = () => {
    const local = replies().at(-1);
    const remote = server()?.latest;
    return local && local.ts >= (remote?.ts ?? 0) ? local : remote;
  };
  const people = () =>
    [...new Set([...replies().map((reply) => reply.sender), latest()?.sender ?? ""].filter(Boolean))].slice(
      -3,
    );
  return (
    <Show when={count()}>
      <button class="thread-summary" type="button" onClick={() => startThread(view.roomId, props.event)}>
        <span class="thread-people">
          <For each={people()}>
            {(id) => (
              <Avatar
                id={id}
                name={nameOf(view.roomId, id)}
                mxc={memberOf(view.roomId, id).avatar}
                size={20}
              />
            )}
          </For>
        </span>
        <strong>{count() === 1 ? "1 reply" : `${count()} replies`}</strong>
        <Show when={latest()}>
          {(reply) => (
            <>
              <span class="thread-latest">
                <b style={{ color: colorFor(reply().sender) }}>
                  <EmojiText text={nameOf(view.roomId, reply().sender)} />
                </b>{" "}
                {eventPreview(reply(), view.related)}
              </span>
              <time title={fullTimeFormat().format(reply().ts)}>{ago(reply().ts)}</time>
            </>
          )}
        </Show>
        <ChevronRight size={16} />
      </button>
    </Show>
  );
}

function ReadBy(props: { eventId: string }) {
  const view = useView();
  const userIds = () => view.readers[props.eventId] ?? nobody;
  const names = () => listFormat.format(userIds().map((id) => nameOf(view.roomId, id)));
  return (
    <Show when={userIds().length}>
      <button
        class="read-by"
        type="button"
        aria-label={`Seen by ${names()}`}
        onClick={(event) =>
          setSeenBy({ roomId: view.roomId, userIds: userIds(), anchor: event.currentTarget })
        }
      >
        <For each={userIds().slice(0, 3)}>
          {(id) => (
            <Avatar id={id} name={nameOf(view.roomId, id)} mxc={memberOf(view.roomId, id).avatar} size={16} />
          )}
        </For>
        <Show when={userIds().length > 3}>
          <span class="read-more">+{userIds().length - 3}</span>
        </Show>
      </button>
    </Show>
  );
}

const [seenBy, setSeenBy] = createSignal<{ roomId: string; userIds: string[]; anchor: HTMLElement }>();

export function SeenByPopover() {
  const close = () => setSeenBy(undefined);
  const onPointer = (event: PointerEvent) => {
    const current = seenBy();
    if (current && !(event.target as HTMLElement).closest(".seen-by, .read-by")) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !seenBy()) return;
    event.stopPropagation();
    close();
  };
  addEventListener("pointerdown", onPointer, true);
  addEventListener("keydown", onKey, true);
  addEventListener("scroll", close, true);
  onCleanup(() => {
    removeEventListener("pointerdown", onPointer, true);
    removeEventListener("keydown", onKey, true);
    removeEventListener("scroll", close, true);
  });
  return (
    <Show when={seenBy()}>
      {(current) => {
        onCleanup(closeOnBack(close));
        onCleanup(closeOnNavigate(close));
        const rect = current().anchor.getBoundingClientRect();
        return (
          <Portal>
            <div
              class="seen-by"
              role="dialog"
              aria-label="Seen by"
              style={{ bottom: `${innerHeight - rect.top + 6}px`, right: `${innerWidth - rect.right}px` }}
            >
              <h3>Seen by</h3>
              <For each={current().userIds}>
                {(id) => (
                  <div class="seen-by-row">
                    <Avatar
                      id={id}
                      name={nameOf(current().roomId, id)}
                      mxc={memberOf(current().roomId, id).avatar}
                      size={24}
                    />
                    <span class="seen-by-name">{nameOf(current().roomId, id)}</span>
                    <time>{timeFormat().format(state.receipts[current().roomId]?.[id]?.ts ?? 0)}</time>
                  </div>
                )}
              </For>
            </div>
          </Portal>
        );
      }}
    </Show>
  );
}

const rowKey = (event: TimelineEvent) => event.txnId ?? event.id;

type Slot = { event: TimelineEvent; previous?: TimelineEvent };

const sameSlot = (a: Slot, b: Slot) => a.event === b.event && a.previous === b.previous;

export function Rows(props: {
  events: TimelineEvent[];
  from?: number;
  children?: (index: Accessor<number>) => JSX.Element;
}) {
  const keys = createMemo(() => props.events.slice(props.from ?? 0).map(rowKey));
  const slots = new Map<string, Setter<Slot>>();
  const slotAt = (index: number): Slot => ({ event: props.events[index]!, previous: props.events[index - 1] });
  createComputed(() => {
    for (let index = props.from ?? 0; index < props.events.length; index++)
      slots.get(rowKey(props.events[index]!))?.(slotAt(index));
  });
  return (
    <For each={keys()}>
      {(key, index) => {
        const [slot, setSlot] = createSignal(slotAt(index() + (props.from ?? 0)), { equals: sameSlot });
        slots.set(key, setSlot);
        onCleanup(() => slots.delete(key));
        return (
          <>
            <Row event={slot().event} previous={slot().previous} />
            {props.children?.(index)}
          </>
        );
      }}
    </For>
  );
}
