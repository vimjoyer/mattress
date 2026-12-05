import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js";
import { render } from "solid-js/web";
import { Apple, Car, Clock, Flag, Hand, Heart, ImagePlay, Lightbulb, PawPrint, Search, Smile, Sticker, Trophy } from "lucide-solid";
import { replyTo, setReplyTo } from "./compose";
import {
  customEmojis,
  customPick,
  emojis,
  frequentEmoji,
  groups,
  loadEmojis,
  pickedKey,
  remember,
  searchEmojis,
  setTone,
  stickerPacks,
  tone,
  unicodePick,
  type Picked,
} from "./emoji";
import { GifPanel, type GifHandle } from "./Gifs";
import { gifSearch, klipyKey, refreshKlipyKey, searchGifs, type Gif } from "./klipy";
import { call, sendRemoteFile } from "./matrix/client";
import { mediaUrl } from "./matrix/media";
import type { Emote } from "./matrix/types";
import { dismiss, place, type Side } from "./popover";
import "./EmojiPicker.css";

export type { Picked } from "./emoji";

export type EmojiPickerRequest = {
  anchor: HTMLElement;
  roomId?: string;
  side?: Side;
  media?: boolean;
  onPick: (picked: Picked) => void;
};

type Mode = "emoji" | "stickers" | "gifs";
type Item = { key: string; pick: () => Picked; sticker?: Emote };
type Section = { id: string; title: string; icon: () => JSX.Element; items: Item[] };

const fullWidth = 424;
const fullHeight = 472;
const cellSizes: Record<Mode, number> = { emoji: 40, stickers: 76, gifs: 0 };
const toneHands = ["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"];
const groupIcons = [Smile, Hand, Smile, PawPrint, Apple, Car, Trophy, Lightbulb, Heart, Flag];
const modes: { id: Mode; label: string; icon: () => JSX.Element }[] = [
  { id: "emoji", label: "Emoji", icon: () => <Smile size={16} /> },
  { id: "stickers", label: "Stickers", icon: () => <Sticker size={16} /> },
  { id: "gifs", label: "GIFs", icon: () => <ImagePlay size={16} /> },
];
const placeholders: Record<Mode, string> = { emoji: "Search emoji", stickers: "Search stickers", gifs: "Search Klipy" };

const [request, setRequest] = createSignal<EmojiPickerRequest>();
const [mode, setMode] = createSignal<Mode>("emoji");
let host: HTMLElement | undefined;

function mount() {
  if (host) return;
  host = document.createElement("div");
  document.body.append(host);
  render(() => <Picker />, host);
}

export function openEmojiPicker(next: EmojiPickerRequest) {
  void loadEmojis();
  refreshKlipyKey();
  mount();
  setRequest((current) => (current?.anchor === next.anchor ? undefined : next));
}

export const closeEmojiPicker = () => setRequest(undefined);

export const preloadEmojis = () =>
  void loadEmojis().then(() =>
    requestIdleCallback(() => {
      mount();
      if (gifSearch() && klipyKey()) searchGifs("", 1).catch(() => {});
    }),
  );

export function CustomEmoji(props: { url: string; label: string; size: number }) {
  const [src] = createResource(
    () => props.url,
    (url) => mediaUrl(url, props.size * 2, "scale"),
  );
  return (
    <Show when={src()} fallback={<span class="custom-emoji" style={{ "--size": `${props.size}px` }} />}>
      {(url) => (
        <img class="custom-emoji" style={{ "--size": `${props.size}px` }} src={url()} alt={props.label} draggable={false} />
      )}
    </Show>
  );
}

function Glyph(props: { picked: Picked; size: number }) {
  return (
    <Show
      when={props.picked.kind === "custom" ? props.picked : undefined}
      fallback={<span class="glyph">{props.picked.kind === "unicode" ? props.picked.unicode : ""}</span>}
    >
      {(custom) => <CustomEmoji url={custom().url} label={`:${custom().shortcode}:`} size={props.size} />}
    </Show>
  );
}

const replyRelation = () => {
  const reply = replyTo();
  if (!reply) return {};
  setReplyTo(undefined);
  return { "m.relates_to": { "m.in_reply_to": { event_id: reply.id } } };
};

