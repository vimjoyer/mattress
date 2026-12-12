import { highlight } from "./highlight";
import { emojiUrl } from "./matrix/media";
import { animatedEmoji } from "./settings";

const kept = new Set([
  "a",
  "b",
  "blockquote",
  "br",
  "caption",
  "code",
  "del",
  "details",
  "div",
  "em",
  "font",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "li",
  "ol",
  "p",
  "pre",
  "s",
  "span",
  "strike",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
]);

const dropped = new Set([
  "mx-reply",
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "noscript",
  "template",
  "title",
  "head",
  "svg",
  "math",
  "form",
  "input",
  "textarea",
  "select",
  "button",
  "video",
  "audio",
  "canvas",
]);

const safeLink = /^(https?|ftp|mailto|magnet):/i;
const hexColor = /^#[0-9a-f]{6}$/i;
const matrixTo = /^https:\/\/matrix\.to\/#\/([@#!][^/?]+)/;
const urlPattern = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g;
const maxDepth = 100;

export const isSafeLink = (href: string) => safeLink.test(href);

export function linkify(text: string): Node {
  const fragment = document.createDocumentFragment();
  text.split(urlPattern).forEach((part, index) => {
    if (!part) return;
    if (index % 2 === 0) return fragment.append(part);
    const link = document.createElement("a");
    link.href = part;
    link.target = "_blank";
    link.rel = "noreferrer noopener";
    link.textContent = part;
    fragment.append(link);
  });
  return fragment;
}

function mention(target: string, label: string, me: string) {
  const element = document.createElement("span");
  element.className = "mention";
  element.classList.toggle("own", target === me);
  element.dataset.target = target;
  element.textContent = target.startsWith("@") ? `@${label.replace(/^@/, "")}` : label;
  return element;
}

function link(source: Element, me: string): Node | undefined {
  const href = source.getAttribute("href") ?? "";
  const target = matrixTo.exec(href)?.[1];
  if (target) return mention(decodeURIComponent(target), source.textContent || target, me);
  if (!safeLink.test(href)) return undefined;
  const element = document.createElement("a");
  element.href = href;
  element.target = "_blank";
  element.rel = "noreferrer noopener";
  return element;
}

function emote(source: Element) {
  const src = source.getAttribute("src") ?? "";
  if (!src.startsWith("mxc://")) return undefined;
  const element = document.createElement("img");
  element.className = "inline-image";
  element.alt = source.getAttribute("alt") ?? "";
  element.title = source.getAttribute("title") ?? element.alt;
  void emojiUrl(src, animatedEmoji()).then((url) => url && (element.src = url));
  return element;
}

function colored(source: Element, tag: string) {
  const element = document.createElement(tag);
  const color = source.getAttribute("data-mx-color") ?? source.getAttribute("color") ?? "";
  const background = source.getAttribute("data-mx-bg-color") ?? "";
  if (hexColor.test(color)) element.style.color = color;
  if (hexColor.test(background)) element.style.backgroundColor = background;
  if (source.hasAttribute("data-mx-spoiler")) {
    element.className = "spoiler";
    element.title = source.getAttribute("data-mx-spoiler") || "Spoiler";
  }
  return element;
}

function element(source: Element, me: string): Node | undefined {
  const tag = source.tagName.toLowerCase();
  if (tag === "a") return link(source, me);
  if (tag === "img") return emote(source);
  if (tag === "font" || tag === "span") return colored(source, "span");
  const result = document.createElement(tag === "strike" ? "s" : tag);
  const language = /\blanguage-[\w-]+/.exec(source.getAttribute("class") ?? "")?.[0];
  if (tag === "code" && language) result.className = language;
  const start = Number(source.getAttribute("start"));
  if (tag === "ol" && Number.isInteger(start)) result.setAttribute("start", String(start));
  return result;
}

function copy(source: Node, target: Node, me: string, depth: number, plain: boolean) {
  if (depth > maxDepth) return;
  for (const child of source.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      target.appendChild(
        plain ? document.createTextNode(child.textContent ?? "") : linkify(child.textContent ?? ""),
      );
      continue;
    }
    if (!(child instanceof Element)) continue;
    const tag = child.tagName.toLowerCase();
    if (dropped.has(tag)) continue;
    if (!kept.has(tag)) {
      copy(child, target, me, depth + 1, plain);
      continue;
    }
    const next = element(child, me);
    if (!next) {
      copy(child, target, me, depth + 1, plain);
      continue;
    }
    target.appendChild(next);
    if (!(next instanceof HTMLElement && next.classList.contains("mention"))) {
      copy(child, next, me, depth + 1, plain || tag === "a" || tag === "code" || tag === "pre");
    }
  }
}

export function sanitize(html: string, me: string): DocumentFragment {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const fragment = document.createDocumentFragment();
  copy(parsed.body, fragment, me, 0, false);
  for (const code of fragment.querySelectorAll<HTMLElement>("pre > code[class^='language-']")) {
    void highlight(code, code.className.slice("language-".length));
  }
  return fragment;
}

export function messageText(root: DocumentFragment | HTMLElement) {
  root.querySelectorAll("mx-reply, button, svg, script, style, template").forEach((node) => node.remove());
  root.querySelectorAll("img").forEach((image) => image.replaceWith(image.alt));
  root.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  root.querySelectorAll("li").forEach((item) => item.prepend("- "));
  root.querySelectorAll("td + td, th + th").forEach((cell) => cell.before("\t"));
  root.querySelectorAll("p, div, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr, ul, ol, table").forEach((block) => {
    if (block.previousSibling && !block.previousSibling.textContent?.endsWith("\n")) block.before("\n");
    if (block.nextSibling && !block.textContent?.endsWith("\n")) block.after("\n");
  });
  return root.textContent ?? "";
}

export function plainText(html: string) {
  return messageText(new DOMParser().parseFromString(html, "text/html").body);
}
