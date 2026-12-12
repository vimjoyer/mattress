import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { Check, EyeOff, File as FileIcon, Plus, Reply, SendHorizontal, Smile, TriangleAlert, Upload, X } from "lucide-solid";
import { findCommand, type SendOptions } from "./commands";
import { editPreview, replyTo, setEditing, setEditPreview, setReplyTo } from "./compose";
import { emoteMention, userMention, type Mention } from "./complete";
import { confirmDelete } from "./dialog";
import { Editor, touch, type EditorHandle } from "./Editor";
import type { Picked } from "./emoji";
import { openEmojiPicker, preloadEmojis, type PickerMode } from "./EmojiPicker";
import { toHtml } from "./markdown";
import { composing, memberOf, redact, roomRelations, sendMessage, state, uploadFile } from "./matrix/client";
import { latestContent as editedContent } from "./matrix/relations";
import { session } from "./matrix/session";
import type { TimelineEvent } from "./matrix/types";
import { roomId as currentRoom } from "./nav";
import { applySed, isSed } from "./sed";
import { outgoingText } from "./settings";
import "./Composer.css";

type Attachment = { id: number; file: File; preview?: string; spoiler: boolean };
type Draft = { text: string; mentions: Mention[] };

const draftPrefix = (userId: string) => `mattress.draft.${userId}.`;

const draftKey = (roomId: string) => `${draftPrefix(session()?.userId ?? "")}${roomId}`;

const forgetDraftsWith = (prefix: string) =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .forEach((key) => localStorage.removeItem(key));

export const forgetDrafts = (userId: string) => forgetDraftsWith(draftPrefix(userId));

forgetDraftsWith("mattress.draft.!");

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

export const loadDraft = (roomId: string): Draft => {
  try {
    return { text: "", mentions: [], ...JSON.parse(localStorage.getItem(draftKey(roomId)) ?? "{}") };
  } catch {
    return { text: "", mentions: [] };
  }
};

export const saveDraft = (roomId: string, draft: Draft) =>
  draft.text.trim() && !isSed(draft.text)
    ? localStorage.setItem(draftKey(roomId), JSON.stringify(draft))
    : localStorage.removeItem(draftKey(roomId));

const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const editable = new Set(["m.text", "m.emote", "m.notice"]);

const latestContent = (roomId: string, event: TimelineEvent): Record<string, any> =>
  editedContent(event, roomRelations(roomId, event));

