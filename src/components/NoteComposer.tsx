import { refocus } from "./refocus";
import { invoke } from "@tauri-apps/api/core";
import { Suspense, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { captureTokenAtCaret, suggestionsForToken, type CaptureSuggestion, type CaptureSuggestions } from "./captureSuggestions";
import { AttachmentChips, AttachmentControls } from "./AttachmentControls";
import { removeToken } from "./commands";
import { loadMarkdownEditor, MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { imageEmbed, referencedAttachmentIds, resolveEmbeds } from "./noteAttachments";
import { ALT_KEY, MOD_KEY } from "./platform";
import { SuggestionList } from "./SuggestionList";
import { useAttachments, type Attachment } from "./useAttachments";

const MAX_BODY_CHARACTERS = 20_000;
const MAX_LABELS = 8;
const SUGGESTION_LIST_ID = "note-token-suggestions";

type SavedNote = { id: string; bodyVersion: string };

type NoteComposerProps = {
  initialTitle: string;
  /** Text the note starts with, such as the description of a task turned into a note. */
  initialBody?: string;
  /** A message for the writer from outside, such as why the window did not move on. */
  notice?: { text: string };
  /** Tells whether nothing is written yet, so that an empty note can give way to the task bar. */
  onEmpty?: (empty: boolean) => void;
  /** Turns what is written into a task instead. */
  onSwitchToTask: (title: string, body: string) => void;
  accountConnected: boolean;
  suggestions: CaptureSuggestions | null;
  onExit: (status?: string) => void;
  onDismiss: () => Promise<boolean>;
  pinned: boolean;
  onTogglePin: () => void;
  onSaved: () => void;
};

export function NoteComposer({ initialTitle, initialBody = "", onSwitchToTask, onEmpty, notice, accountConnected, suggestions, onExit, onDismiss, pinned, onTogglePin, onSaved }: NoteComposerProps) {
  const titleRef = useRef<HTMLInputElement>(null);
  const requestKey = useRef<string | null>(null);
  const [title, setTitle] = useState(initialTitle);
  const [body, setBody] = useState(initialBody);
  const [expanded, setExpanded] = useState(initialBody.trim() !== "");
  const [project, setProject] = useState<CaptureSuggestion | null>(null);
  const [labels, setLabels] = useState<CaptureSuggestion[]>([]);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [caret, setCaret] = useState<number | null>(null);
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // Set once the note exists on the server while some attachments are still missing.
  const [savedNote, setSavedNote] = useState<SavedNote | null>(null);
  const editorRef = useRef<MarkdownEditorHandle>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
  const { attachments, setAttachments, addFiles, remove, upload } = useAttachments({
    active: savedNote === null && !saving,
    count: (held) => {
      const shown = referencedAttachmentIds(body);
      return held.filter((attachment) => !attachment.url || shown.has(attachment.id)).length;
    },
    onAdded: (added) => {
      changed();
      attachmentsRef.current = [...attachmentsRef.current, ...added];
      const embeds = added.filter((attachment) => attachment.url).map((attachment) => imageEmbed(attachment.name, attachment.id));
      if (embeds.length === 0) return;
      if (editorRef.current) {
        editorRef.current.insertLine(embeds.join("\n"));
      } else {
        setBody((current) => `${current}${current && !current.endsWith("\n") ? "\n" : ""}${embeds.join("\n")}\n`);
        setExpanded(true);
      }
    },
    onProblem: (message) => setStatus(message),
  });
  attachmentsRef.current = attachments;

  const token = caret === null ? null : captureTokenAtCaret(title, caret);
  const matches = token && token.start !== closedAt && suggestions ? suggestionsForToken(token, suggestions) : [];
  const activeMatch = Math.min(activeIndex, matches.length - 1);
  const tooLong = body.length > MAX_BODY_CHARACTERS;
  const referenced = referencedAttachmentIds(body);
  // A picture belongs to the note only while the body shows it, so undo and delete work as expected.
  const included = attachments.filter((attachment) => !attachment.url || referenced.has(attachment.id));
  const locked = saving || savedNote !== null;
  const isEmpty = !title.trim() && !body.trim() && included.length === 0;
  const hasDetails = Boolean(status || tooLong || project || labels.length > 0 || included.length > 0);

  // Fetch the editor ahead of time so opening it does not stall the animation.
  useEffect(() => void loadMarkdownEditor(), []);

  function removeAttachment(attachment: Attachment) {
    changed();
    if (attachment.url) {
      // The preview address stays valid so that undo can bring the picture back.
      editorRef.current?.removeText(imageEmbed(attachment.name, attachment.id));
    } else {
      remove(attachment.id);
    }
  }

  function changed() {
    // A different note needs a different idempotency key.
    requestKey.current = null;
    setStatus("");
  }

  useEffect(() => {
    const focusTitle = () => requestAnimationFrame(() => refocus(titleRef.current));
    focusTitle();
    if (expanded) return;
    window.addEventListener("buddy-for-opentodo-activate-capture", focusTitle);
    return () => window.removeEventListener("buddy-for-opentodo-activate-capture", focusTitle);
    // Expanding hands focus to the editor instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (matches.length > 0 && token) {
        setClosedAt(token.start);
        return;
      }
      // Hiding keeps this component mounted, so the draft is still here next time.
      void onDismiss();
    };
    window.addEventListener("keydown", handleEscape, true);
    return () => window.removeEventListener("keydown", handleEscape, true);
  }, [matches.length, onDismiss, token]);

  async function finish(noteId: string, openAfterSave: boolean) {
    const saved = `Saved note “${title.trim() || "Untitled note"}”.`;
    onSaved();
    if (openAfterSave) {
      try {
        await invoke("open_note_in_pwa", { noteId });
      } catch (error) {
        onExit(typeof error === "string" ? error : `${saved} Its OpenTodo page could not be opened.`);
        return;
      }
      onExit(saved);
      await onDismiss();
      return;
    }
    onExit(saved);
  }

  async function save(openAfterSave: boolean) {
    if (saving) return;
    if (!accountConnected) {
      setStatus("Connect your OpenTodo account before saving notes.");
      return;
    }
    if (isEmpty) {
      setStatus("Write a title or a body first.");
      return;
    }
    if (tooLong) {
      setStatus(`Shorten the note to ${MAX_BODY_CHARACTERS.toLocaleString("en")} characters.`);
      return;
    }
    requestKey.current ??= crypto.randomUUID();
    setSaving(true);
    setStatus("");
    const uploaded = new Map(included.flatMap((attachment) =>
      attachment.serverId ? [[attachment.id, attachment.serverId] as const] : []));
    try {
      let note = savedNote;
      if (!note) {
        note = await invoke<SavedNote>("create_note", {
          note: {
            title: title.trim(),
            body: resolveEmbeds(body, uploaded),
            projectId: project?.id ?? null,
            labelIds: labels.map((label) => label.id),
            hasAttachments: included.length > 0,
          },
          idempotencyKey: requestKey.current,
        });
        if (included.length > 0) setSavedNote(note);
      }

      const result = await upload("note", note.id, included);
      const failures = result.failures;
      for (const attachment of result.uploaded) uploaded.set(attachment.id, attachment.serverId!);
      const newPicture = result.uploaded.some((attachment) => attachment.url !== null);

      if (newPicture) {
        try {
          const bodyVersion = await invoke<string>("update_description", {
            ownerKind: "note",
            ownerId: note.id,
            body: resolveEmbeds(body, uploaded),
            bodyVersion: note.bodyVersion,
          });
          note = { ...note, bodyVersion };
          setSavedNote(note);
        } catch (error) {
          // Keep the pictures marked as new so a retry writes them into the text.
          setAttachments((current) => current.map((candidate) => candidate.url ? { ...candidate, serverId: undefined } : candidate));
          failures.push(typeof error === "string" ? error : "The pictures could not be placed in the note.");
        }
      }

      if (failures.length > 0) {
        setSavedNote(note);
        setStatus(`The note was saved, but not everything was attached. Save again to retry. ${failures[0]}`);
        setSaving(false);
        return;
      }
      await finish(note.id, openAfterSave);
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not save this note. Check the connection and try again.");
      setSaving(false);
    }
  }

  useEffect(() => {
    if (notice) setStatus(notice.text);
  }, [notice]);

  const blank = isEmpty && !project && labels.length === 0;
  useEffect(() => {
    onEmpty?.(blank);
  }, [blank, onEmpty]);

  // ⌘⌥X turns what is written into a task.
  useEffect(() => {
    const toTask = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.altKey || event.code !== "KeyX") return;
      event.preventDefault();
      if (locked) return;
      if (included.length > 0) {
        setStatus("Files are attached to this note. Save it first, or remove them to write a task.");
        return;
      }
      onSwitchToTask(title.trim(), body);
    };
    window.addEventListener("keydown", toTask, true);
    return () => window.removeEventListener("keydown", toTask, true);
  }, [body, included.length, locked, onSwitchToTask, title]);

  function chooseSuggestion(suggestion: CaptureSuggestion) {
    if (!token) return;
    const next = removeToken(title, token.start, token.end);
    if (token.kind === "project") {
      setProject(suggestion);
    } else {
      setLabels((current) => current.some((label) => label.id === suggestion.id) || current.length >= MAX_LABELS
        ? current
        : [...current, suggestion]);
    }
    changed();
    setTitle(next.line);
    setCaret(next.caret);
    setActiveIndex(0);
    requestAnimationFrame(() => titleRef.current?.setSelectionRange(next.caret, next.caret));
  }

  function handleTitleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (matches.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((index) => (index + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        chooseSuggestion(matches[activeMatch]!);
        return;
      }
    }
    if (event.key === "Backspace" && title === "" && !locked) {
      event.preventDefault();
      if (labels.length > 0) setLabels(labels.slice(0, -1));
      else if (project) setProject(null);
      // Never discard a written body with a single key.
      else if (!body.trim() && included.length === 0) onExit();
      changed();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey && !event.metaKey && !event.ctrlKey) setExpanded(true);
      else void save(event.metaKey || event.ctrlKey);
    }
  }

  return (
    <div className="note-composer" data-expanded={expanded}>
      <div className="capture-input-row">
        <span className="capture-mode-badge">Note</span>
        <div className="capture-input-wrap">
          <input
            ref={titleRef}
            value={title}
            readOnly={locked}
            maxLength={500}
            placeholder="Note title…"
            aria-label="Note title"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={matches.length > 0}
            aria-controls={matches.length > 0 ? SUGGESTION_LIST_ID : undefined}
            aria-activedescendant={matches.length > 0 ? `${SUGGESTION_LIST_ID}-${activeMatch}` : undefined}
            autoComplete="off"
            onChange={(event) => {
              changed();
              setTitle(event.currentTarget.value);
              setCaret(event.currentTarget.selectionStart);
              setClosedAt(null);
              setActiveIndex(0);
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            onBlur={() => setCaret(null)}
            onKeyDown={handleTitleKeyDown}
          />
          {matches.length > 0 && token && (
            <SuggestionList
              id={SUGGESTION_LIST_ID}
              label={token.kind === "project" ? "Projects" : "Labels"}
              items={matches.map((match) => ({ id: match.id, name: match.label, detail: match.secondary, color: match.color }))}
              activeIndex={activeMatch}
              onActivate={setActiveIndex}
              onChoose={(index) => chooseSuggestion(matches[index]!)}
            />
          )}
        </div>
        <button className="capture-icon-button" type="button" onClick={() => void onDismiss()} aria-label="Close Quick Add" title="Close (Escape)">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg>
        </button>
        <button className="capture-submit" type="button" onClick={() => void save(false)} disabled={saving || !accountConnected || isEmpty} title="Save note">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 5v3.5a3 3 0 0 1-3 3h-8m0 0L8 8m-3.5 3.5L8 15" /></svg>
          <span className="visually-hidden">Save note</span>
        </button>
      </div>

      {expanded && (
        <div className="note-editor-slot">
          <Suspense fallback={null}>
            <MarkdownEditor
              handle={editorRef}
              resolveImage={(id) => attachmentsRef.current.find((attachment) => attachment.id === id)?.url ?? undefined}
              value={body}
              readOnly={locked}
              onChange={(next) => { changed(); setBody(next); }}
              onSave={(open) => void save(open)}
            />
          </Suspense>
        </div>
      )}

      {(!expanded || hasDetails) && (
      <div className="capture-preview note-details" aria-live="polite">
        {(status || tooLong) && (
          <p className="capture-inline-error">
            {status || `${body.length.toLocaleString("en")} of ${MAX_BODY_CHARACTERS.toLocaleString("en")} characters`}
          </p>
        )}
        {((!status && !tooLong) || included.length > 0) && (
          <div className="capture-chips" aria-label="Note details">
            {project && <span className="capture-chip" data-hue="slate">#{project.label}</span>}
            {labels.map((label) => <span className="capture-chip" data-hue="cyan" key={label.id}>@{label.label}</span>)}
            <AttachmentChips attachments={included} locked={locked} onRemove={removeAttachment} />
          </div>
        )}
      </div>
      )}

      <footer className="capture-footer">
        <AttachmentControls disabled={locked} pinned={pinned} onTogglePin={onTogglePin} onFiles={addFiles} />
        {savedNote && (
          <button className="note-footer-button" type="button" disabled={saving} onClick={() => void finish(savedNote.id, false)}>
            Skip missing files
          </button>
        )}
        <span className="capture-spacer" />
        {expanded ? (
          <>
            <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>Enter</kbd> Save</span>
            <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>Shift</kbd><kbd>Enter</kbd> Save and open</span>
          </>
        ) : (
          <>
            <span className="capture-key-help"><kbd>Enter</kbd> Save</span>
            <span className="capture-key-help"><kbd>Shift</kbd><kbd>Enter</kbd> Write body</span>
            <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>Enter</kbd> Save and open</span>
          </>
        )}
        {savedNote === null && <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>{ALT_KEY}</kbd><kbd>X</kbd> As task</span>}
        <span className="capture-key-help"><kbd>Esc</kbd> Close</span>
      </footer>
    </div>
  );
}
