type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** What this computer remembers about the account. Preferences such as the week's first day stay. */
export function forgetAccountChoices(store: Store): void {
  for (const key of ["buddy.workspace", "buddy.workspaces", "buddy.anytimeFolded", "buddy.hiddenCalendars"]) store.removeItem(key);
  try {
    const sidebar: unknown = JSON.parse(store.getItem("buddy.sidebar") ?? "null");
    if (sidebar && typeof sidebar === "object") store.setItem("buddy.sidebar", JSON.stringify({ ...sidebar, favourites: [], folded: [] }));
  } catch {
    store.removeItem("buddy.sidebar");
  }
}
