import type { HLJSApi, LanguageFn } from "highlight.js";

type Loader = () => Promise<{ default: LanguageFn }>;

const loaders: Record<string, Loader> = {
  bash: () => import("highlight.js/lib/languages/bash"),
  c: () => import("highlight.js/lib/languages/c"),
  cpp: () => import("highlight.js/lib/languages/cpp"),
  css: () => import("highlight.js/lib/languages/css"),
  diff: () => import("highlight.js/lib/languages/diff"),
  dockerfile: () => import("highlight.js/lib/languages/dockerfile"),
  go: () => import("highlight.js/lib/languages/go"),
  haskell: () => import("highlight.js/lib/languages/haskell"),
  ini: () => import("highlight.js/lib/languages/ini"),
  java: () => import("highlight.js/lib/languages/java"),
  javascript: () => import("highlight.js/lib/languages/javascript"),
  json: () => import("highlight.js/lib/languages/json"),
  kotlin: () => import("highlight.js/lib/languages/kotlin"),
  lua: () => import("highlight.js/lib/languages/lua"),
  markdown: () => import("highlight.js/lib/languages/markdown"),
  nix: () => import("highlight.js/lib/languages/nix"),
  python: () => import("highlight.js/lib/languages/python"),
  rust: () => import("highlight.js/lib/languages/rust"),
  shell: () => import("highlight.js/lib/languages/shell"),
  sql: () => import("highlight.js/lib/languages/sql"),
  typescript: () => import("highlight.js/lib/languages/typescript"),
  xml: () => import("highlight.js/lib/languages/xml"),
  yaml: () => import("highlight.js/lib/languages/yaml"),
};

const aliases: Record<string, string> = {
  cc: "cpp",
  "c++": "cpp",
  console: "shell",
  docker: "dockerfile",
  html: "xml",
  js: "javascript",
  jsx: "javascript",
  md: "markdown",
  py: "python",
  rs: "rust",
  sh: "bash",
  toml: "ini",
  ts: "typescript",
  tsx: "typescript",
  yml: "yaml",
  zsh: "bash",
};

let core: Promise<HLJSApi> | undefined;
const registered = new Map<string, Promise<boolean>>();

const loadCore = () => (core ??= import("highlight.js/lib/core").then((module) => module.default));

function register(name: string) {
  const existing = registered.get(name);
  if (existing) return existing;
  const loader = loaders[name];
  const result = loader
    ? Promise.all([loadCore(), loader()]).then(([hljs, language]) => {
        hljs.registerLanguage(name, language.default);
        return true;
      })
    : Promise.resolve(false);
  registered.set(name, result);
  return result;
}

export async function highlight(element: HTMLElement, language: string) {
  const name = aliases[language.toLowerCase()] ?? language.toLowerCase();
  if (!(await register(name).catch(() => false))) return;
  const hljs = await loadCore();
  const { value } = hljs.highlight(element.textContent ?? "", { language: name, ignoreIllegals: true });
  element.innerHTML = value;
}