function sendSticker(roomId: string, emote: Emote) {
  const txnId = `m${Date.now()}.${Math.random().toString(36).slice(2)}`;
  void call("PUT", `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.sticker/${encodeURIComponent(txnId)}`, {
    body: emote.label ?? emote.shortcode,
    url: emote.url,
    info: emote.info ?? {},
    ...replyRelation(),
  });
}

const sendGif = (roomId: string, gif: Gif) => sendRemoteFile(roomId, gif.file, gif.preview.url, replyRelation());

const packIcon = (pack: { name: string; avatar?: string }) => () => (
  <CustomEmoji url={pack.avatar ?? ""} label={pack.name} size={22} />
);

function Picker() {
  let panel!: HTMLDivElement;
  let grid!: HTMLDivElement;
  let search!: HTMLInputElement;
  let rail!: HTMLElement;
  let tabs: HTMLDivElement | undefined;
  let toneWrap!: HTMLSpanElement;
  let toneButton!: HTMLButtonElement;
  let gifs: GifHandle | undefined;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);
  const [current, setCurrent] = createSignal("");
  const [tones, setTones] = createSignal(false);
  const [box, setBox] = createSignal({ left: 0, top: 0, width: fullWidth, height: fullHeight });
  const [cellColumns, setCellColumns] = createSignal(9);
  let restoreFocus: HTMLElement | undefined;

  const roomId = () => request()?.roomId;
  const media = () => !!request()?.media && !!roomId();
  const visibleModes = () => modes.filter((item) => item.id !== "gifs" || gifSearch());
  const currentMode = () => (media() && visibleModes().some((item) => item.id === mode()) ? mode() : "emoji");

  const measure = () => {
    const cells = grid?.querySelector(".emoji-cells");
    const size = cellSizes[currentMode()];
    if (cells && size) setCellColumns(Math.max(1, Math.floor(cells.clientWidth / size)));
  };

  const unicodeSections = createMemo<Section[]>(() => {
    const list = emojis() ?? [];
    return groups.flatMap((title, group) => {
      const items = list
        .filter((emoji) => emoji.group === group)
        .map((emoji) => ({ key: emoji.unicode, pick: () => unicodePick(emoji) }));
      const Icon = groupIcons[group]!;
      return items.length ? [{ id: `group-${group}`, title, icon: () => <Icon size={20} />, items }] : [];
    });
  });

  const customSections = createMemo<Section[]>(() =>
    customEmojis(roomId()).map((pack) => ({
      id: `pack-${pack.id}`,
      title: pack.name,
      icon: packIcon(pack),
      items: pack.emotes.map((emote) => {
        const picked = customPick(emote);
        return { key: pickedKey(picked), pick: () => picked };
      }),
    })),
  );

  const frequentSection = createMemo<Section[]>(() => {
    if (!emojis()) return [];
    const items = frequentEmoji(cellColumns() * 2, roomId()).map((picked) => ({ key: pickedKey(picked), pick: () => picked }));
    return items.length ? [{ id: "frequent", title: "Frequently used", icon: () => <Clock size={20} />, items }] : [];
  });

  const stickerSections = createMemo<Section[]>(() =>
    stickerPacks(roomId()).map((pack) => ({
      id: `stickers-${pack.id}`,
      title: pack.name,
      icon: packIcon(pack),
      items: pack.emotes.map((emote) => {
        const picked = customPick(emote);
        return { key: pickedKey(picked), pick: () => picked, sticker: emote };
      }),
    })),
  );

  const searchSection = createMemo<Section[] | undefined>(() => {
    const needle = query().trim().toLowerCase();
    if (!needle) return undefined;
    const items =
      currentMode() === "stickers"
        ? stickerSections()
            .flatMap((section) => section.items)
            .filter((item) => `${item.sticker!.shortcode} ${item.sticker!.label ?? ""}`.toLowerCase().includes(needle))
        : (emojis(), searchEmojis(query(), roomId()).map((picked) => ({ key: pickedKey(picked), pick: () => picked })));
    const empty = currentMode() === "stickers" ? "No stickers found" : "No emoji found";
    return [{ id: "search", title: items.length ? "Results" : empty, icon: () => <Search size={20} />, items }];
  });

  const browse = createMemo(() =>
    currentMode() === "stickers" ? stickerSections() : [...frequentSection(), ...customSections(), ...unicodeSections()],
  );
  const sections = createMemo(() => searchSection() ?? browse());

  const flat = createMemo(() => sections().flatMap((section) => section.items));
  const activeItem = () => flat()[active()];
  const preview = () => activeItem()?.pick();

  const offsets = createMemo(() => {
    let total = 0;
    return sections().map((section) => {
      const start = total;
      total += section.items.length;
      return start;
    });
  });

  const locate = (index: number) => {
    const starts = offsets();
    const section = starts.findLastIndex((start) => start <= index);
    return { section, offset: index - starts[section]! };
  };

  const move = (key: string) => {
    const list = sections();
    if (!flat().length) return;
    const columns = cellColumns();
    const { section, offset } = locate(active());
    const size = list[section]!.items.length;
    const column = offset % columns;
    const starts = offsets();
    if (key === "ArrowLeft") return setActive(Math.max(0, active() - 1));
    if (key === "ArrowRight") return setActive(Math.min(flat().length - 1, active() + 1));
    if (key === "ArrowDown") {
      if (offset + columns < size) return setActive(active() + columns);
      if (Math.floor(offset / columns) < Math.floor((size - 1) / columns)) return setActive(starts[section]! + size - 1);
      const next = list[section + 1];
      if (next) setActive(starts[section + 1]! + Math.min(column, next.items.length - 1));
      return;
    }
    if (offset >= columns) return setActive(active() - columns);
    const previous = list[section - 1];
    if (!previous) return;
    const lastRow = Math.floor((previous.items.length - 1) / columns) * columns;
    setActive(starts[section - 1]! + Math.min(lastRow + column, previous.items.length - 1));
  };

  const scrollToActive = () => grid?.querySelector(`[data-index="${active()}"]`)?.scrollIntoView({ block: "nearest" });

  const choose = (item: Item | undefined, keepOpen: boolean) => {
    const target = request();
    if (!item || !target) return;
    if (item.sticker) {
      if (target.roomId) sendSticker(target.roomId, item.sticker);
    } else {
      const picked = item.pick();
      remember(picked);
      target.onPick(picked);
    }
    if (!keepOpen) setRequest(undefined);
  };

  const chooseGif = (gif: Gif) => {
    const target = request();
    if (!target?.roomId) return;
    sendGif(target.roomId, gif);
    setRequest(undefined);
  };

  const jump = (id: string) => {
    setQuery("");
    requestAnimationFrame(() => {
      const index = sections().findIndex((section) => section.id === id);
      if (index >= 0) setActive(offsets()[index]!);
      const element = grid?.querySelector<HTMLElement>(`[data-section="${CSS.escape(id)}"]`);
      if (element) grid.scrollTop = element.offsetTop;
    });
  };

  const trackScroll = () => {
    if (!grid) return;
    const sections = [...grid.querySelectorAll<HTMLElement>("[data-section]")];
    const visible = sections.findLast((section) => section.offsetTop <= grid.scrollTop + 4) ?? sections[0];
    setCurrent(visible?.dataset.section ?? "");
  };

  const switchMode = (next: Mode, focusTab = false) => {
    setMode(next);
    setQuery("");
    setActive(0);
    setTones(false);
    if (grid) grid.scrollTop = 0;
    requestAnimationFrame(() => {
      if (focusTab) tabs?.querySelector<HTMLElement>(".emoji-tab.active")?.focus();
      else (panel.querySelector<HTMLElement>(".gif-key-input") ?? search)?.focus();
      measure();
      trackScroll();
    });
  };

  const closeTones = () => {
    setTones(false);
    toneButton.focus();
  };

  const zones = () =>
    [
      media() && tabs ? { container: tabs, target: tabs.querySelector<HTMLElement>(".emoji-tab.active") } : undefined,
      ...[...panel.querySelectorAll<HTMLElement>(".gif-key input, .gif-key a, .gif-key button")].map((element) => ({
        container: element,
        target: element,
      })),
      search?.isConnected ? { container: search, target: search } : undefined,
      currentMode() !== "gifs" && rail.querySelector(".emoji-rail-item")
        ? {
            container: rail,
            target: rail.querySelector<HTMLElement>(".emoji-rail-item.active") ?? rail.querySelector<HTMLElement>(".emoji-rail-item"),
          }
        : undefined,
      currentMode() === "emoji" ? { container: toneWrap, target: toneButton } : undefined,
    ].filter((zone): zone is { container: HTMLElement; target: HTMLElement } => !!zone?.target);

  const onPanelKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Tab") return;
    event.preventDefault();
    setTones(false);
    const list = zones();
    const focused = document.activeElement;
    const index = list.findIndex((zone) => zone.container === focused || zone.container.contains(focused));
    const next = list[(index + (event.shiftKey ? -1 : 1) + list.length) % list.length];
    next?.target.focus();
  };

  const onRailKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...rail.querySelectorAll<HTMLElement>(".emoji-rail-item")];
    const index = items.indexOf(document.activeElement as HTMLElement);
    items[Math.min(items.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const onTabsKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const list = visibleModes();
    const index = list.findIndex((item) => item.id === currentMode());
    const next = list[(index + (event.key === "ArrowRight" ? 1 : -1) + list.length) % list.length]!;
    switchMode(next.id, true);
  };

  const onTonesKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const options = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")];
    const index = options.indexOf(document.activeElement as HTMLElement);
    options[Math.min(options.length - 1, Math.max(0, index + (event.key === "ArrowRight" ? 1 : -1)))]?.focus();
  };

  createEffect(
    on(request, (next) => {
      if (!next) {
        setTones(false);
        restoreFocus?.focus();
        restoreFocus = undefined;
        return;
      }
      restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      const width = Math.min(fullWidth, innerWidth - 16);
      const height = Math.min(fullHeight, innerHeight - 16);
      setBox({ ...place(next.anchor.getBoundingClientRect(), width, height, next.side ?? "top"), width, height });
      setQuery("");
      setActive(0);
      if (grid) grid.scrollTop = 0;
      trackScroll();
      (panel.querySelector<HTMLElement>(".gif-key-input") ?? search)?.focus();
      requestAnimationFrame(measure);
      const stop = dismiss(
        () => panel,
        () => next.anchor,
        () => setRequest(undefined),
        () => (tones() ? closeTones() : setRequest(undefined)),
      );
      onCleanup(stop);
    }),
  );

  createEffect(
    on(
      query,
      () => {
        setActive(0);
        if (grid) grid.scrollTop = 0;
      },
      { defer: true },
    ),
  );

  createEffect(
    on(tones, (open) => open && requestAnimationFrame(() => toneWrap.querySelector<HTMLElement>(".emoji-tones .active")?.focus()), {
      defer: true,
    }),
  );

  createEffect(
    on(sections, () =>
      requestAnimationFrame(() => {
        trackScroll();
        measure();
      }),
    ),
  );

  const showSearch = () => currentMode() !== "gifs" || !!klipyKey();

  return (
    <div
      ref={panel}
      classList={{ "emoji-picker": true, [currentMode()]: true, "with-tabs": media() }}
      hidden={!request()}
      style={{ left: `${box().left}px`, top: `${box().top}px`, width: `${box().width}px`, height: `${box().height}px` }}
      role="dialog"
      aria-label="Emoji"
      onKeyDown={onPanelKeyDown}
    >
      <Show when={media()}>
        <div class="emoji-tabs" role="tablist" aria-label="Picker" ref={tabs} onKeyDown={onTabsKeyDown}>
          <For each={visibleModes()}>
            {(item) => (
              <button
                type="button"
                role="tab"
                class="emoji-tab"
                classList={{ active: currentMode() === item.id }}
                aria-selected={currentMode() === item.id}
                tabIndex={-1}
                onClick={() => switchMode(item.id)}
              >
                {item.icon()}
                <span>{item.label}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <nav class="emoji-rail" aria-label="Categories" ref={rail} hidden={currentMode() === "gifs"} onKeyDown={onRailKeyDown}>
        <For each={browse()}>
          {(section) => (
            <button
              type="button"
              class="emoji-rail-item"
              classList={{ active: current() === section.id }}
              title={section.title}
              aria-label={section.title}
              tabIndex={-1}
              onClick={() => jump(section.id)}
            >
              {section.icon()}
            </button>
          )}
        </For>
      </nav>
      <div class="emoji-main">
        <Show when={showSearch()}>
          <div class="emoji-search">
            <Search size={16} />
            <input
              ref={search}
              value={query()}
              placeholder={placeholders[currentMode()]}
              aria-label={placeholders[currentMode()]}
              aria-activedescendant={currentMode() !== "gifs" && activeItem() ? `emoji-${active()}` : undefined}
              onInput={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
                  event.preventDefault();
                  if (currentMode() === "gifs") return gifs?.move(event.key);
                  move(event.key);
                  scrollToActive();
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  if (currentMode() === "gifs") gifs?.choose();
                  else choose(activeItem(), event.shiftKey);
                }
              }}
            />
            <Show when={currentMode() === "emoji"}>
              <span class="emoji-tone-wrap" ref={toneWrap}>
                <button
                  ref={toneButton}
                  type="button"
                  class="emoji-tone"
                  classList={{ open: tones() }}
                  title="Skin tone"
                  aria-label="Skin tone"
                  aria-expanded={tones()}
                  tabIndex={-1}
                  onClick={() => setTones(!tones())}
                >
                  {toneHands[tone()]}
                </button>
                <Show when={tones()}>
                  <div class="emoji-tones" role="listbox" aria-label="Skin tone" onKeyDown={onTonesKeyDown}>
                    <For each={toneHands}>
                      {(hand, index) => (
                        <button
                          type="button"
                          role="option"
                          aria-selected={tone() === index()}
                          classList={{ active: tone() === index() }}
                          tabIndex={-1}
                          onClick={() => {
                            setTone(index());
                            closeTones();
                          }}
                        >
                          {hand}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </span>
            </Show>
          </div>
        </Show>
        <Show
          when={currentMode() !== "gifs"}
          fallback={<GifPanel query={query()} onSend={chooseGif} ref={(handle) => (gifs = handle)} />}
        >
          <div class="emoji-grid" ref={grid} onScroll={trackScroll} role="listbox" aria-label={placeholders[currentMode()]}>
            <Show when={currentMode() === "stickers" || emojis()} fallback={<div class="emoji-loading" />}>
              <Show when={currentMode() !== "stickers" || stickerSections().length} fallback={<StickerEmpty />}>
                <For each={sections()}>
                  {(section, sectionIndex) => (
                    <section
                      class="emoji-section"
                      data-section={section.id}
                      style={{ "--rows": Math.ceil(section.items.length / cellColumns()) }}
                    >
                      <h4>{section.title}</h4>
                      <div class="emoji-cells">
                        <For each={section.items}>
                          {(item, index) => {
                            const flatIndex = () => offsets()[sectionIndex()]! + index();
                            return (
                              <button
                                type="button"
                                id={`emoji-${flatIndex()}`}
                                data-index={flatIndex()}
                                class="emoji-cell"
                                classList={{ active: active() === flatIndex() }}
                                role="option"
                                aria-label={item.pick().label}
                                aria-selected={active() === flatIndex()}
                                tabIndex={-1}
                                onPointerMove={() => active() !== flatIndex() && setActive(flatIndex())}
                                onClick={(event) => choose(item, event.shiftKey)}
                              >
                                <Glyph picked={item.pick()} size={item.sticker ? 64 : 28} />
                              </button>
                            );
                          }}
                        </For>
                      </div>
                    </section>
                  )}
                </For>
              </Show>
            </Show>
          </div>
          <footer class="emoji-preview">
            <Show when={preview()}>
              {(picked) => (
                <>
                  <Glyph picked={picked()} size={32} />
                  <div class="emoji-preview-text">
                    <span class="emoji-preview-label">{picked().label}</span>
                    <Show when={picked().shortcode}>
                      <span class="emoji-preview-code">:{picked().shortcode}:</span>
                    </Show>
                  </div>
                </>
              )}
            </Show>
          </footer>
        </Show>
      </div>
    </div>
  );
}

function StickerEmpty() {
  return (
    <div class="emoji-empty">
      <Sticker size={28} />
      <span>No sticker packs yet</span>
    </div>
  );
}
