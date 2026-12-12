export type Mirror = { site: string; mirror: string };

export function domain(value: string) {
  const name = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (name.length > 253 || !name.includes(".")) return;
  if (name.split(".").some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return;
  if (!URL.canParse("https://" + name) || new URL("https://" + name).hostname !== name) return;
  return name;
}

const link = /(?<![\w@:/])https?:\/\/[^\s<>"`]+/gi;
const host = /^(https?:\/\/)([a-z0-9.-]*[a-z0-9])(?=[/?#]|[.,!?)'\]}]*$)/i;

export function rewriteLinks(text: string, rules: Mirror[]) {
  if (!rules.length || !text.includes("://")) return text;
  const mirrors = new Map(rules.map(({ site, mirror }) => [site, mirror]));
  const rewrite = (url: string) => url.replace(host, (original, protocol: string, name: string) => {
    const mirror = mirrors.get(name.toLowerCase());
    return mirror && domain(mirror) === mirror ? protocol + mirror : original;
  });
  let fence = "";
  return text.split("\n").map((line) => {
    if (/^\s*>/.test(line)) return line;
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence) && line.trim() === marker) fence = "";
      return line;
    }
    if (fence || /^(?: {4}|\t)/.test(line)) return line;
    return line.replace(/(`+).*?\1|[^`]+/g, (part) => part.startsWith("`") ? part : part.replace(link, rewrite));
  }).join("\n");
}
