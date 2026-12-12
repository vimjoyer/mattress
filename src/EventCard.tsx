import { createMemo, For, Show, type JSX } from "solid-js";
import { Code, CornerDownRight, Link, Lock, Reply } from "lucide-solid";
import { Avatar } from "./Avatar";
import { colorFor } from "./colors";
import { eventLink } from "./complete";
import { setReplyTo, setThreadRoot } from "./compose";
import { openSource } from "./Devtools";
import { memberOf, roomRelations, state } from "./matrix/client";
import { latestContent } from "./matrix/relations";
import type { TimelineEvent } from "./matrix/types";
import { openMenu } from "./menu";
import { ReplyPreview, threadOf } from "./Message";
import { viewSource } from "./settings";
import { jumpToEvent } from "./Timeline";

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const when = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Highlighted(props: { text: string; terms: string[] }) {
  const parts = () => {
    const terms = props.terms.filter(Boolean).map(escape);
    return terms.length ? props.text.split(new RegExp(`(${terms.join("|")})`, "gi")) : [props.text];
  };
  return <For each={parts()}>{(part, index) => (index() % 2 ? <mark>{part}</mark> : part)}</For>;
}

export function EventCard(props: {
  roomId: string;
  event: TimelineEvent;
  unread?: boolean;
  terms?: string[];
  tag?: JSX.Element;
  quote?: string;
}) {
  const room = () => state.rooms[props.roomId];
  const member = () => memberOf(props.roomId, props.event.sender);
  const name = () => member().name || localpart(props.event.sender);
  const preview = createMemo(() => {
    const related = roomRelations(props.roomId, props.event);
    if (props.event.redacted || related.redacted[props.event.id]) return "Message deleted";
    const body = String(latestContent(props.event, related).body ?? "");
    return body.startsWith("> ") ? body.replace(/^(> .*\n)+\n?/, "") : body;
  });
  const open = (reply?: TimelineEvent) => {
    const root = threadOf(props.event);
    if (root) setThreadRoot({ roomId: props.roomId, eventId: root, reply, highlight: props.event.id });
    else {
      setThreadRoot(undefined);
      if (reply) setReplyTo(reply);
    }
    jumpToEvent(props.roomId, root ?? props.event.id);
  };
  const jump = () => open();
  const reply = () => open(props.event);

  return (
    <article
      class="event-card"
      classList={{ unread: props.unread, read: props.unread === false }}
      tabIndex={0}
      onClick={(event) => !(event.target as Element).closest("button") && jump()}
      onKeyDown={(event) => {
        if ((event.key !== "Enter" && event.key !== " ") || event.target !== event.currentTarget) return;
        event.preventDefault();
        jump();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        openMenu({
          x: event.clientX,
          y: event.clientY,
          items: [
            { label: "Jump to message", icon: CornerDownRight, action: jump },
            { label: "Reply", icon: Reply, action: reply },
            {
              label: "Copy link",
              icon: Link,
              action: () => void navigator.clipboard.writeText(eventLink(props.roomId, props.event.id)),
            },
            ...(viewSource() ? [{ label: "View source", icon: Code, action: () => openSource(props.roomId, props.event.id) }] : []),
          ],
        });
      }}
    >
      <div class="toolbar event-card-tools" role="toolbar" aria-label="Message actions">
        <button class="icon-button" type="button" aria-label="Reply" title="Reply" onClick={reply}>
          <Reply size={18} />
        </button>
      </div>
      <span class="event-card-room">
        <Avatar
          id={room()?.dmUser ?? props.roomId}
          name={room()?.name ?? "?"}
          mxc={room()?.avatar}
          size={18}
          square={!room()?.dm}
        />
        <span>{room()?.name ?? props.roomId}</span>
        {props.tag}
        <Show when={props.unread}>
          <span class="event-card-dot" />
        </Show>
      </span>
      <span class="event-card-message">
        <Show when={props.quote}>
          {(id) => <ReplyPreview roomId={props.roomId} eventId={id()} onClick={() => jumpToEvent(props.roomId, id())} />}
        </Show>
        <Avatar id={props.event.sender} name={name()} mxc={member().avatar} size={36} />
        <span class="event-card-main">
          <span class="event-card-head">
            <span class="sender" style={{ color: colorFor(props.event.sender) }}>
              {name()}
            </span>
            <time>{when.format(props.event.ts)}</time>
          </span>
          <Show
            when={props.event.type !== "m.room.encrypted"}
            fallback={
              <span class="body muted">
                <Lock size={14} />
                Encrypted message
              </span>
            }
          >
            <span class="body">
              <Highlighted text={preview()} terms={props.terms ?? []} />
            </span>
          </Show>
        </span>
      </span>
    </article>
  );
}

export function EventCardSkeleton() {
  return (
    <div class="event-card skeleton" aria-hidden="true">
      <span class="event-card-room">
        <span class="skeleton-line" style={{ width: "6rem" }} />
      </span>
      <span class="event-card-message">
        <span class="skeleton-avatar" style={{ width: "36px", height: "36px", "border-radius": "50%" }} />
        <span class="event-card-main">
          <span class="skeleton-line" style={{ width: "5rem" }} />
          <span class="skeleton-line" style={{ width: "70%" }} />
        </span>
      </span>
    </div>
  );
}
