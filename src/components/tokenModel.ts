/** When a token was last used, in words: "Never used", "Just now", "5 minutes ago", "3 hours ago", "Dec 3". */
export function lastUsedText(lastUsedAt: number | null, now: number): string {
  if (!lastUsedAt) return "Never used";
  const minutes = Math.floor((now - lastUsedAt) / 60_000);
  if (minutes < 2) return "Used just now";
  if (minutes < 60) return `Used ${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Used ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `Used ${days} ${days === 1 ? "day" : "days"} ago`;
  return `Used ${new Date(lastUsedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
}

/** What a token's scope lets it do, in words. */
export function scopeText(scope: string): string {
  switch (scope) {
    case "full": return "Full access";
    case "read": return "Read only";
    case "agent": return "Assistant";
    case "admin": return "Admin";
    case "app": return "Connected app";
    default: return scope || "Unknown";
  }
}
