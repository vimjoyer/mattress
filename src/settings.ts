import { createEffect, createMemo, createRoot } from "solid-js";
import { createStore } from "solid-js/store";
import { rewriteLinks, type Mirror } from "./mirrors";
import "./appearance.css";

export type Density = "cozy" | "compact" | "irc";
export type Sound = "ping" | "pop" | "chime" | "none";
export type MentionKind = "reply" | "mention" | "room" | "keyword";

export type Settings = {
  sendKey: "enter" | "ctrlEnter";
  spellcheck: boolean;
  markdown: boolean;
  replaceEmoticons: boolean;
  linkMirrors: boolean;
  mirrorRules: Mirror[];
  bigEmoji: boolean;
  emojiStyle: "twemoji" | "system";
  quickReactions: string[];
  learnReactions: boolean;
  showTypingIndicators: boolean;
  showReadReceipts: boolean;
  showJoinLeave: boolean;
  showProfileChanges: boolean;
  showHiddenEvents: boolean;
  groupMinutes: number;
  openAt: "unread" | "bottom";
  markReadOnFocus: boolean;
  openOnPress: boolean;
  confirmLeave: boolean;
  membersByDefault: boolean;
  density: Density;
  showUsernames: boolean;
  use24h: boolean;
  showSeconds: boolean;
  relativeTimes: boolean;
  roomAvatars: boolean;
  unreadStyle: "count" | "dot";
  dmSort: "activity" | "name";
  compactRoomList: boolean;
  fontScale: number;
  uiScale: number;
  saturation: number;
  highContrast: boolean;
  reduceMotion: boolean;
  autoplayMedia: boolean;
  animatedEmoji: boolean;
  imageSize: number;
  urlPreviews: boolean;
  externalEmbeds: boolean;
  encryptedUrlPreviews: boolean;
  encryptedImages: boolean;
  desktopNotifications: boolean;
  notificationPreview: boolean;
  notificationSound: Sound;
  soundVolume: number;
  sendReadReceipts: boolean;
  sendTyping: boolean;
  viewSource: boolean;
  gifSearch: boolean;
  developerMode: boolean;
  presence: "online" | "unavailable" | "offline";
  keys: Partial<Record<string, string>>;
  mentionKinds: MentionKind[];
  unreadMentionsOnly: boolean;
};

const storageKey = "mattress.settings";

export const defaults = (): Settings => ({
  sendKey: "enter",
  spellcheck: true,
  markdown: true,
  replaceEmoticons: false,
  linkMirrors: false,
  mirrorRules: [],
  bigEmoji: true,
  emojiStyle: "twemoji",
  quickReactions: ["👍", "❤️", "😂"],
  learnReactions: true,
  showTypingIndicators: true,
  showReadReceipts: true,
  showJoinLeave: true,
  showProfileChanges: true,
  showHiddenEvents: false,
  groupMinutes: 7,
  openAt: "bottom",
  markReadOnFocus: true,
  openOnPress: true,
  confirmLeave: true,
  membersByDefault: false,
  density: "cozy",
  showUsernames: false,
  use24h: !new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12,
  showSeconds: false,
  relativeTimes: false,
  roomAvatars: true,
  unreadStyle: "count",
  dmSort: "activity",
  compactRoomList: false,
  fontScale: 1,
  uiScale: 1,
  saturation: 1,
  highContrast: false,
  reduceMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
  autoplayMedia: true,
  animatedEmoji: true,
  imageSize: 320,
  urlPreviews: true,
  externalEmbeds: true,
  encryptedUrlPreviews: false,
  encryptedImages: true,
  desktopNotifications: false,
  notificationPreview: true,
  notificationSound: "ping",
  soundVolume: 0.6,
  sendReadReceipts: true,
  sendTyping: true,
  viewSource: true,
  gifSearch: true,
  developerMode: false,
  presence: "online",
  keys: {},
  mentionKinds: ["reply", "mention", "room", "keyword"],
  unreadMentionsOnly: false,
});

const load = (): Settings => {
  try {
    return { ...defaults(), ...JSON.parse(localStorage.getItem(storageKey) ?? "{}") };
  } catch {
    return defaults();
  }
};

const [settings, setSettings] = createStore(load());

