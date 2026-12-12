import { escapeHtml } from "./markdown";
import { messageText } from "./html";

export function copyMessages(event: ClipboardEvent & { currentTarget: HTMLElement }) {
  const selection = getSelection();
  if (!event.clipboardData || !selection || selection.isCollapsed || event.defaultPrevented) return;
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
  const ranges = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index));
  const timeline = event.currentTarget.querySelectorAll(".timeline-content");
  const container = [...timeline].find((node) => ranges.every((range) => node.contains(range.commonAncestorContainer)));
  if (!container) return;

  const messages: { sender: string; text: string }[] = [];
  for (const body of container.querySelectorAll(".message-main > .body")) {
    const parts: string[] = [];
    for (const range of ranges) {
      if (!range.intersectsNode(body)) continue;
      const part = range.cloneRange();
      if (!body.contains(part.startContainer)) part.setStart(body, 0);
      if (!body.contains(part.endContainer)) part.setEnd(body, body.childNodes.length);
      parts.push(messageText(part.cloneContents()));
    }
    const text = parts.join("");
    if (text) messages.push({ sender: body.closest<HTMLElement>(".message")?.dataset.sender ?? "", text });
  }
  if (!messages.length) return;
  const named = messages.length > 1;
  const plain = messages.map(({ sender, text }) => named ? `${sender}: ${text}` : text);
  const html = messages.map(({ sender, text }) => {
    const label = named ? `<strong>${escapeHtml(sender)}:</strong> ` : "";
    return `<div>${label}${escapeHtml(text).replace(/\n/g, "<br>")}</div>`;
  });
  event.clipboardData.setData("text/plain", plain.join("\n"));
  event.clipboardData.setData("text/html", html.join(""));
  event.preventDefault();
}
