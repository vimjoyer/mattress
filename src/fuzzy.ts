export type FuzzyMatch = { score: number; marks: number[] };

const boundary = /[\s_\-#@:.!/]/;

export function fuzzy(text: string, query: string): FuzzyMatch | undefined {
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase().replace(/\s+/g, "");
  if (!needle) return { score: 0, marks: [] };
  const marks: number[] = [];
  let score = 0;
  let from = 0;
  for (const char of needle) {
    const index = haystack.indexOf(char, from);
    if (index < 0) return undefined;
    const atBoundary = index === 0 || boundary.test(haystack[index - 1]!);
    score += index === marks.at(-1)! + 1 ? 4 : atBoundary ? 3 : 1;
    score -= Math.min(index - from, 6) * 0.15;
    marks.push(index);
    from = index + 1;
  }
  if (haystack.startsWith(needle)) score += 8;
  return { score: score - haystack.length * 0.02, marks };
}

export function best(texts: string[], query: string) {
  return texts.reduce<(FuzzyMatch & { index: number }) | undefined>((top, text, index) => {
    const match = fuzzy(text, query);
    return match && (!top || match.score > top.score) ? { ...match, index } : top;
  }, undefined);
}

export function splitMarks(text: string, marks: number[]) {
  const marked = new Set(marks);
  return text.split("").reduce<{ text: string; mark: boolean }[]>((parts, char, index) => {
    const mark = marked.has(index);
    const last = parts.at(-1);
    if (last && last.mark === mark) last.text += char;
    else parts.push({ text: char, mark });
    return parts;
  }, []);
}
