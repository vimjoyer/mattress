import { sedPattern } from "./highlight";

export type Part = { text: string; kind: "same" | "removed" | "added" };

export type Sed = { body: string; parts: Part[] } | { error: string };

const unescape = (text: string) => text.replace(/\\\//g, "/");

const tokens = (text: string) => text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];

export function diff(before: string, after: string): Part[] {
  const a = tokens(before);
  const b = tokens(after);
  if (a.length * b.length > 250_000) {
    return [
      { text: before, kind: "removed" },
      { text: after, kind: "added" },
    ];
  }
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const parts: Part[] = [];
  const push = (text: string, kind: Part["kind"]) => {
    const last = parts.at(-1);
    if (last?.kind === kind) last.text += text;
    else parts.push({ text, kind });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push(a[i++]!, "same");
      j++;
    } else if (i < a.length && (j === b.length || table[i + 1]![j]! >= table[i]![j + 1]!)) {
      push(a[i++]!, "removed");
    } else {
      push(b[j++]!, "added");
    }
  }
  return parts;
}

export const isSed = (text: string) => sedPattern.test(text);

export function applySed(text: string, body: string): Sed | undefined {
  const match = sedPattern.exec(text);
  if (!match) return undefined;
  const [, find, replace, flags] = match as unknown as [string, string, string, string];
  if (!find) return { error: "Type what to replace after s/" };
  try {
    const pattern = new RegExp(unescape(find), flags);
    const next = body.replace(pattern, unescape(replace).replace(/\\n/g, "\n"));
    if (next === body) return { error: "No match in the message" };
    return { body: next, parts: diff(body, next) };
  } catch (error) {
    const message = error instanceof SyntaxError ? error.message : "";
    return { error: message.replace(/^Invalid regular expression: \/.*\/\w*: /, "") || "Invalid pattern" };
  }
}
