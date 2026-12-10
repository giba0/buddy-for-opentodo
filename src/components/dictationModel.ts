/** The recording formats the server reads, best first. */
const FORMATS = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

/** The first format this WebView can record, or null when it cannot record at all. */
export function recordingFormat(supports: (type: string) => boolean): string | null {
  return FORMATS.find(supports) ?? null;
}

/** The server takes phrases of up to a minute; Buddy stops a little before. */
export const STOP_AFTER_MS = 55_000;

/** The whole seconds the server is told a recording lasted: at least one, at most sixty. */
export function recordedSeconds(milliseconds: number): number {
  return Math.min(60, Math.max(1, Math.ceil(milliseconds / 1000)));
}

/** The line with the dictated words after what was already written. */
export function withDictation(line: string, text: string): string {
  const words = text.trim();
  if (!words) return line;
  return line.trim() ? `${line.trimEnd()} ${words}` : words;
}