const linkPattern = /<a href="https:\/\/matrix\.to\/#\/([^"]+)">([^<]+)<\/a>/g;
const emotePattern = /<img data-mx-emoticon src="([^"]+)" alt=":([^":]+):"[^>]*>/g;

function mentionsFrom(content: Record<string, any>): Mention[] {
  const html = String(content.formatted_body ?? "");
  const links = [...html.matchAll(linkPattern)].map(([link, target, label]) => {
    const user = target!.startsWith("@");
    const text = user ? `@${label}` : `#${label!.replace(/^#/, "").split(":")[0]}`;
    return { text, html: link!, userId: user ? target : undefined };
  });
  const emotes = [...html.matchAll(emotePattern)].map(([, url, shortcode]) => emoteMention(url!, shortcode!));
  return [...links, ...emotes].filter((mention) => String(content.body ?? "").includes(mention.text));
}

const editableInRoom = (event: TimelineEvent) =>
  event.sender === session()?.userId &&
  event.type === "m.room.message" &&
  !event.redacted &&
  !event.status &&
  editable.has(event.content.msgtype) &&
  !["m.replace", "m.thread"].includes(event.content["m.relates_to"]?.rel_type);

const lastOwnMessage = (roomId: string) =>
  state.timelines[roomId]?.events.findLast((event) => editableInRoom(event) && !roomRelations(roomId, event).redacted[event.id]);

function snippet(roomId: string, event: TimelineEvent) {
  const related = roomRelations(roomId, event);
  if (event.redacted || related.redacted[event.id]) return "Message deleted";
  const content = editedContent(event, related);
  return content.msgtype === "m.image" ? "Image" : String(content.body ?? "").replace(/^(> .*\n)+\n?/, "");
}

export const mentionField = (mentions: Mention[], extra: string[] = []) => {
  const userIds = [...new Set([...mentions.flatMap((mention) => (mention.userId ? [mention.userId] : [])), ...extra])];
  return {
    "m.mentions": {
      ...(userIds.length ? { user_ids: userIds } : {}),
      ...(mentions.some((mention) => mention.room) ? { room: true } : {}),
    },
  };
};

function replyFields(reply: TimelineEvent | undefined, mentions: Mention[]) {
  const relation = reply ? { "m.relates_to": { "m.in_reply_to": { event_id: reply.id } } } : {};
  const users = reply && reply.sender !== session()?.userId ? [reply.sender] : [];
  return { ...relation, ...mentionField(mentions, users) };
}

let previousContent: Promise<unknown> = Promise.resolve();

export function messageContent(text: string, mentions: Mention[], options: SendOptions = {}) {
  const body = options.html === undefined ? outgoingText(text) : text;
  const used = mentions.filter((mention) => body.includes(mention.text));
  const html = options.html ?? (options.markdown === false ? undefined : toHtml(body, used));
  const content = Promise.all([html, previousContent]).then(([html]) => ({
    content: {
      msgtype: options.msgtype ?? "m.text",
      body,
      ...(html ? { format: "org.matrix.custom.html", formatted_body: html } : {}),
    },
    used,
  }));
  previousContent = content.catch(() => {});
  return content;
}

async function sendEdit(roomId: string, event: TimelineEvent, body: string, mentions: Mention[]) {
  const previous = latestContent(roomId, event);
  const { content, used } = await messageContent(body, mentions, { msgtype: event.content.msgtype });
  if (content.body === previous.body && content.formatted_body === previous.formatted_body) return;
  const newContent = { ...content, ...mentionField(used) };
  sendMessage(roomId, {
    ...newContent,
    body: `* ${content.body}`,
    ...(content.formatted_body ? { formatted_body: `* ${content.formatted_body}` } : {}),
    "m.new_content": newContent,
    "m.relates_to": { rel_type: "m.replace", event_id: event.id },
  });
}

async function deleteMessage(roomId: string, event: TimelineEvent) {
  const confirmed = await confirmDelete({
    title: "Delete message",
    preview: snippet(roomId, event),
    confirm: "Delete",
  });
  if (!confirmed) return false;
  redact(roomId, event.id);
  return true;
}

let insertTarget: EditorHandle | undefined;
let pickerTarget: ((mode: PickerMode) => void) | undefined;

export const openComposerPicker = (mode: PickerMode) => pickerTarget?.(mode);

export const insertMention = (userId: string, name: string) => {
  const mention = userMention(userId, name);
  insertTarget?.insert(`${mention.text} `, mention);
  insertTarget?.focus();
};

export function InlineEditor(props: { event: TimelineEvent }) {
  const roomId = currentRoom()!;
  const content = latestContent(roomId, props.event);
  let handle: EditorHandle | undefined;

  const save = async (text: string, mentions: Mention[]) => {
    const body = text.trim();
    if (!body) {
      if (await deleteMessage(roomId, props.event)) setEditing(undefined);
      else handle?.focus();
      return;
    }
    setEditing(undefined);
    await sendEdit(roomId, props.event, body, mentions);
  };

  const saveCurrent = () => void save(handle?.text() ?? "", handle?.mentions() ?? []);

  onCleanup(() => touch() || insertTarget?.focus());

  return (
    <div class="inline-editor">
      <div class="inline-editor-box">
        <Editor
          roomId={roomId}
          label="Edit message"
          placeholder="Edit message"
          autofocus
          float
          initial={{ text: String(content.body ?? ""), mentions: mentionsFrom(content) }}
          ref={(value) => (handle = value)}
          onSubmit={(text, mentions) => void save(text, mentions)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return false;
            event.preventDefault();
            setEditing(undefined);
            return true;
          }}
        />
      </div>
      <Show
        when={touch()}
        fallback={
          <p class="inline-editor-hint">
            <button type="button" onClick={() => setEditing(undefined)}>
              Esc
            </button>{" "}
            to cancel,{" "}
            <button type="button" onClick={saveCurrent}>
              Enter
            </button>{" "}
            to save
          </p>
        }
      >
        <div class="inline-editor-actions">
          <button type="button" class="button" onClick={() => setEditing(undefined)}>
            <X size={16} />
            Cancel
          </button>
          <button type="button" class="button primary" onClick={saveCurrent}>
            <Check size={16} />
            Save
          </button>
        </div>
      </Show>
    </div>
  );
}

export function Composer(props: { roomId: string; name: string }) {
  let picker!: HTMLInputElement;
  let emojiButton!: HTMLButtonElement;
  let box!: HTMLDivElement;
  let handle: EditorHandle | undefined;
  const initial = loadDraft(props.roomId);
  const [text, setText] = createSignal(initial.text);
  const [files, setFiles] = createSignal<Attachment[]>([]);
  const [error, setError] = createSignal<string>();
  const [sedError, setSedError] = createSignal<string>();
  const [dragging, setDragging] = createSignal(false);
  let nextId = 0;
  let revision = 0;

  const sedTarget = () => {
    const reply = replyTo();
    if (!reply) return lastOwnMessage(props.roomId);
    if (editableInRoom(reply) && !roomRelations(props.roomId, reply).redacted[reply.id]) return reply;
  };

  const updateSed = (value: string) => {
    const target = isSed(value) ? sedTarget() : undefined;
    const result = target ? applySed(value, String(latestContent(props.roomId, target).body ?? "")) : undefined;
    if (result && "body" in result) {
      setEditPreview({ eventId: target!.id, body: result.body, parts: result.parts });
      setSedError(undefined);
    } else {
      setEditPreview(undefined);
      setSedError(isSed(value) ? (target ? result?.error : "No message of yours to edit") : undefined);
    }
  };

  const onInput = (value: string, mentions: Mention[]) => {
    revision++;
    setText(value);
    composing(props.roomId, value.trim() !== "");
    setError(undefined);
    updateSed(value);
    saveDraft(props.roomId, { text: value, mentions });
  };

  const addFiles = (list: Iterable<File>) => {
    const added = [...list].map((file) => ({
      id: nextId++,
      file,
      preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
      spoiler: false,
    }));
    if (added.length) setFiles((current) => [...current, ...added]);
    handle?.focus();
  };

  const removeFile = (id: number) => {
    const file = files().find((attachment) => attachment.id === id);
    if (file?.preview) URL.revokeObjectURL(file.preview);
    setFiles((current) => current.filter((attachment) => attachment.id !== id));
  };

  const toggleSpoiler = (id: number) =>
    setFiles((current) =>
      current.map((attachment) => (attachment.id === id ? { ...attachment, spoiler: !attachment.spoiler } : attachment)),
    );

  const clear = () => {
    handle?.set("", []);
    setReplyTo(undefined);
  };

  const runCommand = async (name: string, args: string, mentions: Mention[]) => {
    const command = findCommand(name);
    if (!command) return setError(`Unknown command /${name}. Start with // to send it as text.`);
    const reply = replyTo();
    clear();
    const cleared = revision;
    const restore = (message: string) => {
      if (revision === cleared && !replyTo() && !files().length) {
        handle?.set(`/${name} ${args}`, mentions);
        setReplyTo(reply);
      }
      setError(`/${name} failed. ${message}`);
    };
    try {
      const failure = await command.run({
        roomId: props.roomId,
        args,
        send: async (body, options) => {
          const { content, used } = await messageContent(body, mentions, options);
          sendMessage(props.roomId, { ...content, ...replyFields(reply, used) });
        },
      });
      if (failure) restore(failure);
    } catch (failure) {
      restore(failure instanceof Error ? failure.message : "Command failed");
    }
  };

  const submit = async (raw: string, mentions: Mention[]) => {
    const body = raw.trim();
    composing(props.roomId, false);
    if (isSed(body)) {
      const target = sedTarget();
      const preview = editPreview();
      if (!preview || !target || preview.eventId !== target.id) return updateSed(body);
      clear();
      setEditPreview(undefined);
      await sendEdit(props.roomId, target, preview.body, mentionsFrom(latestContent(props.roomId, target)));
      return;
    }
    const command = /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(body);
    if (command) return runCommand(command[1]!, command[2] ?? "", mentions);
    const message = body.replace(/^\/\//, "/");
    if (!message && !files().length) return;
    const reply = replyTo();
    const attachments = files();
    setFiles([]);
    clear();
    const { content, used } = await messageContent(message, mentions);
    const caption = message && attachments.length === 1;
    if (message && !caption) sendMessage(props.roomId, { ...content, ...replyFields(reply, used) });
    for (const [index, attachment] of attachments.entries()) {
      const { msgtype: _, ...captionContent } = content;
      uploadFile(props.roomId, attachment.file, {
        ...(caption ? captionContent : {}),
        ...(index === 0 && (caption || !message) ? replyFields(reply, caption ? used : []) : {}),
        ...(attachment.spoiler ? { "page.codeberg.everypizza.msc4193.spoiler": true } : {}),
      });
      if (attachment.preview) URL.revokeObjectURL(attachment.preview);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const value = handle?.text() ?? "";
    if (event.key === "ArrowUp" && event.shiftKey && !event.ctrlKey && !event.metaKey && !value) {
      const last = [...document.querySelectorAll<HTMLElement>(".room-main .timeline .message")].at(-1);
      if (!last) return false;
      event.preventDefault();
      last.focus();
      return true;
    }
    if (event.key === "ArrowUp" && !value && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const last = lastOwnMessage(props.roomId);
      if (!last) return false;
      event.preventDefault();
      setEditing(last);
      return true;
    }
    if (event.key === "Escape" && isSed(value)) {
      event.preventDefault();
      handle?.set("", []);
      return true;
    }
    if (event.key === "Escape" && replyTo()) {
      event.preventDefault();
      setReplyTo(undefined);
      return true;
    }
    return false;
  };

  const insertPicked = (picked: Picked) =>
    picked.kind === "unicode"
      ? handle?.insert(picked.unicode)
      : handle?.insert(`:${picked.shortcode}:`, emoteMention(picked.url, picked.shortcode));

  const showPicker = (mode?: PickerMode) =>
    openEmojiPicker({ anchor: emojiButton, frame: box, roomId: props.roomId, media: true, mode, onPick: insertPicked });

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
    pickerTarget = showPicker;
    requestIdleCallback(preloadEmojis);
    addEventListener("dragover", onDragOver);
    addEventListener("dragleave", onDragLeave);
    addEventListener("drop", onDrop);
  });

  createEffect(
    on(
      replyTo,
      (reply) => {
        updateSed(handle?.text() ?? "");
        if (reply) handle?.focus();
      },
      { defer: true },
    ),
  );

  createEffect(on(() => props.roomId, (_, previous) => previous && composing(previous, false), { defer: true }));

  onCleanup(() => {
    revision++;
    composing(props.roomId, false);
    insertTarget = undefined;
    if (pickerTarget === showPicker) pickerTarget = undefined;
    removeEventListener("dragover", onDragOver);
    removeEventListener("dragleave", onDragLeave);
    removeEventListener("drop", onDrop);
    for (const attachment of files()) if (attachment.preview) URL.revokeObjectURL(attachment.preview);
    setReplyTo(undefined);
    setEditing(undefined);
    setEditPreview(undefined);
  });

  const senderName = (event: TimelineEvent) => memberOf(props.roomId, event.sender).name || localpart(event.sender);

  const status = () => {
    const failure = error() ?? sedError();
    if (failure) {
      return (
        <div class="completion-status error">
          <TriangleAlert size={15} />
          {failure}
        </div>
      );
    }
    if (!editPreview()) return undefined;
    return (
      <div class="completion-status">
        <Show
          when={!touch()}
          fallback={<span>Sending edits {replyTo() ? "the message you reply to" : "your last message"}</span>}
        >
          <span>
            <kbd>Enter</kbd> edits {replyTo() ? "the message you reply to" : "your last message"}, <kbd>Esc</kbd> cancels
          </span>
        </Show>
      </div>
    );
  };

  return (
    <form class="composer" onSubmit={(event) => event.preventDefault()}>
      <div class="composer-box" ref={box}>
        <Show when={replyTo()}>
          {(event) => (
            <div class="composer-context">
              <Reply size={16} />
              <span class="composer-context-text">
                <span>
                  Replying to <b>{senderName(event())}</b>
                </span>
                <span class="composer-context-snippet">{snippet(props.roomId, event())}</span>
              </span>
              <Show when={!touch()}>
                <kbd>Esc</kbd>
              </Show>
              <button
                type="button"
                class="icon-button small"
                aria-label="Cancel reply"
                title="Cancel reply"
                onClick={() => setReplyTo(undefined)}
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
                <div class="attachment" classList={{ spoiler: attachment.spoiler }} title={attachment.file.name}>
                  <div class="attachment-preview">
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
                    <Show when={attachment.spoiler}>
                      <span class="attachment-spoiler">Spoiler</span>
                    </Show>
                  </div>
                  <span class="attachment-name">{attachment.file.name}</span>
                  <span class="attachment-size">{fileSize(attachment.file.size)}</span>
                  <div class="attachment-actions">
                    <button
                      type="button"
                      classList={{ active: attachment.spoiler }}
                      aria-label={attachment.spoiler ? "Remove spoiler" : "Mark as spoiler"}
                      aria-pressed={attachment.spoiler}
                      title={attachment.spoiler ? "Remove spoiler" : "Mark as spoiler"}
                      onClick={() => toggleSpoiler(attachment.id)}
                    >
                      <EyeOff size={14} />
                    </button>
                    <button
                      type="button"
                      class="remove"
                      aria-label={`Remove ${attachment.file.name}`}
                      title="Remove"
                      onClick={() => removeFile(attachment.id)}
                    >
                      <X size={14} />
                    </button>
                  </div>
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
          <Editor
            roomId={props.roomId}
            label={`Message ${props.name}`}
            placeholder={files().length ? "Add a message" : `Message ${props.name}`}
            initial={initial}
            commands
            autofocus={!touch()}
            status={status()}
            ref={(value) => (handle = insertTarget = value)}
            onInput={onInput}
            onSubmit={(value, mentions) => void submit(value, mentions)}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const pasted = event.clipboardData?.files;
              if (!pasted?.length) return;
              event.preventDefault();
              addFiles(pasted);
            }}
          />
          <button
            ref={emojiButton}
            type="button"
            class="icon-button"
            aria-label="Emoji"
            title="Emoji"
            onClick={() => showPicker()}
          >
            <Smile size={20} />
          </button>
          <Show when={text().trim() || files().length}>
            <button
              type="button"
              class="icon-button send"
              aria-label="Send"
              title="Send"
              onClick={() => void submit(handle?.text() ?? "", handle?.mentions() ?? [])}
            >
              <SendHorizontal size={20} />
            </button>
          </Show>
        </div>
      </div>
      <Show when={dragging()}>
        <Portal>
          <div class="drop-zone">
            <div class="drop-zone-card">
              <Upload size={32} />
              <span>Upload to {props.name}</span>
            </div>
          </div>
        </Portal>
      </Show>
    </form>
  );
}
