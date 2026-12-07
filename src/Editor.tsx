import { createEffect, createMemo, createSignal, For, Match, on, onMount, Show, Switch, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { AtSign, Gauge, Hash, Smile, SquareSlash } from "lucide-solid";
import { Avatar } from "./Avatar";
import { complete, contextAt, ghost, hintAt, type Item, type Kind, type Mention } from "./complete";
import { loadEmojis, remember } from "./emoji";
import { CustomEmoji } from "./EmojiPicker";
import { splitMarks } from "./fuzzy";
import { highlight } from "./markup";
import { loadMarkdown } from "./markdown";
import { loadMembers } from "./matrix/client";
import { Emoji } from "./Twemoji";
import "./Editor.css";

export type { Mention } from "./complete";

const classes = (kind?: string) => kind?.replace(/\S+/g, "md-$&");

export type EditorHandle = {
  insert: (text: string, mention?: Mention) => void;
  set: (text: string, mentions?: Mention[]) => void;
  focus: () => void;
  text: () => string;
  mentions: () => Mention[];
};

const kindIcons: Record<Kind, (props: { size: number }) => JSX.Element> = {
  user: AtSign,
  room: Hash,
  emoji: Smile,
  command: SquareSlash,
  level: Gauge,
};

const wrappers: Record<string, string> = { KeyB: "**", KeyI: "*", KeyE: "`" };

export const touch = () => matchMedia("(pointer: coarse)").matches;

export function Editor(props: {
  roomId: string;
  label: string;
  placeholder: string;
  initial?: { text: string; mentions: Mention[] };
  commands?: boolean;
  autofocus?: boolean;
  float?: boolean;
  status?: JSX.Element;
  onInput?: (text: string, mentions: Mention[]) => void;
  onSubmit: (text: string, mentions: Mention[]) => void;
  onKeyDown?: (event: KeyboardEvent) => boolean | void;
  onPaste?: (event: ClipboardEvent) => void;
  ref?: (handle: EditorHandle) => void;
}) {
  let input!: HTMLTextAreaElement;
  let overlay!: HTMLDivElement;
  let root!: HTMLDivElement;
  let listbox: HTMLDivElement | undefined;
  const [text, setText] = createSignal(props.initial?.text ?? "");
  const [caret, setCaret] = createSignal(text().length);
  const [mentions, setMentions] = createSignal<Mention[]>(props.initial?.mentions ?? []);
  const [selected, setSelected] = createSignal(0);
  const [dismissed, setDismissed] = createSignal<number>();

  const context = createMemo(() => contextAt(text(), caret(), props.commands ?? false));
  const items = createMemo<Item[]>(() => {
    const current = context();
    if (!current || dismissed() === current.start) return [];
    return complete(props.roomId, current);
  });
  const active = () => items()[Math.min(selected(), items().length - 1)];
  const hint = createMemo(() => (props.commands ? hintAt(text(), caret()) : undefined));
  const typed = () => {
    const current = context();
    return current ? text().slice(current.start, current.end) : "";
  };
  const suggestion = createMemo(() => {
    const rest = text().slice(caret());
    return rest === "" || rest.startsWith("\n") ? ghost(active(), typed()) : "";
  });

  const commandName = () => {
    const name = /^\/\w+/.exec(text())?.[0];
    return props.commands && name ? name : undefined;
  };

  const spans = createMemo(() => {
    const known = mentions()
      .map((mention) => mention.text)
      .filter((value) => text().includes(value))
      .sort((a, b) => b.length - a.length);
    return highlight(text(), known, commandName());
  });

  const before = createMemo(() => {
    let offset = 0;
    const position = caret();
    return spans().flatMap((span) => {
      const start = offset;
      offset += span.text.length;
      if (start >= position) return [];
      return [{ ...span, text: span.text.slice(0, position - start) }];
    });
  });

  const after = createMemo(() => {
    let offset = 0;
    const position = caret();
    return spans().flatMap((span) => {
      const start = offset;
      offset += span.text.length;
      if (offset <= position) return [];
      return [{ ...span, text: span.text.slice(Math.max(0, position - start)) }];
    });
  });

  createEffect(on(items, () => setSelected(0)));
  createEffect(on(active, () => listbox?.querySelector(".active")?.scrollIntoView({ block: "nearest" })));

  const open = () => items().length > 0 || !!hint() || !!props.status;
  const [anchor, setAnchor] = createSignal<DOMRect>();
  createEffect(() => open() && setAnchor((props.float ? root : (root.offsetParent ?? root)).getBoundingClientRect()));
  const floating = (): JSX.CSSProperties | undefined => {
    const rect = anchor();
    if (!rect) return undefined;
    if (!props.float) return { "max-height": `${rect.top - 16}px` };
    const above = rect.top > innerHeight - rect.bottom;
    return {
      position: "fixed",
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      "max-height": `${(above ? rect.top : innerHeight - rect.bottom) - 16}px`,
      ...(above ? { bottom: `${innerHeight - rect.top + 8}px` } : { top: `${rect.bottom + 8}px` }),
    };
  };

  const resize = () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
    overlay.scrollTop = input.scrollTop;
  };

  const sync = () => {
    setText(input.value);
    setCaret(input.selectionEnd);
    resize();
    const current = context();
    if (current?.kind === "user") loadMembers(props.roomId);
    if (current?.kind === "emoji") void loadEmojis();
    props.onInput?.(input.value, mentions());
  };

  const set = (value: string, next?: Mention[], position = value.length) => {
    if (next) setMentions(next);
    input.value = value;
    input.setSelectionRange(position, position);
    sync();
  };

  const addMention = (mention: Mention) =>
    setMentions((list) => [...list.filter((existing) => existing.text !== mention.text), mention]);

  const insert = (value: string, mention?: Mention) => {
    if (mention) addMention(mention);
    const { selectionStart: start, selectionEnd: end } = input;
    set(input.value.slice(0, start) + value + input.value.slice(end), undefined, start + value.length);
    if (!touch()) input.focus();
  };

  const accept = (item: Item | undefined) => {
    const current = context();
    if (!item || !current) return;
    if (item.mention) addMention(item.mention);
    if (item.picked) remember(item.picked);
    const head = input.value.slice(0, current.start);
    const tail = input.value.slice(current.end).replace(/^ /, "");
    const spacer = item.insert.endsWith(" ") ? "" : " ";
    set(`${head}${item.insert}${spacer}${tail}`, undefined, head.length + item.insert.length + spacer.length);
  };

  const wrap = (marker: string) => {
    const { selectionStart: start, selectionEnd: end, value } = input;
    const inner = value.slice(start, end);
    set(value.slice(0, start) + marker + inner + marker + value.slice(end), undefined, end + marker.length * 2);
    if (inner) input.setSelectionRange(start + marker.length, end + marker.length);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    const list = items();
    const next = event.key === "ArrowDown" || (event.ctrlKey && event.key === "n");
    const previous = event.key === "ArrowUp" || (event.ctrlKey && event.key === "p");
    if (list.length && (next || previous)) {
      event.preventDefault();
      setSelected((index) => (index + (next ? 1 : -1) + list.length) % list.length);
      return;
    }
    if (list.length && (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey))) {
      event.preventDefault();
      accept(active());
      return;
    }
    if (list.length && event.key === "Escape") {
      event.preventDefault();
      setDismissed(context()?.start);
      return;
    }
    const selected = input.selectionStart !== input.selectionEnd;
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && selected && wrappers[event.code]) {
      event.preventDefault();
      wrap(wrappers[event.code]!);
      return;
    }
    if (props.onKeyDown?.(event)) return;
    if (event.key === "Enter" && !event.shiftKey && !touch()) {
      event.preventDefault();
      props.onSubmit(input.value, mentions());
    }
  };

  onMount(() => {
    input.value = text();
    resize();
    props.ref?.({ insert, set, focus: () => input.focus(), text: () => input.value, mentions });
    if (props.autofocus) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  });

  const Icon = (iconProps: { kind: Kind }) => kindIcons[iconProps.kind]({ size: 15 });

  const popup = () => (
    <div class="completion" style={floating()}>
      <Show when={items().length}>
        <div class="completion-menu">
          <div class="completion-list" ref={listbox} role="listbox" aria-label="Suggestions">
            <For each={items()}>
              {(item, index) => (
                <button
                  type="button"
                  class="completion-item"
                  classList={{ active: active() === item }}
                  role="option"
                  aria-selected={active() === item}
                  tabIndex={-1}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    accept(item);
                  }}
                  onPointerMove={() => setSelected(index())}
                >
                  <span class={`completion-kind ${item.kind}`}>
                    <Icon kind={item.kind} />
                  </span>
                  <Switch>
                    <Match when={item.avatar}>{(avatar) => <Avatar {...avatar()} size={22} />}</Match>
                    <Match when={item.emoji}>
                      {(emoji) => (
                        <span class="completion-glyph">
                          <Emoji emoji={emoji()} />
                        </span>
                      )}
                    </Match>
                    <Match when={item.emote}>
                      {(url) => <CustomEmoji url={url()} label={item.label} size={22} />}
                    </Match>
                  </Switch>
                  <span class="completion-label">
                    <For each={splitMarks(item.label, item.marks)}>
                      {(part) => (part.mark ? <mark>{part.text}</mark> : part.text)}
                    </For>
                    <Show when={item.username}>
                      <span class="completion-username">{item.username}</span>
                    </Show>
                  </span>
                  <span class="completion-detail">{item.detail}</span>
                </button>
              )}
            </For>
          </div>
          <Show when={active()?.docs}>
            {(docs) => (
              <aside class="completion-docs">
                <Show when={docs().emoji}>
                  {(emoji) => (
                    <span class="completion-docs-glyph">
                      <Emoji emoji={emoji()} />
                    </span>
                  )}
                </Show>
                <Show when={docs().emote}>{(url) => <CustomEmoji url={url()} label={docs().title} size={48} />}</Show>
                <strong>{docs().title}</strong>
                <Show when={docs().usage}>
                  <code>{docs().usage}</code>
                </Show>
                <Show when={docs().body}>
                  <p>{docs().body}</p>
                </Show>
              </aside>
            )}
          </Show>
        </div>
      </Show>
      <Show when={hint()}>
        {(current) => (
          <div class="completion-hint">
            <SquareSlash size={15} />
            <code>
              <span class="completion-hint-name">/{current().command.name}</span>
              <For each={current().command.args}>
                {(arg, index) => (
                  <span classList={{ current: index() === current().arg }}>
                    {" "}
                    {arg.optional ? `[${arg.name}]` : `<${arg.name}>`}
                  </span>
                )}
              </For>
            </code>
            <span class="completion-hint-text">{current().command.description}</span>
          </div>
        )}
      </Show>
      {props.status}
    </div>
  );

  return (
    <div class="editor" ref={root}>
      <Show when={open()}>
        <Show when={props.float} fallback={popup()}>
          <Portal>{popup()}</Portal>
        </Show>
      </Show>
      <div class="editor-field">
        <div class="editor-highlight" ref={overlay} aria-hidden="true">
          <For each={before()}>{(span) => <span class={classes(span.kind)}>{span.text}</span>}</For>
          <span class="editor-ghost">{suggestion()}</span>
          <For each={after()}>{(span) => <span class={classes(span.kind)}>{span.text}</span>}</For>
          {text().endsWith("\n") || !text() ? " " : ""}
        </div>
        <textarea
          ref={input}
          rows={1}
          placeholder={props.placeholder}
          aria-label={props.label}
          aria-autocomplete="list"
          spellcheck
          onInput={sync}
          onSelect={() => setCaret(input.selectionEnd)}
          onKeyUp={() => setCaret(input.selectionEnd)}
          onPointerUp={() => setCaret(input.selectionEnd)}
          onScroll={() => (overlay.scrollTop = input.scrollTop)}
          onFocus={() => void loadMarkdown()}
          onKeyDown={onKeyDown}
          onPaste={(event) => props.onPaste?.(event)}
        />
      </div>
    </div>
  );
}
