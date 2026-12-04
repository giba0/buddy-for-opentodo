import { invoke } from "@tauri-apps/api/core";
import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { captureTokenAtCaret, suggestionsForToken, type CaptureSuggestion, type CaptureSuggestions } from "./captureSuggestions";
import { removeToken } from "./commands";
import { MOD_KEY } from "./platform";
import { SuggestionList } from "./SuggestionList";

const loadEditor = () => import("./MarkdownEditor");
const MarkdownEditor = lazy(loadEditor);

const MAX_BODY_CHARACTERS = 20_000;
const MAX_LABELS = 8;
const SUGGESTION_LIST_ID = "note-token-suggestions";

type NoteComposerProps = {
  initialTitle: string;
  accountConnected: boolean;
  suggestions: CaptureSuggestions | null;
  onExit: (status?: string) => void;
  onDismiss: () => Promise<boolean>;
};

export function NoteComposer({ initialTitle, accountConnected, suggestions, onExit, onDismiss }: NoteComposerProps) {
  const titleRef = useRef<HTMLInputElement>(null);
  const requestKey = useRef<string | null>(null);
  const [title, setTitle] = useState(initialTitle);
  const [body, setBody] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [project, setProject] = useState<CaptureSuggestion | null>(null);
  const [labels, setLabels] = useState<CaptureSuggestion[]>([]);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [caret, setCaret] = useState<number | null>(null);
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const token = caret === null ? null : captureTokenAtCaret(title, caret);
  const matches = token && token.start !== closedAt && suggestions ? suggestionsForToken(token, suggestions) : [];
  const activeMatch = Math.min(activeIndex, matches.length - 1);
  const tooLong = body.length > MAX_BODY_CHARACTERS;
  const hasDetails = Boolean(status || tooLong || project || labels.length > 0);

  // Fetch the editor ahead of time so opening it does not stall the animation.
  useEffect(() => void loadEditor(), []);

  function changed() {
    // A different note needs a different idempotency key.
    requestKey.current = null;
    setStatus("");
  }

  useEffect(() => {
    const focusTitle = () => requestAnimationFrame(() => titleRef.current?.focus());
    focusTitle();
    if (expanded) return;
    window.addEventListener("opentodo-desktop-activate-capture", focusTitle);
    return () => window.removeEventListener("opentodo-desktop-activate-capture", focusTitle);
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

  async function save(openAfterSave: boolean) {
    if (saving) return;
    if (!accountConnected) {
      setStatus("Connect your OpenTodo account before saving notes.");
      return;
    }
    if (!title.trim() && !body.trim()) {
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
    try {
      const note = await invoke<{ id: string }>("create_note", {
        note: {
          title: title.trim(),
          body,
          projectId: project?.id ?? null,
          labelIds: labels.map((label) => label.id),
        },
        idempotencyKey: requestKey.current,
      });
      const saved = `Saved note “${title.trim() || "Untitled note"}”.`;
      if (openAfterSave) {
        try {
          await invoke("open_note_in_pwa", { noteId: note.id });
        } catch (error) {
          onExit(typeof error === "string" ? error : `${saved} Its OpenTodo page could not be opened.`);
          return;
        }
        onExit(saved);
        await onDismiss();
        return;
      }
      onExit(saved);
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not save this note. Check the connection and try again.");
      setSaving(false);
    }
  }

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
    if (event.key === "Backspace" && title === "") {
      event.preventDefault();
      if (labels.length > 0) setLabels(labels.slice(0, -1));
      else if (project) setProject(null);
      // Never discard a written body with a single key.
      else if (!body.trim()) onExit();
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
            readOnly={saving}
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
        <button className="capture-submit" type="button" onClick={() => void save(false)} disabled={saving || !accountConnected || (!title.trim() && !body.trim())} title="Save note">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 5v3.5a3 3 0 0 1-3 3h-8m0 0L8 8m-3.5 3.5L8 15" /></svg>
          <span className="visually-hidden">Save note</span>
        </button>
      </div>

      {expanded && (
        <div className="note-editor-slot">
          <Suspense fallback={null}>
            <MarkdownEditor value={body} readOnly={saving} onChange={(next) => { changed(); setBody(next); }} onSave={(open) => void save(open)} />
          </Suspense>
        </div>
      )}

      {(!expanded || hasDetails) && (
      <div className="capture-preview" aria-live="polite">
        {status || tooLong ? (
          <p className="capture-inline-error">
            {status || `${body.length.toLocaleString("en")} of ${MAX_BODY_CHARACTERS.toLocaleString("en")} characters`}
          </p>
        ) : (
          <div className="capture-chips" aria-label="Note details">
            {project && <span className="capture-chip" data-hue="slate">#{project.label}</span>}
            {labels.map((label) => <span className="capture-chip" data-hue="cyan" key={label.id}>@{label.label}</span>)}
          </div>
        )}
      </div>
      )}

      <footer className="capture-footer">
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
        <span className="capture-key-help"><kbd>Esc</kbd> Close</span>
      </footer>
    </div>
  );
}
