import type { Marked, TokenizerAndRendererExtension } from "marked";

export type Link = { text: string; html: string };

export const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const linkHtml = (href: string, text: string) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;

const spoiler: TokenizerAndRendererExtension = {
  name: "spoiler",
  level: "inline",
  start: (source) => source.indexOf("||"),
  tokenizer(source) {
    const match = /^\|\|(?=\S)([\s\S]*?\S)\|\|/.exec(source);
    if (!match) return undefined;
    return { type: "spoiler", raw: match[0], tokens: this.lexer.inlineTokens(match[1]!) };
  },
  renderer(token) {
    return `<span data-mx-spoiler>${this.parser.parseInline(token.tokens ?? [])}</span>`;
  },
};

let loading: Promise<Marked> | undefined;
let parser: Marked | undefined;

export function loadMarkdown() {
  loading ??= import("marked").then(({ Marked }) => {
    parser = new Marked({
      gfm: true,
      breaks: true,
      extensions: [spoiler],
      renderer: { html: ({ text }) => escapeHtml(text) },
    });
    return parser;
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

const unwrap = (html: string) => {
  const single = /^<p>([\s\S]*)<\/p>$/.exec(html);
  return single && !single[1]!.includes("<p>") ? single[1]! : html;
};

export async function toHtml(source: string, links: Link[] = []) {
  const marked = parser ?? (await loadMarkdown().catch(() => undefined));
  if (!marked) return undefined;
  const stashed: string[] = [];
  const stash = (html: string) => `\uE000${stashed.push(html) - 1}\uE001`;
  const withLinks = links.reduce(
    (text, link) => (link.text ? text.split(link.text).join(stash(link.html)) : text),
    source,
  );
  const parsed = marked.parse(withLinks, { async: false }).trim().replace(/>\n</g, "><");
  const rendered = unwrap(parsed).replace(/<br>\n/g, "<br>");
  const html = rendered.replace(/\uE000(\d+)\uE001/g, (_, index: string) => stashed[Number(index)]!);
  return html === escapeHtml(source).replace(/\n/g, "<br>") ? undefined : html;
}
