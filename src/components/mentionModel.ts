/** Naming people in a comment: finding the `@` being typed, inserting a name, and which names a text holds. */

export type Mentionable = { id: string; name: string; you: boolean };

/** The longest name looked for after an `@`. */
const MAX_QUERY = 40;

/** The `@` word being typed just before the caret, if any. It starts the text or follows a space. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1]!)) return null;
  const query = before.slice(at + 1);
  if (query.length > MAX_QUERY || query.includes("\n")) return null;
  return { start: at, query };
}

/** The people a typed word can mean, names that start with it first. Never yourself. */
export function suggestPeople(people: readonly Mentionable[], query: string): Mentionable[] {
  const wanted = query.trim().toLowerCase();
  const others = people.filter((person) => !person.you);
  const starts = others.filter((person) => person.name.toLowerCase().startsWith(wanted));
  const inside = others.filter((person) => !starts.includes(person) && person.name.toLowerCase().includes(wanted));
  return [...starts, ...inside].slice(0, 6);
}

/** Puts `@Name ` where the typed word was. */
export function insertMention(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const inserted = `@${name} `;
  return { text: text.slice(0, start) + inserted + text.slice(caret), caret: start + inserted.length };
}

const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where each person's `@Name` stands in a text; the longest name wins where two overlap. */
export function mentionSpans(text: string, people: readonly Mentionable[]): { start: number; end: number; person: Mentionable }[] {
  const named = [...people].sort((a, b) => b.name.length - a.name.length);
  const spans: { start: number; end: number; person: Mentionable }[] = [];
  for (const person of named) {
    const pattern = new RegExp(`(^|\\s)@${escape(person.name)}(?![\\p{L}\\p{N}_])`, "giu");
    for (const found of text.matchAll(pattern)) {
      const start = found.index + found[1]!.length;
      const end = start + 1 + person.name.length;
      if (!spans.some((span) => start < span.end && end > span.start)) spans.push({ start, end, person });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** The accounts a text names, once each. */
export function mentionIds(text: string, people: readonly Mentionable[]): string[] {
  const ids: string[] = [];
  for (const span of mentionSpans(text, people)) if (!ids.includes(span.person.id)) ids.push(span.person.id);
  return ids;
}

/** A text cut into plain pieces and names, to draw the names apart. */
export function mentionParts(text: string, people: readonly Mentionable[]): { text: string; mention: boolean }[] {
  const parts: { text: string; mention: boolean }[] = [];
  let at = 0;
  for (const span of mentionSpans(text, people)) {
    if (span.start > at) parts.push({ text: text.slice(at, span.start), mention: false });
    parts.push({ text: text.slice(span.start, span.end), mention: true });
    at = span.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), mention: false });
  return parts;
}
