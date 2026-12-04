export const MAX_ATTACHMENTS = 10;
// OpenTodo's default per-file limit; the server enforces its own configured value.
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const PENDING_PREFIX = "local-";
const PENDING_EMBED = /!\[(?:\\.|[^\]\\\n])*\]\(attachment:(local-[A-Za-z0-9_-]+)\)/g;

export function isInlineImage(type: string): boolean {
  return INLINE_IMAGE_TYPES.has(type);
}

export function pendingAttachmentId(uuid: string): string {
  return `${PENDING_PREFIX}${uuid}`;
}

/** The Markdown OpenTodo uses to show a picture stored with a note. */
export function imageEmbed(name: string, id: string): string {
  const alt = name.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
  return `![${alt}](attachment:${id})`;
}

export function referencedAttachmentIds(body: string): Set<string> {
  return new Set([...body.matchAll(PENDING_EMBED)].map((match) => match[1]!));
}

/**
 * The body to send: pictures already uploaded point at their server IDs, and the
 * ones still waiting are left out so the server never holds a broken reference.
 */
export function resolveEmbeds(body: string, uploaded: ReadonlyMap<string, string>): string {
  return body.split("\n").flatMap((line) => {
    let removed = false;
    const next = line.replace(PENDING_EMBED, (embed, id: string) => {
      const serverId = uploaded.get(id);
      if (serverId) return embed.replace(`attachment:${id})`, `attachment:${serverId})`);
      removed = true;
      return "";
    });
    return removed && !next.trim() ? [] : [next];
  }).join("\n");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
