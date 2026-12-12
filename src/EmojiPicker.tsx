import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js";
import { unwrap } from "solid-js/store";
import { render } from "solid-js/web";
import {
  Apple,
  Car,
  ChevronDown,
  Clock,
  Flag,
  Gamepad2,
  Heart,
  Leaf,
  Lightbulb,
  Search,
  SearchX,
  Smile,
  SmilePlus,
  Sticker,
  X,
} from "lucide-solid";
import { replyTo, setReplyTo } from "./compose";
import {
  customEmojis,
  customPick,
  emojis,
  frequentEmoji,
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
import { klipyKey, refreshKlipyKey, searchGifs, type Gif } from "./klipy";
import { gifSearch } from "./settings";
import { openSettings } from "./SettingsHost";
import { call, sendEvent, sendRemoteFile, uploadMedia } from "./matrix/client";
import { mediaUrl } from "./matrix/media";
import type { Emote, Pack } from "./matrix/types";
import { closeOnBack, closeOnNavigate } from "./nav";
import { phone } from "./panes";
import { closeOnEscape, dismiss, place, type Side } from "./popover";
import { Emoji } from "./Twemoji";
import "./EmojiPicker.css";

export type { Picked } from "./emoji";

export type EmojiPickerRequest = {
  anchor: HTMLElement;
  frame?: HTMLElement;
  roomId?: string;
  side?: Side;
  media?: boolean;
  mode?: PickerMode;
  onPick: (picked: Picked) => void;
};

export type PickerMode = "emoji" | "stickers" | "gifs";
type Mode = PickerMode;
type Source = { name: string; icon: string };
type Item = { key: string; pick: () => Picked; sticker?: Emote };
type Section = {
  id: string;
  kind: "frequent" | "pack" | "unicode" | "search";
  title: string;
  icon: (size: number) => JSX.Element;
  items: Item[];
  source?: Source;
};

const panelWidth = 500;
const panelHeight = 440;
const cellSizes: Record<Mode, number> = { emoji: 44, stickers: 100, gifs: 0 };
const toneHands = ["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"];
const categories = [
  { title: "Smileys & people", groups: [0, 1], icon: Smile },
  { title: "Animals & nature", groups: [3], icon: Leaf },
  { title: "Food & drink", groups: [4], icon: Apple },
  { title: "Activities", groups: [6], icon: Gamepad2 },
  { title: "Travel & places", groups: [5], icon: Car },
  { title: "Objects", groups: [7], icon: Lightbulb },
  { title: "Symbols", groups: [8], icon: Heart },
  { title: "Flags", groups: [9], icon: Flag },
];
const modes: { id: Mode; label: string }[] = [
  { id: "gifs", label: "GIFs" },
  { id: "stickers", label: "Stickers" },
  { id: "emoji", label: "Emoji" },
];
const placeholders: Record<Mode, string> = { emoji: "Search emoji", stickers: "Search stickers", gifs: "Search Klipy" };

const [request, setRequest] = createSignal<EmojiPickerRequest>();
const [mode, setMode] = createSignal<Mode>("emoji");
const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(new Set());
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
  const same = (current: EmojiPickerRequest | undefined) =>
    current?.anchor === next.anchor && (!next.mode || next.mode === mode());
  setRequest((current) => (same(current) ? undefined : next));
  if (next.mode) setMode(next.mode);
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
      fallback={
        <span class="picker-glyph">
          <Emoji emoji={props.picked.kind === "unicode" ? props.picked.unicode : ""} />
        </span>
      }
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

const sendSticker = (roomId: string, emote: Emote) =>
  sendEvent(roomId, "m.sticker", {
    body: emote.label ?? emote.shortcode,
    url: emote.url,
    info: unwrap(emote.info) ?? {},
    ...replyRelation(),
  });

const sendGif = (roomId: string, gif: Gif) => sendRemoteFile(roomId, gif.file, gif.preview.url, replyRelation());

const packSection = (pack: Pack, prefix: string, sticker: boolean): Section => {
  const source = { name: pack.name, icon: pack.avatar ?? pack.emotes[0]?.url ?? "" };
  return {
    id: `${prefix}-${pack.id}`,
    kind: "pack",
    title: pack.name,
    icon: (size) => <CustomEmoji url={source.icon} label={pack.name} size={size} />,
    source,
    items: pack.emotes.map((emote) => {
      const picked = customPick(emote);
      return { key: pickedKey(picked), pick: () => picked, sticker: sticker ? emote : undefined };
    }),
  };
};

const toggleSection = (id: string) =>
  setCollapsed((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });

const expandSection = (id: string) =>
  setCollapsed((current) => (current.has(id) ? new Set([...current].filter((other) => other !== id)) : current));

const arrowKeys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

function Picker() {
  let panel!: HTMLDivElement;
  let grid: HTMLDivElement | undefined;
  let search!: HTMLInputElement;
  let rail!: HTMLElement;
  let tabs: HTMLDivElement | undefined;
  let toneWrap: HTMLSpanElement | undefined;
  let toneButton: HTMLButtonElement | undefined;
  let addButton: HTMLButtonElement | undefined;
  let stickerInput!: HTMLInputElement;
  const [uploading, setUploading] = createSignal(false);
  const [uploadError, setUploadError] = createSignal("");
  let gifs: GifHandle | undefined;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(0);
  const [current, setCurrent] = createSignal("");
  const [tones, setTones] = createSignal(false);
  const [sheet, setSheet] = createSignal(false);
  const [box, setBox] = createSignal({ left: 0, top: 0, width: panelWidth, height: panelHeight });
  const [cellColumns, setCellColumns] = createSignal(9);
  let restoreFocus: HTMLElement | undefined;

  const roomId = () => request()?.roomId;
  const media = () => !!request()?.media && !!roomId();
  const docked = () => sheet() && !!request()?.frame;
  const visibleModes = () => modes.filter((item) => item.id !== "gifs" || gifSearch());
  const currentMode = () => (media() && visibleModes().some((item) => item.id === mode()) ? mode() : "emoji");
  const canSearch = () => currentMode() !== "gifs" || !!klipyKey();

  const measure = () => {
    const cells = grid?.querySelector(".picker-cells");
    const size = cellSizes[currentMode()];
    if (cells && size) setCellColumns(Math.max(1, Math.floor(cells.clientWidth / size)));
  };

  const unicodeSections = createMemo(() => {
    const list = emojis() ?? [];
    return categories
      .map(
        (category, index): Section => ({
          id: `group-${index}`,
          kind: "unicode",
          title: category.title,
          icon: (size) => <category.icon size={size} />,
          items: list
            .filter((emoji) => category.groups.includes(emoji.group))
            .map((emoji) => ({ key: emoji.unicode, pick: () => unicodePick(emoji) })),
        }),
      )
      .filter((section) => section.items.length);
  });

  const customSections = createMemo(() => customEmojis(roomId()).map((pack) => packSection(pack, "pack", false)));

  const stickerSections = createMemo(() => stickerPacks(roomId()).map((pack) => packSection(pack, "stickers", true)));

  const sources = createMemo(
    () =>
      new Map(
        [...customSections(), ...stickerSections()].flatMap((section) => section.items.map((item) => [item.key, section.source!])),
      ),
  );

  const frequentSection = createMemo<Section[]>(() => {
    if (!emojis()) return [];
    const items = frequentEmoji(cellColumns() * 2, roomId()).map((picked) => ({ key: pickedKey(picked), pick: () => picked }));
    const icon = (size: number) => <Clock size={size} />;
    return items.length ? [{ id: "frequent", kind: "frequent", title: "Frequently used", icon, items }] : [];
  });

  const searchSection = createMemo<Section[] | undefined>(() => {
    const needle = query().trim().toLowerCase();
    if (!needle) return undefined;
    const items =
      currentMode() === "stickers"
        ? stickerSections()
            .flatMap((section) => section.items)
            .filter((item) => `${item.sticker!.shortcode} ${item.sticker!.label ?? ""}`.toLowerCase().includes(needle))
        : (emojis(), searchEmojis(query(), roomId()).map((picked) => ({ key: pickedKey(picked), pick: () => picked })));
    return items.length ? [{ id: "search", kind: "search", title: "Results", icon: (size) => <Search size={size} />, items }] : [];
  });

  const browse = createMemo(() =>
    currentMode() === "stickers" ? stickerSections() : [...frequentSection(), ...customSections(), ...unicodeSections()],
  );
  const sections = createMemo(() => searchSection() ?? browse());
  const isCollapsed = (section: Section) => section.kind !== "search" && collapsed().has(section.id);
  const lists = createMemo(() => sections().map((section) => (isCollapsed(section) ? [] : section.items)));

  const flat = createMemo(() => lists().flat());
  const activeItem = () => (currentMode() === "gifs" ? undefined : flat()[active()]);
  const preview = () => activeItem()?.pick();
  const previewSource = () => {
    const item = activeItem();
    return item && sources().get(item.key);
  };
  const emptyText = () => (currentMode() === "stickers" ? "No stickers found" : "No emoji found");
  const placeholder = () => {
    const shortcode = preview()?.shortcode;
    return shortcode ? `:${shortcode}:` : placeholders[currentMode()];
  };

  const offsets = createMemo(() => {
    let total = 0;
    return lists().map((items) => {
      const start = total;
      total += items.length;
      return start;
    });
  });

  const locate = (index: number) => {
    const starts = offsets();
    const section = starts.findLastIndex((start) => start <= index);
    return { section, offset: index - starts[section]! };
  };

  const move = (key: string) => {
    const all = lists();
    const total = flat().length;
    if (!total) return;
    const columns = cellColumns();
    const { section, offset } = locate(active());
    const size = all[section]!.length;
    const column = offset % columns;
    const starts = offsets();
    if (key === "ArrowLeft") return setActive(Math.max(0, active() - 1));
    if (key === "ArrowRight") return setActive(Math.min(total - 1, active() + 1));
    if (key === "ArrowDown") {
      if (offset + columns < size) return setActive(active() + columns);
      if (Math.floor(offset / columns) < Math.floor((size - 1) / columns)) return setActive(starts[section]! + size - 1);
      const next = all.findIndex((items, index) => index > section && items.length);
      if (next >= 0) setActive(starts[next]! + Math.min(column, all[next]!.length - 1));
      return;
    }
    if (offset >= columns) return setActive(active() - columns);
    const previous = all.findLastIndex((items, index) => index < section && items.length);
    if (previous < 0) return;
    const count = all[previous]!.length;
    const lastRow = Math.floor((count - 1) / columns) * columns;
    setActive(starts[previous]! + Math.min(lastRow + column, count - 1));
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
    expandSection(id);
    requestAnimationFrame(() => {
      const index = sections().findIndex((section) => section.id === id);
      if (index >= 0) setActive(offsets()[index]!);
      const element = grid?.querySelector<HTMLElement>(`[data-section="${CSS.escape(id)}"]`);
      if (grid && element) grid.scrollTop = element.offsetTop;
    });
  };

  const collapse = (id: string, index: number) => {
    toggleSection(id);
    setActive(Math.max(0, Math.min(offsets()[index]!, flat().length - 1)));
  };

  const trackScroll = () => {
    if (!grid) return;
    const list = [...grid.querySelectorAll<HTMLElement>("[data-section]")];
    const visible = list.findLast((section) => section.offsetTop <= grid!.scrollTop + 4) ?? list[0];
    setCurrent(visible?.dataset.section ?? "");
  };

  const focusSearch = () => {
    if (!sheet()) (panel.querySelector<HTMLElement>(".gif-key-input") ?? search)?.focus();
  };

  const switchMode = (next: Mode, focusTab = false) => {
    setMode(next);
    setQuery("");
    setActive(0);
    setTones(false);
    if (grid) grid.scrollTop = 0;
    requestAnimationFrame(() => {
      if (focusTab) tabs?.querySelector<HTMLElement>(".picker-tab.active")?.focus();
      else focusSearch();
      measure();
      trackScroll();
    });
  };

  const addEmoji = () => {
    if (currentMode() === "stickers") {
      setUploadError("");
      return stickerInput.click();
    }
    setRequest(undefined);
    openSettings("emoji");
  };

  const uploadStickers = async () => {
    const files = Array.from(stickerInput.files ?? []);
    stickerInput.value = "";
    if (!files.length || uploading()) return;
    if (files.some((file) => !file.type.startsWith("image/"))) return setUploadError("Choose image files for stickers.");
    setUploading(true);
    setUploadError("");
    const target = request();
    try {
      const uploads = [];
      for (const file of files) uploads.push({ name: file.name, ...(await uploadMedia(file)) });
      await call("addStickers", uploads);
      if (target === request() && currentMode() === "stickers") jump("stickers-user");
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Couldn’t add stickers");
    } finally {
      setUploading(false);
    }
  };

  const closeTones = () => {
    setTones(false);
    toneButton?.focus();
  };

  const zones = () =>
    [
      media() && tabs ? { container: tabs, target: tabs.querySelector<HTMLElement>(".picker-tab.active") } : undefined,
      ...[...panel.querySelectorAll<HTMLElement>(".gif-key input, .gif-key a, .gif-key button")].map((element) => ({
        container: element,
        target: element,
      })),
      canSearch() ? { container: search, target: search } : undefined,
      toneWrap?.isConnected ? { container: toneWrap, target: toneButton } : undefined,
      addButton?.isConnected ? { container: addButton, target: addButton } : undefined,
      currentMode() !== "gifs" && rail.querySelector(".picker-rail-item")
        ? {
            container: rail,
            target: rail.querySelector<HTMLElement>(".picker-rail-item.active") ?? rail.querySelector<HTMLElement>(".picker-rail-item"),
          }
        : undefined,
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
    const items = [...rail.querySelectorAll<HTMLElement>(".picker-rail-item")];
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
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const options = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")];
    const index = options.indexOf(document.activeElement as HTMLElement);
    options[Math.min(options.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (arrowKeys.includes(event.key)) {
      event.preventDefault();
      if (currentMode() === "gifs") return gifs?.move(event.key);
      move(event.key);
      scrollToActive();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (currentMode() === "gifs") gifs?.choose();
      else choose(activeItem(), event.shiftKey);
    }
  };

  createEffect(
    on(request, (next) => {
      if (!next) {
        setTones(false);
        restoreFocus?.focus();
        restoreFocus = undefined;
        return;
      }
      setSheet(phone());
      if (!sheet()) {
        if (!panel.contains(document.activeElement))
          restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
        const width = Math.min(panelWidth, innerWidth - 16);
        const height = Math.min(panelHeight, innerHeight - 16);
        const frame = (next.frame ?? next.anchor).getBoundingClientRect();
        setBox({ ...place(frame, width, height, next.side ?? "top"), width, height });
      }
      setQuery("");
      setActive(0);
      if (grid) grid.scrollTop = 0;
      trackScroll();
      focusSearch();
      requestAnimationFrame(measure);
      if (!sheet()) {
        const stop = dismiss(
          () => panel,
          () => next.anchor,
          () => setRequest(undefined),
          () => (tones() ? closeTones() : setRequest(undefined)),
        );
        onCleanup(stop);
        return;
      }
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (docked()) {
        document.documentElement.classList.add("picker-docked");
        onCleanup(() => document.documentElement.classList.remove("picker-docked"));
      }
      const outside = (event: MouseEvent) => {
        const path = event.composedPath();
        if (!path.includes(panel) && !path.includes(next.anchor)) setRequest(undefined);
      };
      addEventListener("click", outside);
      onCleanup(() => removeEventListener("click", outside));
      onCleanup(closeOnBack(() => setRequest(undefined)));
      onCleanup(closeOnNavigate(() => setRequest(undefined)));
      onCleanup(closeOnEscape(() => (tones() ? closeTones() : setRequest(undefined))));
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

  createEffect(() => {
    if (tones()) onCleanup(closeOnBack(closeTones));
  });

  createEffect(
    on(tones, (open) => open && requestAnimationFrame(() => toneWrap?.querySelector<HTMLElement>(".picker-tones .active")?.focus()), {
      defer: true,
    }),
  );

  createEffect(
    on(current, () => rail.querySelector(".picker-rail-item.active")?.scrollIntoView({ block: "nearest" }), { defer: true }),
  );

  createEffect(
    on(sections, () =>
      requestAnimationFrame(() => {
        trackScroll();
        measure();
      }),
    ),
  );

  return (
    <div
      ref={panel}
      class="picker"
      classList={{ "picker-sheet": sheet() && !docked(), "picker-dock": docked(), "picker-media": media() }}
      data-mode={currentMode()}
      hidden={!request()}
      style={
        sheet()
          ? undefined
          : { left: `${box().left}px`, top: `${box().top}px`, width: `${box().width}px`, height: `${box().height}px` }
      }
      role="dialog"
      aria-label="Emoji"
      onKeyDown={onPanelKeyDown}
    >
      <header class="picker-head">
        <Show when={media()}>
          <div class="picker-tabs" role="tablist" aria-label="Picker" ref={tabs} onKeyDown={onTabsKeyDown}>
            <For each={visibleModes()}>
              {(item) => (
                <button
                  type="button"
                  role="tab"
                  class="picker-tab"
                  classList={{ active: currentMode() === item.id }}
                  aria-selected={currentMode() === item.id}
                  tabIndex={-1}
                  onClick={() => switchMode(item.id)}
                >
                  {item.label}
                </button>
              )}
            </For>
          </div>
        </Show>
        <div class="picker-tools">
          <label class="picker-search" classList={{ disabled: !canSearch() }}>
            <input
              ref={search}
              value={query()}
              disabled={!canSearch()}
              placeholder={placeholder()}
              aria-label={placeholders[currentMode()]}
              aria-activedescendant={activeItem() ? `picker-item-${active()}` : undefined}
              onInput={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={onSearchKeyDown}
            />
            <Show when={query()} fallback={<Search size={18} />}>
              <button
                type="button"
                class="picker-clear"
                aria-label="Clear search"
                title="Clear search"
                tabIndex={-1}
                onClick={() => {
                  setQuery("");
                  search.focus();
                }}
              >
                <X size={18} />
              </button>
            </Show>
          </label>
          <Show when={currentMode() === "emoji"}>
            <span class="picker-tone-wrap" ref={toneWrap}>
              <button
                ref={toneButton}
                type="button"
                class="picker-tone"
                classList={{ open: tones() }}
                title="Skin tone"
                aria-label="Skin tone"
                aria-expanded={tones()}
                tabIndex={-1}
                onClick={() => setTones(!tones())}
              >
                <Emoji emoji={toneHands[tone()]!} />
              </button>
              <Show when={tones()}>
                <div class="picker-tones" role="listbox" aria-label="Skin tone" onKeyDown={onTonesKeyDown}>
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
                        <Emoji emoji={hand} />
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </span>
          </Show>
          <Show when={currentMode() !== "gifs"}>
            <input hidden type="file" ref={stickerInput} accept="image/*" multiple onChange={uploadStickers} />
            <button
              ref={addButton}
              type="button"
              class="button primary picker-add"
              tabIndex={-1}
              onClick={addEmoji}
              disabled={currentMode() === "stickers" && uploading()}
            >
              <Show when={currentMode() === "stickers"} fallback={<SmilePlus size={18} />}>
                <Sticker size={18} />
              </Show>
              <span>{currentMode() === "stickers" ? (uploading() ? "Adding…" : "Add Sticker") : "Add Emoji"}</span>
            </button>
          </Show>
        </div>
        <Show when={currentMode() === "stickers" && uploadError()}>
          <span class="field-error" role="alert">{uploadError()}</span>
        </Show>
      </header>
      <nav class="picker-rail" aria-label="Categories" ref={rail} hidden={currentMode() === "gifs" || !browse().length} onKeyDown={onRailKeyDown}>
        <For each={browse()}>
          {(section, index) => (
            <>
              <Show when={section.kind === "unicode" && browse()[index() - 1]?.kind === "pack"}>
                <hr class="picker-rail-rule" />
              </Show>
              <button
                type="button"
                class="picker-rail-item"
                classList={{ active: current() === section.id, "picker-rail-pack": section.kind === "pack" }}
                title={section.title}
                aria-label={section.title}
                tabIndex={-1}
                onClick={() => jump(section.id)}
              >
                <span class="picker-rail-icon">{section.icon(section.kind === "pack" ? 32 : 20)}</span>
              </button>
            </>
          )}
        </For>
      </nav>
      <Show
        when={currentMode() !== "gifs"}
        fallback={
          <div class="picker-main">
            <GifPanel query={query()} onSend={chooseGif} ref={(handle) => (gifs = handle)} />
          </div>
        }
      >
        <div class="picker-main">
          <div class="picker-grid" ref={grid} onScroll={trackScroll} role="listbox" aria-label={placeholders[currentMode()]}>
            <Show when={currentMode() === "stickers" || emojis()}>
              <Show
                when={currentMode() !== "stickers" || stickerSections().length}
                fallback={<PickerEmpty icon={<Sticker size={32} />} text="No sticker packs yet" />}
              >
                <Show
                  when={sections().length}
                  fallback={<PickerEmpty icon={<SearchX size={32} />} text={emptyText()} />}
                >
                  <For each={sections()}>
                    {(section, sectionIndex) => (
                      <section
                        class="picker-section"
                        classList={{ collapsed: isCollapsed(section) }}
                        data-section={section.id}
                        style={{ "--rows": Math.ceil(lists()[sectionIndex()]!.length / cellColumns()) }}
                      >
                        <Show when={section.kind !== "search"}>
                          <button
                            type="button"
                            class="picker-section-head"
                            aria-expanded={!isCollapsed(section)}
                            tabIndex={-1}
                            onClick={() => collapse(section.id, sectionIndex())}
                          >
                            <span class="picker-section-icon">{section.icon(16)}</span>
                            <span class="picker-section-title">{section.title}</span>
                            <ChevronDown size={16} class="picker-section-chevron" />
                          </button>
                        </Show>
                        <Show when={!isCollapsed(section)}>
                          <div class="picker-cells">
                            <For each={section.items}>
                              {(item, index) => {
                                const flatIndex = () => offsets()[sectionIndex()]! + index();
                                return (
                                  <button
                                    type="button"
                                    id={`picker-item-${flatIndex()}`}
                                    data-index={flatIndex()}
                                    class="picker-cell"
                                    classList={{ active: active() === flatIndex() }}
                                    role="option"
                                    aria-label={item.pick().label}
                                    aria-selected={active() === flatIndex()}
                                    tabIndex={-1}
                                    onPointerMove={() => active() !== flatIndex() && setActive(flatIndex())}
                                    onClick={(event) => choose(item, event.shiftKey || docked())}
                                  >
                                    <Glyph picked={item.pick()} size={item.sticker ? 84 : 32} />
                                  </button>
                                );
                              }}
                            </For>
                          </div>
                        </Show>
                      </section>
                    )}
                  </For>
                </Show>
              </Show>
            </Show>
          </div>
          <footer class="picker-preview" hidden={!browse().length}>
            <Show when={preview()}>
              {(picked) => (
                <>
                  <Glyph picked={picked()} size={32} />
                  <div class="picker-preview-text">
                    <strong>{picked().shortcode ? `:${picked().shortcode}:` : picked().label}</strong>
                    <Show when={previewSource()}>{(source) => <span>from {source().name}</span>}</Show>
                  </div>
                  <Show when={previewSource()}>
                    {(source) => (
                      <span class="picker-preview-source" title={source().name}>
                        <CustomEmoji url={source().icon} label={source().name} size={28} />
                      </span>
                    )}
                  </Show>
                </>
              )}
            </Show>
          </footer>
        </div>
      </Show>
    </div>
  );
}

function PickerEmpty(props: { icon: JSX.Element; text: string }) {
  return (
    <div class="picker-empty">
      {props.icon}
      <span>{props.text}</span>
    </div>
  );
}
