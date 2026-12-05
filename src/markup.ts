export type Span = { text: string; kind?: string };

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const inlinePatterns: [string, string][] = [
  ["code", "`[^`\\n]+`"],
  ["bold", "\\*\\*(?=\\S)[^\\n]*?\\S\\*\\*"],
  ["bold", "(?<![\\w_])__(?=\\S)[^\\n]*?\\S__(?![\\w_])"],
  ["italic", "\\*(?=[^\\s*])[^\\n*]*?[^\\s*]\\*|\\*[^\\s*]\\*"],
  ["italic", "(?<![\\w_])_(?=[^\\s_])[^\\n_]*?[^\\s_]_(?![\\w_])|(?<![\\w_])_[^\\s_]_(?![\\w_])"],
  ["strike", "~~(?=\\S)[^\\n]*?\\S~~"],
  ["spoiler", "\\|\\|(?=\\S)[^\\n]*?\\S\\|\\|"],
  ["emoji", ":[\\w+-]+:"],
  ["link", "https?:\\/\\/[^\\s<]+[^\\s<.,:;\"')\\]!?]"],
];

const markerSize: Record<string, number> = { code: 1, bold: 2, italic: 1, strike: 2, spoiler: 2 };

function inline(text: string, mentions: string[], base?: string): Span[] {
  const sources = [
    ...(mentions.length ? [["mention", mentions.map(escapeRegex).join("|")] as [string, string]] : []),
    ...inlinePatterns,
  ];
  const pattern = new RegExp(sources.map(([, source]) => `(${source})`).join("|"), "g");
  const spans: Span[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index;
    const group = match.slice(1).findIndex((value) => value !== undefined);
    const kind = sources[group]![0];
    if (index > last) spans.push({ text: text.slice(last, index), kind: base });
    const size = markerSize[kind];
    const value = match[0];
    if (size) {
      spans.push({ text: value.slice(0, size), kind: "marker" });
      spans.push({ text: value.slice(size, -size), kind: base ? `${base} ${kind}` : kind });
      spans.push({ text: value.slice(-size), kind: "marker" });
    } else {
      spans.push({ text: value, kind: base ? `${base} ${kind}` : kind });
    }
    last = index + value.length;
  }
  if (last < text.length) spans.push({ text: text.slice(last), kind: base });
  return spans;
}

function line(text: string, mentions: string[]): Span[] {
  const quote = /^(\s*>\s?)(.*)$/.exec(text);
  if (quote) return [{ text: quote[1]!, kind: "marker" }, ...inline(quote[2]!, mentions, "quote")];
  const heading = /^(#{1,6}\s)(.*)$/.exec(text);
  if (heading) return [{ text: heading[1]!, kind: "marker" }, ...inline(heading[2]!, mentions, "heading")];
  const list = /^(\s*(?:[-*+]|\d+[.)])\s)(.*)$/.exec(text);
  if (list) return [{ text: list[1]!, kind: "marker" }, ...inline(list[2]!, mentions)];
  return inline(text, mentions);
}

export const sedPattern = /^s\/((?:\\.|[^\\/])*)\/((?:\\.|[^\\/])*)\/([gi]*)$/;

export function highlight(text: string, mentions: string[], command?: string): Span[] {
  const sed = sedPattern.exec(text);
  if (sed) {
    return [
      { text: "s/", kind: "marker" },
      { text: sed[1]!, kind: "removed" },
      { text: "/", kind: "marker" },
      { text: sed[2]!, kind: "added" },
      { text: `/${sed[3]}`, kind: "marker" },
    ];
  }
  if (command && text.startsWith(command)) {
    return [{ text: command, kind: "command" }, { text: text.slice(command.length), kind: "args" }];
  }
  const spans: Span[] = [];
  const lines = text.split("\n");
  let fence: string | undefined;
  lines.forEach((current, index) => {
    if (index > 0) spans.push({ text: "\n" });
    const marker = /^\s*(`{3,}|~{3,})/.exec(current)?.[1];
    if (marker && (!fence || current.trim().startsWith(fence))) {
      spans.push({ text: current, kind: "marker fence" });
      fence = fence ? undefined : marker;
    } else if (fence) {
      spans.push({ text: current, kind: "codeblock" });
    } else {
      spans.push(...line(current, mentions));
    }
  });
  return spans.filter((span) => span.text);
}
