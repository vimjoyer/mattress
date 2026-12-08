import { keyOverrides, sendKey, setSetting } from "./settings";

export const isMac = String(navigator.platform ?? "").startsWith("Mac");

export type KeyGroup = "Navigation" | "Room" | "Composer" | "Selected message";

export const keyGroups: KeyGroup[] = ["Navigation", "Room", "Composer", "Selected message"];

export type ActionId =
  | "switcher"
  | "previousRoom"
  | "nextRoom"
  | "previousUnread"
  | "nextUnread"
  | "previousSpace"
  | "nextSpace"
  | "mentions"
  | "searchRoom"
  | "searchAll"
  | "settings"
  | "shortcuts"
  | "markRead"
  | "markAllRead"
  | "scrollUp"
  | "scrollDown"
  | "oldestUnread"
  | "focusComposer"
  | "members"
  | "pins"
  | "upload"
  | "emoji"
  | "gifs"
  | "stickers";

export type KeyAction = { id: ActionId; label: string; group: KeyGroup; keys: string };

export type FixedKey = { label: string; group: KeyGroup; keys: string[] };

export const keyActions: KeyAction[] = [
  { id: "switcher", label: "Quick switcher", group: "Navigation", keys: "Mod+K" },
  { id: "previousRoom", label: "Previous room", group: "Navigation", keys: "Alt+ArrowUp" },
  { id: "nextRoom", label: "Next room", group: "Navigation", keys: "Alt+ArrowDown" },
  { id: "previousUnread", label: "Previous unread room", group: "Navigation", keys: "Alt+Shift+ArrowUp" },
  { id: "nextUnread", label: "Next unread room", group: "Navigation", keys: "Alt+Shift+ArrowDown" },
  { id: "previousSpace", label: "Previous space", group: "Navigation", keys: "Mod+Shift+ArrowUp" },
  { id: "nextSpace", label: "Next space", group: "Navigation", keys: "Mod+Shift+ArrowDown" },
  { id: "mentions", label: "Mentions", group: "Navigation", keys: "Mod+I" },
  { id: "searchRoom", label: "Search this room", group: "Navigation", keys: "Mod+F" },
  { id: "searchAll", label: "Search all rooms", group: "Navigation", keys: "Mod+Shift+F" },
  { id: "settings", label: "Settings", group: "Navigation", keys: "Mod+," },
  { id: "shortcuts", label: "Keyboard shortcuts", group: "Navigation", keys: "Mod+/" },
  { id: "markRead", label: "Mark room read", group: "Room", keys: "Escape" },
  { id: "markAllRead", label: "Mark all rooms in space read", group: "Room", keys: "Mod+Shift+M" },
  { id: "scrollUp", label: "Scroll up", group: "Room", keys: "PageUp" },
  { id: "scrollDown", label: "Scroll down", group: "Room", keys: "PageDown" },
  { id: "oldestUnread", label: "Jump to oldest unread", group: "Room", keys: "Shift+PageUp" },
  { id: "members", label: "Member list", group: "Room", keys: "Mod+U" },
  { id: "pins", label: "Pinned messages", group: "Room", keys: "Mod+P" },
  { id: "focusComposer", label: "Focus the composer", group: "Composer", keys: "Tab" },
  { id: "upload", label: "Upload files", group: "Composer", keys: "Mod+Shift+U" },
  { id: "emoji", label: "Emoji picker", group: "Composer", keys: "Mod+E" },
  { id: "gifs", label: "GIF picker", group: "Composer", keys: "Mod+G" },
  { id: "stickers", label: "Sticker picker", group: "Composer", keys: "Mod+S" },
];

