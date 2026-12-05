const accents = ["yellow", "orange", "aqua", "green", "purple", "blue", "red"].map((name) => `var(--${name})`);

export function colorFor(id: string) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) | 0;
  return accents[Math.abs(hash) % accents.length]!;
}
