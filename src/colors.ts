const accents = ["#fabd2f", "#fe8019", "#8ec07c", "#b8bb26", "#d3869b", "#83a598", "#fb4934"];

export function colorFor(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) | 0;
  return accents[Math.abs(hash) % accents.length]!;
}
