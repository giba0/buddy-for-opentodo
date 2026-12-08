/** Note text not saved yet. In memory only, and kept when the page is left. */
export type Saved = { text: string; version: string | null };
export type Saver = (id: string, text: string, version: string) => Promise<{ applied: boolean; version: string | null }>;

/** The note as the server holds it now. */
export type Reader = (id: string) => Promise<Saved>;

export type NoteDraft = {
  body: string;
  /** The saved text the body started from, and the version that guards replacing it. */
  base: string;
  version: string;
  /** Why the last attempt to save failed. */
  problem: string;
  queue: Promise<Saved | null>;
};

export const CHANGED_ELSEWHERE = "This note changed elsewhere, so your text was not saved. Copy it, then discard it to see the other version.";

const drafts = new Map<string, NoteDraft>();

let watcher: () => void = () => undefined;
/** One listener, told when unsaved text may have appeared or gone. */
export const watchDrafts = (listener: () => void): void => { watcher = listener; };
/** Whether any note, shown or not, holds unsaved text. */
export const anyUnsaved = (): boolean => [...drafts.keys()].some(isUnsaved);

export const draftOf = (id: string): NoteDraft | undefined => drafts.get(id);
export const dropDraft = (id: string): void => {
  drafts.delete(id);
  watcher();
};
export const isUnsaved = (id: string): boolean => {
  const draft = drafts.get(id);
  return draft !== undefined && draft.body !== draft.base;
};

export function editDraft(id: string, note: { text: string; version: string }, body: string): void {
  const draft = drafts.get(id);
  if (draft) draft.body = body;
  else if (body !== note.text) drafts.set(id, { body, base: note.text, version: note.version, problem: "", queue: Promise.resolve(null) });
  watcher();
}

/** Writes what is unsaved, one write after another. Resolves to what was saved, if anything. */
export function saveDraft(id: string, save: Saver, read: Reader): Promise<Saved | null> {
  const draft = drafts.get(id);
  if (!draft) return Promise.resolve(null);
  draft.queue = draft.queue.then(async () => {
    if (drafts.get(id) !== draft) return null;
    const sent = draft.body;
    if (sent === draft.base) {
      drafts.delete(id);
      return null;
    }
    try {
      let result = await save(id, sent, draft.version);
      if (!result.applied) {
        // The version can change while the text does not. Only a different text is someone's work.
        const now = await read(id);
        if (now.text === sent) result = { applied: true, version: now.version };
        else if (now.text === draft.base && now.version) result = await save(id, sent, now.version);
      }
      if (!result.applied) {
        draft.problem = CHANGED_ELSEWHERE;
        return null;
      }
      draft.problem = "";
      draft.base = sent;
      // Without a new version nothing more can be replaced until the note is read again.
      if (result.version) draft.version = result.version;
      if (draft.body === sent || !result.version) drafts.delete(id);
      return { text: sent, version: result.version };
    } catch (reason) {
      draft.problem = String(reason);
      return null;
    }
  }).then((saved) => {
    watcher();
    return saved;
  });
  return draft.queue;
}