export { settings };

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  setSettings(key as keyof Settings, value as never);
  localStorage.setItem(storageKey, JSON.stringify(settings));
}

addEventListener("storage", (event: StorageEvent) => {
  if (event.key === storageKey) setSettings(load());
});

export const sendKey = () => settings.sendKey;
export const outgoingText = (text: string) => settings.linkMirrors ? rewriteLinks(text, settings.mirrorRules) : text;
export const spellcheck = () => settings.spellcheck;
export const markdown = () => settings.markdown;
export const replaceEmoticons = () => settings.replaceEmoticons;
export const bigEmoji = () => settings.bigEmoji;
export const emojiStyle = () => settings.emojiStyle;
export const quickReactions = () => settings.quickReactions;
export const learnReactions = () => settings.learnReactions;
export const showTypingIndicators = () => settings.showTypingIndicators;
export const showReadReceipts = () => settings.showReadReceipts;
export const showJoinLeave = () => settings.showJoinLeave;
export const showProfileChanges = () => settings.showProfileChanges;
export const showHiddenEvents = () => settings.showHiddenEvents;
export const groupMinutes = () => settings.groupMinutes;
export const openAt = () => settings.openAt;
export const markReadOnFocus = () => settings.markReadOnFocus;
export const openOnPress = () => settings.openOnPress;
export const confirmLeave = () => settings.confirmLeave;
export const membersByDefault = () => settings.membersByDefault;
export const density = () => settings.density;
export const compactMode = () => settings.density === "compact";
export const showUsernames = () => settings.showUsernames;
export const use24h = () => settings.use24h;
export const showSeconds = () => settings.showSeconds;
export const relativeTimes = () => settings.relativeTimes;
export const roomAvatars = () => settings.roomAvatars;
export const unreadStyle = () => settings.unreadStyle;
export const dmSort = () => settings.dmSort;
export const compactRoomList = () => settings.compactRoomList;
export const fontScale = () => settings.fontScale;
export const uiScale = () => settings.uiScale;
export const saturation = () => settings.saturation;
export const highContrast = () => settings.highContrast;
export const reduceMotion = () => settings.reduceMotion;
export const autoplayMedia = () => settings.autoplayMedia;
export const animatedEmoji = () => settings.animatedEmoji;
export const imageSize = () => settings.imageSize;
export const urlPreviews = () => settings.urlPreviews;
export const externalEmbeds = () => settings.externalEmbeds;
export const encryptedUrlPreviews = () => settings.encryptedUrlPreviews;
export const encryptedImages = () => settings.encryptedImages;
export const desktopNotifications = () => settings.desktopNotifications;
export const notificationPreview = () => settings.notificationPreview;
export const notificationSound = () => settings.notificationSound;
export const soundVolume = () => settings.soundVolume;
export const sendReadReceipts = () => settings.sendReadReceipts;
export const sendTyping = () => settings.sendTyping;
export const viewSource = () => settings.viewSource;
export const gifSearch = () => settings.gifSearch;
export const developerMode = () => settings.developerMode;
export const myPresence = () => settings.presence;
export const keyOverrides = () => settings.keys;
export const mentionKinds = () => settings.mentionKinds;
export const unreadMentionsOnly = () => settings.unreadMentionsOnly;

export const { timeFormat, fullTimeFormat } = createRoot(() => {
  createEffect(() => {
    const root = document.documentElement;
    root.style.fontSize = `${fontScale() * 100}%`;
    document.body.style.zoom = uiScale() === 1 ? "" : String(uiScale());
    document.body.style.filter = saturation() === 1 ? "" : `saturate(${saturation()})`;
    root.dataset.density = density();
    root.classList.toggle("compact", compactMode());
    document.body.classList.toggle("high-contrast", highContrast());
    root.classList.toggle("reduce-motion", reduceMotion());
  });
  return {
    timeFormat: createMemo(
      () =>
        new Intl.DateTimeFormat(undefined, {
          hour: "numeric",
          minute: "2-digit",
          second: showSeconds() ? "2-digit" : undefined,
          hour12: !use24h(),
        }),
    ),
    fullTimeFormat: createMemo(
      () => new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "medium", hour12: !use24h() }),
    ),
  };
});
