const PLACEHOLDER_PATTERN = /\{[A-Za-z0-9_]+\}/g;

export type TemplatePart =
  | { type: "text"; value: string }
  | { type: "placeholder"; value: string };

export function splitInterpolatedText(value: string): TemplatePart[] {
  const parts: TemplatePart[] = [];
  let cursor = 0;
  for (const match of value.matchAll(PLACEHOLDER_PATTERN)) {
    const index = match.index;
    const placeholder = match[0];
    if (index > cursor) parts.push({ type: "text", value: value.slice(cursor, index) });
    parts.push({ type: "placeholder", value: placeholder });
    cursor = index + placeholder.length;
  }
  if (cursor < value.length) parts.push({ type: "text", value: value.slice(cursor) });
  return parts;
}

export function assertPlaceholdersPreserved(source: string, translated: string): void {
  const placeholders = (value: string) => value.match(PLACEHOLDER_PATTERN) ?? [];
  if (JSON.stringify(placeholders(source)) !== JSON.stringify(placeholders(translated))) {
    throw new Error("Translation did not preserve interpolation placeholders.");
  }
}

export function chunkByCharacterLimit<T extends { text: string }>(
  entries: T[],
  characterLimit: number,
): T[][] {
  if (!Number.isInteger(characterLimit) || characterLimit < 1) {
    throw new Error("Character limit must be a positive integer.");
  }

  const batches: T[][] = [];
  let batch: T[] = [];
  let length = 0;
  for (const entry of entries) {
    if (entry.text.length > characterLimit) {
      throw new Error("A catalog string exceeds the translation service character limit.");
    }
    if (length + entry.text.length > characterLimit && batch.length > 0) {
      batches.push(batch);
      batch = [];
      length = 0;
    }
    batch.push(entry);
    length += entry.text.length;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}
