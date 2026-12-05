import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { File as FileIcon, Pencil, Plus, Reply, SendHorizontal, Smile, Upload, X } from "lucide-solid";
import { Avatar } from "./Avatar";
import { editing, replyTo, setEditing, setReplyTo } from "./compose";
import { loadEmojis, remember, type Picked } from "./emoji";
import { CustomEmoji, openEmojiPicker, preloadEmojis } from "./EmojiPicker";
import { toHtml } from "./markdown";
import { loadMembers, memberOf, sendMessage, state, uploadFile } from "./matrix/client";
import { session } from "./matrix/session";
import type { TimelineEvent } from "./matrix/types";
import {
  emojis,
  emoteMention,
  findTrigger,
  members,
  rooms,
  userMention,
  type Mention,
  type Suggestion,
  type Trigger,
} from "./suggest";
import "./Composer.css";

type Attachment = { id: number; file: File; preview?: string };
type Draft = { text: string; mentions: Mention[] };

const draftKey = (roomId: string) => `mattress.draft.${roomId}`;

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

const loadDraft = (roomId: string): Draft => {
  try {
    return { text: "", mentions: [], ...JSON.parse(localStorage.getItem(draftKey(roomId)) ?? "{}") };
  } catch {
    return { text: "", mentions: [] };
  }
};

const saveDraft = (roomId: string, draft: Draft) =>
  draft.text.trim()
    ? localStorage.setItem(draftKey(roomId), JSON.stringify(draft))
    : localStorage.removeItem(draftKey(roomId));

const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const editable = new Set(["m.text", "m.emote", "m.notice"]);

const latestContent = (events: TimelineEvent[], event: TimelineEvent) =>
  events.findLast(
    (edit) =>
      edit.sender === event.sender &&
      edit.content["m.relates_to"]?.rel_type === "m.replace" &&
      edit.content["m.relates_to"]?.event_id === event.id,
  )?.content["m.new_content"] ?? event.content;

const mentionsFrom = (content: Record<string, any>): Mention[] =>
  [...String(content.formatted_body ?? "").matchAll(/<a href="https:\/\/matrix\.to\/#\/([^"]+)">([^<]+)<\/a>/g)]
    .map(([html, target, label]) => {
      const text = target!.startsWith("@") ? `@${label}` : `#${label!.replace(/^#/, "").split(":")[0]}`;
      return { text, html: html!, userId: target!.startsWith("@") ? target : undefined };
    })
    .filter((mention) => String(content.body ?? "").includes(mention.text));

const snippet = (event: TimelineEvent) =>
  event.content.msgtype === "m.image" ? "Image" : String(event.content.body ?? "").replace(/^(> .*\n)+\n?/, "");

let insertTarget: ((text: string, mention?: Mention) => void) | undefined;

export const insertMention = (userId: string, name: string) => {
  const mention = userMention(userId, name);
  insertTarget?.(`${mention.text} `, mention);
};

