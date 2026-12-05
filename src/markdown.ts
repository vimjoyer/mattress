export type Link = { text: string; html: string };

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const inlineRules: [RegExp, string][] = [
  [/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>"],
  [/(?<![\w_])__(?=\S)(.+?)(?<=\S)__(?![\w_])/g, "<strong>$1</strong>"],
  [/\*(?=[^\s*])(.+?)(?<=[^\s*])\*/g, "<em>$1</em>"],
  [/(?<![\w_])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![\w_])/g, "<em>$1</em>"],
  [/~~(?=\S)(.+?)(?<=\S)~~/g, "<del>$1</del>"],
  [/\|\|(?=\S)(.+?)(?<=\S)\|\|/g, "<span data-mx-spoiler>$1</span>"],
];

function inline(text: string, stash: (html: string) => string): string {
  const withCode = text.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, __, code: string) =>
    stash(`<code>${escape(code.trim() || code)}</code>`),
  );
  const withLinks = withCode.replace(
    /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_, label: string, url: string) => stash(`<a href="${escape(url)}">${inline(label, stash)}</a>`),
  );
  return inlineRules.reduce((html, [pattern, replacement]) => html.replace(pattern, replacement), escape(withLinks));
}

function blocks(lines: string[], stash: (html: string) => string): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) out.push(paragraph.map((line) => inline(line, stash)).join("<br>"));
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const fence = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const end = lines.findIndex((next, at) => at > index && next.trim().startsWith(fence[1]!));
      const stop = end < 0 ? lines.length : end;
      const code = escape(lines.slice(index + 1, stop).join("\n"));
      const lang = fence[2] ? ` class="language-${escape(fence[2])}"` : "";
      out.push(`<pre><code${lang}>${code}\n</code></pre>`);
      index = stop;
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const quoted: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index]!)) {
        quoted.push(lines[index]!.replace(/^\s*> ?/, ""));
        index++;
      }
      index--;
      out.push(`<blockquote>${blocks(quoted, stash)}</blockquote>`);
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return out.reduce((html, block, index) => {
    if (index === 0) return block;
    const joiner = /^<(pre|blockquote)/.test(block) || /<\/(pre|blockquote)>$/.test(html) ? "" : "<br>";
    return html + joiner + block;
  }, "");
}

export function toHtml(source: string, links: Link[] = []) {
  const stashed: string[] = [];
  const stash = (html: string) => `\uE000${stashed.push(html) - 1}\uE001`;
  const withLinks = links.reduce(
    (text, link) => (link.text ? text.split(link.text).join(stash(link.html)) : text),
    source,
  );
  const html = blocks(withLinks.split("\n"), stash);
  const restore = (text: string): string =>
    text.replace(/\uE000(\d+)\uE001/g, (_, index: string) => restore(stashed[Number(index)]!));
  const result = restore(html);
  return result === escape(source).replace(/\n/g, "<br>") ? undefined : result;
}

export const linkHtml = (href: string, text: string) => `<a href="${escape(href)}">${escape(text)}</a>`;
