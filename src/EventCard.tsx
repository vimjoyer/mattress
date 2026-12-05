import { For, Show } from "solid-js";
import { Code, CornerDownRight, Link, Lock } from "lucide-solid";
import { Avatar } from "./Avatar";
import { colorFor } from "./colors";
import { openSource } from "./Devtools";
import { memberOf, state } from "./matrix/client";
import type { TimelineEvent } from "./matrix/types";
import { openMenu } from "./menu";
import { viewSource } from "./settings";
import { jumpToEvent } from "./Timeline";

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

const stripReplyFallback = (body: string) =>
  body.startsWith("> ") ? body.replace(/^(> .*\n)+\n?/, "") : body;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const when = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Highlighted(props: { text: string; terms: string[] }) {
  const parts = () => {
    const terms = props.terms.filter(Boolean).map(escape);
    return terms.length ? props.text.split(new RegExp(`(${terms.join("|")})`, "gi")) : [props.text];
  };
  return <For each={parts()}>{(part, index) => (index() % 2 ? <mark>{part}</mark> : part)}</For>;
}

export function EventCard(props: { roomId: string; event: TimelineEvent; unread?: boolean; terms?: string[] }) {
  const room = () => state.rooms[props.roomId];
  const member = () => memberOf(props.roomId, props.event.sender);
  const name = () => member().name || localpart(props.event.sender);

  return (
    <button
      class="event-card"
      classList={{ unread: props.unread }}
      onClick={() => jumpToEvent(props.roomId, props.event.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        openMenu({
          x: event.clientX,
          y: event.clientY,
          items: [
            { label: "Jump to message", icon: CornerDownRight, action: () => jumpToEvent(props.roomId, props.event.id) },
            {
              label: "Copy link",
              icon: Link,
              action: () =>
                void navigator.clipboard.writeText(`https://matrix.to/#/${props.roomId}/${props.event.id}`),
            },
            ...(viewSource() ? [{ label: "View source", icon: Code, action: () => openSource(props.roomId, props.event.id) }] : []),
          ],
        });
      }}
    >
      <span class="event-card-room">
        <Avatar
          id={room()?.dmUser ?? props.roomId}
          name={room()?.name ?? "?"}
          mxc={room()?.avatar}
          size={18}
          square={!room()?.dm}
        />
        <span>{room()?.name ?? props.roomId}</span>
        <time>{when.format(props.event.ts)}</time>
      </span>
      <span class="event-card-message">
        <Avatar id={props.event.sender} name={name()} mxc={member().avatar} size={36} />
        <span class="event-card-main">
          <span class="sender" style={{ color: colorFor(props.event.sender) }}>
            {name()}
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
              <Highlighted text={stripReplyFallback(String(props.event.content.body ?? ""))} terms={props.terms ?? []} />
            </span>
          </Show>
        </span>
      </span>
    </button>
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