export function Composer(props: { roomId: string; name: string }) {
  let input!: HTMLTextAreaElement;
  let picker!: HTMLInputElement;
  const initial = loadDraft(props.roomId);
  const [text, setText] = createSignal(initial.text);
  const [mentions, setMentions] = createSignal<Mention[]>(initial.mentions);
  const [files, setFiles] = createSignal<Attachment[]>([]);
  const [trigger, setTrigger] = createSignal<Trigger>();
  const [selected, setSelected] = createSignal(0);
  const [dismissed, setDismissed] = createSignal<number>();
  const [dragging, setDragging] = createSignal(false);
  let nextId = 0;
  let saved: Draft | undefined;

  const suggestions = createMemo<Suggestion[]>(() => {
    const current = trigger();
    if (!current || dismissed() === current.start) return [];
    if (current.char === "@") return members(props.roomId, current.query);
    if (current.char === "#") return rooms(current.query);
    return emojis(props.roomId, current.query);
  });

  const resize = () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  };

  const update = (value: string, caret = value.length) => {
    input.value = value;
    input.setSelectionRange(caret, caret);
    sync();
  };

  const sync = () => {
    setText(input.value);
    resize();
    const found = findTrigger(input.value, input.selectionStart);
    setTrigger(found);
    if (found?.char === "@") loadMembers(props.roomId);
    if (found?.char === ":") void loadEmojis();
    if (!editing()) saveDraft(props.roomId, { text: input.value, mentions: mentions() });
  };

  createEffect(on(suggestions, () => setSelected(0)));

  const addMention = (mention: Mention) =>
    setMentions((list) => [...list.filter((existing) => existing.text !== mention.text), mention]);

  const pick = (suggestion: Suggestion) => {
    const current = trigger();
    if (!current) return;
    const before = input.value.slice(0, current.start);
    const after = input.value.slice(current.end).replace(/^ /, "");
    if (suggestion.mention) addMention(suggestion.mention);
    if (suggestion.picked) remember(suggestion.picked);
    update(`${before}${suggestion.insert} ${after}`, before.length + suggestion.insert.length + 1);
  };

  const insertText = (value: string, mention?: Mention) => {
    if (mention) addMention(mention);
    const { selectionStart: start, selectionEnd: end } = input;
    update(input.value.slice(0, start) + value + input.value.slice(end), start + value.length);
    input.focus();
  };

  const insertPicked = (picked: Picked) =>
    picked.kind === "unicode"
      ? insertText(picked.unicode)
      : insertText(`:${picked.shortcode}:`, emoteMention(picked.url, picked.shortcode));

  const addFiles = (list: Iterable<File>) => {
    const added = [...list].map((file) => ({
      id: nextId++,
      file,
      preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
    }));
    if (added.length) setFiles((current) => [...current, ...added]);
    input.focus();
  };

  const removeFile = (id: number) => {
    const file = files().find((attachment) => attachment.id === id);
    if (file?.preview) URL.revokeObjectURL(file.preview);
    setFiles((current) => current.filter((attachment) => attachment.id !== id));
  };

  const formatted = (body: string) => {
    const used = mentions().filter((mention) => body.includes(mention.text));
    const html = toHtml(body, used);
    const userIds = used.flatMap((mention) => (mention.userId ? [mention.userId] : []));
    return {
      content: {
        msgtype: "m.text",
        body,
        ...(html ? { format: "org.matrix.custom.html", formatted_body: html } : {}),
      },
      userIds,
      room: used.some((mention) => mention.room),
    };
  };

  const mentionField = (userIds: string[], room: boolean) => ({
    "m.mentions": { ...(userIds.length ? { user_ids: [...new Set(userIds)] } : {}), ...(room ? { room: true } : {}) },
  });

  const reset = () => {
    setMentions([]);
    setReplyTo(undefined);
    update("");
  };

  const sendEdit = (event: TimelineEvent, body: string) => {
    const { content, userIds, room } = formatted(body);
    const previous = latestContent(state.timelines[props.roomId]?.events ?? [], event);
    if (body !== previous.body || content.formatted_body !== previous.formatted_body) {
      const newContent = { ...content, msgtype: event.content.msgtype, ...mentionField(userIds, room) };
      sendMessage(props.roomId, {
        ...newContent,
        body: `* ${content.body}`,
        ...(content.formatted_body ? { formatted_body: `* ${content.formatted_body}` } : {}),
        "m.new_content": newContent,
        "m.relates_to": { rel_type: "m.replace", event_id: event.id },
      });
    }
    setEditing(undefined);
  };

  const send = () => {
    const body = input.value.trim();
    const edit = editing();
    if (edit) return body ? sendEdit(edit, body) : setEditing(undefined);
    if (!body && !files().length) return;
    const reply = replyTo();
    const relation = reply ? { "m.relates_to": { "m.in_reply_to": { event_id: reply.id } } } : {};
    const replyUser = reply && reply.sender !== session()?.userId ? [reply.sender] : [];
    if (body) {
      const { content, userIds, room } = formatted(body);
      sendMessage(props.roomId, { ...content, ...relation, ...mentionField([...userIds, ...replyUser], room) });
    }
    for (const [index, attachment] of files().entries()) {
      const first = !body && index === 0;
      uploadFile(props.roomId, attachment.file, first ? { ...relation, ...mentionField(replyUser, false) } : {});
      if (attachment.preview) URL.revokeObjectURL(attachment.preview);
    }
    setFiles([]);
    reset();
  };

  const startEdit = () => {
    const events = state.timelines[props.roomId]?.events ?? [];
    const me = session()?.userId;
    const last = events.findLast(
      (event) =>
        event.sender === me &&
        event.type === "m.room.message" &&
        !event.redacted &&
        !event.status &&
        editable.has(event.content.msgtype) &&
        event.content["m.relates_to"]?.rel_type !== "m.replace",
    );
    if (!last) return false;
    setEditing(last);
    return true;
  };

  createEffect(
    on(
      editing,
      (event, previous) => {
        if (event) {
          if (!previous) saved = { text: input.value, mentions: mentions() };
          const content = latestContent(state.timelines[props.roomId]?.events ?? [], event);
          setReplyTo(undefined);
          setMentions(mentionsFrom(content));
          update(String(content.body ?? ""));
          input.focus();
        } else if (previous) {
          setMentions(saved?.mentions ?? []);
          update(saved?.text ?? "");
        }
      },
      { defer: true },
    ),
  );

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    const list = suggestions();
    if (list.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setSelected((index) => (index + step + list.length) % list.length);
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        pick(list[selected()]!);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(trigger()?.start);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    } else if (event.key === "ArrowUp" && !input.value && !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (startEdit()) event.preventDefault();
    } else if (event.key === "Escape" && editing()) {
      event.preventDefault();
      setEditing(undefined);
    } else if (event.key === "Escape" && replyTo()) {
      event.preventDefault();
      setReplyTo(undefined);
    }
  };

  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

  const onDragOver = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    setDragging(true);
  };
  const onDragLeave = (event: DragEvent) => {
    if (!event.relatedTarget) setDragging(false);
  };
  const onDrop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer!.files);
  };

  onMount(() => {
    insertTarget = insertText;
    resize();
    requestIdleCallback(preloadEmojis);
    if (matchMedia("(pointer: fine)").matches) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
    addEventListener("dragover", onDragOver);
    addEventListener("dragleave", onDragLeave);
    addEventListener("drop", onDrop);
  });

  createEffect(on(replyTo, (reply) => reply && input.focus(), { defer: true }));

  onCleanup(() => {
    insertTarget = undefined;
    removeEventListener("dragover", onDragOver);
    removeEventListener("dragleave", onDragLeave);
    removeEventListener("drop", onDrop);
    for (const attachment of files()) if (attachment.preview) URL.revokeObjectURL(attachment.preview);
    setReplyTo(undefined);
    setEditing(undefined);
  });

  const senderName = (event: TimelineEvent) =>
    memberOf(props.roomId, event.sender).name || localpart(event.sender);

  return (
    <form
      class="composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div class="composer-box" classList={{ editing: !!editing() }}>
        <Show when={suggestions().length}>
          <div class="suggestions" role="listbox" aria-label="Suggestions">
            <For each={suggestions()}>
              {(suggestion, index) => (
                <button
                  type="button"
                  class="suggestion"
                  classList={{ active: index() === selected() }}
                  role="option"
                  aria-selected={index() === selected()}
                  tabIndex={-1}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    pick(suggestion);
                  }}
                  onPointerMove={() => setSelected(index())}
                >
                  <Show when={suggestion.avatar}>
                    {(avatar) => <Avatar {...avatar()} size={24} />}
                  </Show>
                  <Show when={suggestion.emoji}>
                    <span class="suggestion-emoji">{suggestion.emoji}</span>
                  </Show>
                  <Show when={suggestion.emote}>
                    {(url) => <CustomEmoji url={url()} label={suggestion.label} size={24} />}
                  </Show>
                  <span class="suggestion-label">{suggestion.label}</span>
                  <span class="suggestion-detail">{suggestion.detail}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
        <Show when={editing() ?? replyTo()}>
          {(event) => (
            <div class="composer-context">
              <Show when={editing()} fallback={<Reply size={16} />}>
                <Pencil size={15} />
              </Show>
              <span class="composer-context-text">
                <Show
                  when={editing()}
                  fallback={
                    <span>
                      Replying to <b>{senderName(event())}</b>
                    </span>
                  }
                >
                  Editing message
                </Show>
                <Show when={!editing()}>
                  <span class="composer-context-snippet">{snippet(event())}</span>
                </Show>
              </span>
              <kbd>Esc</kbd>
              <button
                type="button"
                class="icon-button small"
                aria-label={editing() ? "Cancel edit" : "Cancel reply"}
                title={editing() ? "Cancel edit" : "Cancel reply"}
                onClick={() => (editing() ? setEditing(undefined) : setReplyTo(undefined))}
              >
                <X size={16} />
              </button>
            </div>
          )}
        </Show>
        <Show when={files().length}>
          <div class="attachments">
            <For each={files()}>
              {(attachment) => (
                <div class="attachment" title={attachment.file.name}>
                  <Show
                    when={attachment.preview}
                    fallback={
                      <div class="attachment-file">
                        <FileIcon size={28} />
                      </div>
                    }
                  >
                    {(src) => <img src={src()} alt="" />}
                  </Show>
                  <span class="attachment-name">{attachment.file.name}</span>
                  <span class="attachment-size">{fileSize(attachment.file.size)}</span>
                  <button
                    type="button"
                    class="attachment-remove"
                    aria-label={`Remove ${attachment.file.name}`}
                    title="Remove"
                    onClick={() => removeFile(attachment.id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </For>
          </div>
        </Show>
        <div class="composer-row">
          <button
            type="button"
            class="icon-button"
            aria-label="Upload files"
            title="Upload files"
            onClick={() => picker.click()}
          >
            <Plus size={20} />
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              addFiles(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
            }}
          />
          <textarea
            ref={input}
            rows={1}
            value={initial.text}
            placeholder={`Message ${props.name}`}
            aria-label={`Message ${props.name}`}
            aria-autocomplete="list"
            onInput={sync}
            onClick={sync}
            onKeyUp={(event) => ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) && sync()}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const pasted = event.clipboardData?.files;
              if (!pasted?.length) return;
              event.preventDefault();
              addFiles(pasted);
            }}
          />
          <button
            type="button"
            class="icon-button"
            aria-label="Emoji"
            title="Emoji"
            onClick={(event) => openEmojiPicker({ anchor: event.currentTarget, roomId: props.roomId, onPick: insertPicked })}
          >
            <Smile size={20} />
          </button>
          <Show when={text().trim() || files().length}>
            <button type="submit" class="icon-button send" aria-label="Send" title="Send">
              <SendHorizontal size={20} />
            </button>
          </Show>
        </div>
      </div>
      <Show when={dragging()}>
        <div class="drop-zone">
          <div class="drop-zone-card">
            <Upload size={32} />
            <span>Upload to {props.name}</span>
          </div>
        </div>
      </Show>
    </form>
  );
}