export const fixedKeys = (): FixedKey[] => [
  { label: "Move the focused space", group: "Navigation", keys: ["Alt+ArrowUp", "Alt+ArrowDown"] },
  { label: "Send", group: "Composer", keys: [sendKey() === "ctrlEnter" ? "Mod+Enter" : "Enter"] },
  { label: "New line", group: "Composer", keys: ["Shift+Enter"] },
  { label: "Edit your last message", group: "Composer", keys: ["ArrowUp"] },
  { label: "Select the last message", group: "Composer", keys: ["Shift+ArrowUp"] },
  { label: "Cancel reply or edit", group: "Composer", keys: ["Escape"] },
  { label: "Bold selection", group: "Composer", keys: ["Mod+B"] },
  { label: "Italic selection", group: "Composer", keys: ["Mod+I"] },
  { label: "Code selection", group: "Composer", keys: ["Mod+E"] },
  { label: "Accept suggestion", group: "Composer", keys: ["Tab"] },
  { label: "Mention someone", group: "Composer", keys: ["@"] },
  { label: "Link a room", group: "Composer", keys: ["#"] },
  { label: "Emoji by shortcode", group: "Composer", keys: [":"] },
  { label: "Previous or next message", group: "Selected message", keys: ["ArrowUp", "ArrowDown"] },
  { label: "Edit", group: "Selected message", keys: ["E"] },
  { label: "Reply", group: "Selected message", keys: ["R"] },
  { label: "Reply in thread", group: "Selected message", keys: ["T"] },
  { label: "Pin or unpin", group: "Selected message", keys: ["P"] },
  { label: "Add reaction", group: "Selected message", keys: ["Plus"] },
  { label: "Copy text", group: "Selected message", keys: ["C"] },
  { label: "Delete", group: "Selected message", keys: ["Delete", "Backspace"] },
  { label: "Delete without asking", group: "Selected message", keys: ["Shift+Delete"] },
  { label: "Back to the composer", group: "Selected message", keys: ["Escape"] },
  { label: "Mark unread from a message", group: "Selected message", keys: ["Alt+Click"] },
];

const defaults = new Map(keyActions.map((action) => [action.id, action.keys]));

export const bindingOf = (id: ActionId) => keyOverrides()[id] ?? defaults.get(id)!;

export const isChanged = (id: ActionId) => bindingOf(id) !== defaults.get(id);

export const actionFor = (combo: string) => keyActions.find((action) => bindingOf(action.id) === combo);

export function bind(id: ActionId, combo: string) {
  setSetting("keys", { ...keyOverrides(), [id]: combo === defaults.get(id) ? undefined : combo });
}

export const resetKeys = () => setSetting("keys", Object.fromEntries(keyActions.map((action) => [action.id, undefined])));

const codeNames: Record<string, string> = {
  Slash: "/",
  Comma: ",",
  Period: ".",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Backslash: "\\",
  Space: "Space",
  NumpadAdd: "Plus",
};

const modifierKeys = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "OS"]);

export function modifiersOf(event: KeyboardEvent) {
  return [
    (isMac ? event.metaKey : event.ctrlKey) && "Mod",
    isMac && event.ctrlKey && "Ctrl",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
  ].filter((part): part is string => !!part);
}

export function keyName(event: KeyboardEvent) {
  if (modifierKeys.has(event.key)) return undefined;
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
  if (/^Digit\d$/.test(event.code)) return event.code.slice(5);
  if (codeNames[event.code]) return codeNames[event.code];
  if (event.key === "+") return "Plus";
  if (event.key === "Esc") return "Escape";
  return event.key.length === 1 ? event.key.toUpperCase() : event.key;
}

export function comboOf(event: KeyboardEvent) {
  const key = keyName(event);
  if (!key || (!isMac && event.metaKey)) return undefined;
  return [...modifiersOf(event), key].join("+");
}

export const hasModifier = (combo: string) => /^(Mod|Ctrl|Alt)\+/.test(combo);

const macNames: Record<string, string> = { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧" };

const names: Record<string, string> = {
  Mod: "Ctrl",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Escape: "Esc",
  PageUp: "Page Up",
  PageDown: "Page Down",
  Plus: "+",
  Delete: "Del",
};

export const keyParts = (combo: string) =>
  combo.split("+").map((part) => (isMac && macNames[part]) || names[part] || part);

export const keyLabel = (combo: string) => keyParts(combo).join(isMac ? "" : "+");
