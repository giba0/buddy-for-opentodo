import { invoke } from "@tauri-apps/api/core";
import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { captureTokenAtCaret, suggestionsForToken, type CaptureSuggestion, type CaptureSuggestions } from "./captureSuggestions";
import { removeToken } from "./commands";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import {
  formatBytes,
  imageEmbed,
  isInlineImage,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  pendingAttachmentId,
  referencedAttachmentIds,
  resolveEmbeds,
} from "./noteAttachments";
import { MOD_KEY } from "./platform";
import { SuggestionList } from "./SuggestionList";

const loadEditor = () => import("./MarkdownEditor");
const MarkdownEditor = lazy(loadEditor);

const MAX_BODY_CHARACTERS = 20_000;
const MAX_LABELS = 8;
const SUGGESTION_LIST_ID = "note-token-suggestions";

type Attachment = {
  id: string;
  key: string;
  file: File;
  name: string;
  url: string | null;
  serverId?: string;
};

type SavedNote = { id: string; bodyVersion: string };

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
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  // Set once the note exists on the server while some attachments are still missing.
  const [savedNote, setSavedNote] = useState<SavedNote | null>(null);
  const editorRef = useRef<MarkdownEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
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
  useEffect(() => void loadEditor(), []);

  useEffect(() => () => {
    for (const attachment of attachmentsRef.current) {
      if (attachment.url) URL.revokeObjectURL(attachment.url);
    }
  }, []);

  function addFiles(files: readonly File[]) {
    if (locked || files.length === 0) return;
    const room = MAX_ATTACHMENTS - included.length;
    const accepted = files.filter((file) => file.size > 0 && file.size <= MAX_ATTACHMENT_BYTES).slice(0, Math.max(0, room));
    const added = accepted.map((file): Attachment => {
      const key = crypto.randomUUID();
      return {
        id: pendingAttachmentId(key),
        key,
        file,
        name: file.name || "attachment",
        url: isInlineImage(file.type) ? URL.createObjectURL(file) : null,
      };
    });
    changed();
    if (accepted.length < files.length) {
      setStatus(`Attach up to ${MAX_ATTACHMENTS} non-empty files of at most ${formatBytes(MAX_ATTACHMENT_BYTES)} each.`);
    }
    if (added.length === 0) return;
    attachmentsRef.current = [...attachmentsRef.current, ...added];
    setAttachments(attachmentsRef.current);
    const embeds = added.filter((attachment) => attachment.url).map((attachment) => imageEmbed(attachment.name, attachment.id));
    if (embeds.length === 0) return;
    if (editorRef.current) {
      editorRef.current.insertLine(embeds.join("\n"));
    } else {
      setBody((current) => `${current}${current && !current.endsWith("\n") ? "\n" : ""}${embeds.join("\n")}\n`);
      setExpanded(true);
    }
  }

  function removeAttachment(attachment: Attachment) {
    changed();
    if (attachment.url) {
      // The preview address stays valid so that undo can bring the picture back.
      editorRef.current?.removeText(imageEmbed(attachment.name, attachment.id));
    } else {
      setAttachments((current) => current.filter((candidate) => candidate.id !== attachment.id));
    }
  }

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      addFiles(files);
    };
    window.addEventListener("paste", handlePaste, true);
    return () => window.removeEventListener("paste", handlePaste, true);
  });

  async function pickFiles() {
    // The system file dialog takes focus, which would otherwise dismiss the palette.
    await invoke("set_capture_pinned", { pinned: true }).catch(() => undefined);
    fileInputRef.current?.click();
  }

  function unpin() {
    void invoke("set_capture_pinned", { pinned: false }).catch(() => undefined);
  }

  useEffect(() => {
    const input = fileInputRef.current;
    input?.addEventListener("cancel", unpin);
    return () => input?.removeEventListener("cancel", unpin);
  }, []);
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

  async function finish(noteId: string, openAfterSave: boolean) {
    const saved = `Saved note “${title.trim() || "Untitled note"}”.`;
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

      const failures: string[] = [];
      let newPicture = false;
      for (const attachment of included) {
        if (attachment.serverId) continue;
        try {
          const serverId = await invoke<string>("upload_note_attachment", new Uint8Array(await attachment.file.arrayBuffer()), {
            headers: {
              "x-note-id": note.id,
              "x-file-name": encodeURIComponent(attachment.name),
              "x-content-type": attachment.file.type || "application/octet-stream",
              "x-idempotency-key": attachment.key,
            },
          });
          uploaded.set(attachment.id, serverId);
          newPicture ||= attachment.url !== null;
          setAttachments((current) => current.map((candidate) =>
            candidate.id === attachment.id ? { ...candidate, serverId } : candidate));
        } catch (error) {
          failures.push(`${attachment.name}: ${typeof error === "string" ? error : "upload failed"}`);
        }
      }

      if (newPicture) {
        try {
          const bodyVersion = await invoke<string>("update_note_body", {
            noteId: note.id,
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
            {included.map((attachment) => (
              <span className="capture-chip note-attachment" data-hue={attachment.serverId ? "green" : "slate"} key={attachment.id}>
                <span>{attachment.name} · {formatBytes(attachment.file.size)}</span>
                {!locked && (
                  <button type="button" aria-label={`Remove ${attachment.name}`} onClick={() => removeAttachment(attachment)}>×</button>
                )}
              </span>
            ))}
          </div>
        )}
      </div>
      )}

      <footer className="capture-footer">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            addFiles([...(event.currentTarget.files ?? [])]);
            event.currentTarget.value = "";
            unpin();
          }}
        />
        {savedNote ? (
          <button className="note-footer-button" type="button" disabled={saving} onClick={() => void finish(savedNote.id, false)}>
            Finish without the missing files
          </button>
        ) : (
          <button className="note-footer-button" type="button" disabled={saving} onClick={() => void pickFiles()}>
            Attach files
          </button>
        )}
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
