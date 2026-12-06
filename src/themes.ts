import { createSignal } from "solid-js";

type Palette = {
  "bg-deep": string;
  bg: string;
  "bg-mid": string;
  body: string;
  surface: string;
  "surface-raised": string;
  line: string;
  gray: string;
  text: string;
  "text-body": string;
  "text-soft": string;
  "text-faint": string;
  orange: string;
  green: string;
  aqua: string;
  blue: string;
  purple: string;
  yellow: string;
  red: string;
  accent: string;
  "accent-ink": string;
  primary: string;
  "primary-ink": string;
  "danger-ink": string;
  panel: string;
  footer: string;
  floating: string;
  hover: string;
};

export type Theme = { id: string; name: string; palette: Palette };

const gruvboxAccents = {
  orange: "#fe8019",
  green: "#b8bb26",
  aqua: "#8ec07c",
  blue: "#83a598",
  purple: "#d3869b",
  yellow: "#fabd2f",
  red: "#fb4934",
};

const gruvboxText = {
  gray: "#928374",
  text: "#fbf1c7",
  "text-body": "#ebdbb2",
  "text-soft": "#d5c4a1",
  "text-faint": "#b0a18d",
};

export const themes: Theme[] = [
  {
    id: "mattress",
    name: "Mattress",
    palette: {
      "bg-deep": "#121212",
      bg: "#181818",
      "bg-mid": "#1f1f1f",
      body: "#222222",
      surface: "#262626",
      "surface-raised": "#303030",
      line: "#3a3935",
      ...gruvboxText,
      ...gruvboxAccents,
      accent: "#fabd2f",
      "accent-ink": "#181818",
      primary: "#b8bb26",
      "primary-ink": "#181818",
      "danger-ink": "#181818",
      panel: "#1c1c1c",
      footer: "#161616",
      floating: "#111111",
      hover: "rgb(255 255 255 / 0.04)",
    },
  },
  {
    id: "gruvbox",
    name: "Gruvbox",
    palette: {
      "bg-deep": "#1d2021",
      bg: "#282828",
      "bg-mid": "#2e2c2b",
      body: "#32302f",
      surface: "#3c3836",
      "surface-raised": "#504945",
      line: "#665c54",
      ...gruvboxText,
      ...gruvboxAccents,
      accent: "#fabd2f",
      "accent-ink": "#282828",
      primary: "#b8bb26",
      "primary-ink": "#282828",
      "danger-ink": "#282828",
      panel: "#32302f",
      footer: "#2a2827",
      floating: "#1d2021",
      hover: "rgb(251 241 199 / 0.05)",
    },
  },
  {
    id: "nord",
    name: "Nord",
    palette: {
      "bg-deep": "#242933",
      bg: "#2e3440",
      "bg-mid": "#323846",
      body: "#353c4a",
      surface: "#3b4252",
      "surface-raised": "#434c5e",
      line: "#4c566a",
      gray: "#8891a5",
      text: "#eceff4",
      "text-body": "#e5e9f0",
      "text-soft": "#d8dee9",
      "text-faint": "#a7b1c2",
      orange: "#d08770",
      green: "#a3be8c",
      aqua: "#8fbcbb",
      blue: "#81a1c1",
      purple: "#b48ead",
      yellow: "#ebcb8b",
      red: "#bf616a",
      accent: "#88c0d0",
      "accent-ink": "#2e3440",
      primary: "#88c0d0",
      "primary-ink": "#2e3440",
      "danger-ink": "#ffffff",
      panel: "#2a303b",
      footer: "#272c36",
      floating: "#242933",
      hover: "rgb(236 239 244 / 0.05)",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    palette: {
      "bg-deep": "#13131a",
      bg: "#1a1b26",
      "bg-mid": "#1e202e",
      body: "#202233",
      surface: "#24283b",
      "surface-raised": "#2f3549",
      line: "#3b4261",
      gray: "#737aa2",
      text: "#c0caf5",
      "text-body": "#c0caf5",
      "text-soft": "#a9b1d6",
      "text-faint": "#9aa5ce",
      orange: "#ff9e64",
      green: "#9ece6a",
      aqua: "#73daca",
      blue: "#7aa2f7",
      purple: "#bb9af7",
      yellow: "#e0af68",
      red: "#f7768e",
      accent: "#7aa2f7",
      "accent-ink": "#1a1b26",
      primary: "#7aa2f7",
      "primary-ink": "#1a1b26",
      "danger-ink": "#1a1b26",
      panel: "#16161e",
      footer: "#14141b",
      floating: "#101016",
      hover: "rgb(192 202 245 / 0.05)",
    },
  },
  {
    id: "dracula",
    name: "Dracula",
    palette: {
      "bg-deep": "#191a21",
      bg: "#282a36",
      "bg-mid": "#2b2d3a",
      body: "#2f3140",
      surface: "#343746",
      "surface-raised": "#424450",
      line: "#44475a",
      gray: "#8a8fb3",
      text: "#f8f8f2",
      "text-body": "#f8f8f2",
      "text-soft": "#e2e2dc",
      "text-faint": "#bdbdc9",
      orange: "#ffb86c",
      green: "#50fa7b",
      aqua: "#8be9fd",
      blue: "#9aa8ff",
      purple: "#ff79c6",
      yellow: "#f1fa8c",
      red: "#ff5555",
      accent: "#bd93f9",
      "accent-ink": "#191a21",
      primary: "#bd93f9",
      "primary-ink": "#191a21",
      "danger-ink": "#191a21",
      panel: "#21222c",
      footer: "#1e1f29",
      floating: "#191a21",
      hover: "rgb(248 248 242 / 0.05)",
    },
  },
  {
    id: "catppuccin",
    name: "Catppuccin",
    palette: {
      "bg-deep": "#11111b",
      bg: "#1e1e2e",
      "bg-mid": "#232334",
      body: "#262637",
      surface: "#313244",
      "surface-raised": "#45475a",
      line: "#585b70",
      gray: "#7f849c",
      text: "#cdd6f4",
      "text-body": "#cdd6f4",
      "text-soft": "#bac2de",
      "text-faint": "#a6adc8",
      orange: "#fab387",
      green: "#a6e3a1",
      aqua: "#94e2d5",
      blue: "#89b4fa",
      purple: "#f5c2e7",
      yellow: "#f9e2af",
      red: "#f38ba8",
      accent: "#cba6f7",
      "accent-ink": "#11111b",
      primary: "#cba6f7",
      "primary-ink": "#11111b",
      "danger-ink": "#11111b",
      panel: "#181825",
      footer: "#151521",
      floating: "#11111b",
      hover: "rgb(205 214 244 / 0.05)",
    },
  },
  {
    id: "big-cord",
    name: "Big Cord",
    palette: {
      "bg-deep": "#1e1f22",
      bg: "#313338",
      "bg-mid": "#2e3035",
      body: "#2b2d31",
      surface: "#383a40",
      "surface-raised": "#404249",
      line: "#4e5058",
      gray: "#949ba4",
      text: "#f2f3f5",
      "text-body": "#dbdee1",
      "text-soft": "#b5bac1",
      "text-faint": "#949ba4",
      orange: "#f0b232",
      green: "#23a55a",
      aqua: "#1abc9c",
      blue: "#00a8fc",
      purple: "#eb459e",
      yellow: "#fee75c",
      red: "#f23f43",
      accent: "#5865f2",
      "accent-ink": "#ffffff",
      primary: "#5865f2",
      "primary-ink": "#ffffff",
      "danger-ink": "#ffffff",
      panel: "#2b2d31",
      footer: "#232428",
      floating: "#111214",
      hover: "rgb(78 80 88 / 0.3)",
    },
  },
];

const storageKey = "mattress.theme";
const backgroundKey = "mattress.background";

const find = (id: string | null) => themes.find((theme) => theme.id === id) ?? themes[0]!;

const [theme, setThemeSignal] = createSignal(find(localStorage.getItem(storageKey)));

export { theme };

export function applyTheme(next: Theme) {
  const root = document.documentElement.style;
  for (const [token, value] of Object.entries(next.palette)) root.setProperty(`--${token}`, value);
  root.background = next.palette.bg;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next.palette.bg);
}

export function setTheme(id: string) {
  const next = find(id);
  setThemeSignal(next);
  localStorage.setItem(storageKey, next.id);
  localStorage.setItem(backgroundKey, next.palette.bg);
  applyTheme(next);
}

applyTheme(theme());
