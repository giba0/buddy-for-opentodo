import { refocus } from "./refocus";
import { invoke } from "@tauri-apps/api/core";
import { Suspense, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AttachmentChips, AttachmentControls } from "./AttachmentControls";
import { MarkdownEditor } from "./LazyMarkdownEditor";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { imageEmbed } from "./noteAttachments";
import { MOD_KEY } from "./platform";
import { useAttachments } from "./useAttachments";
import { usePictures } from "./usePictures";

type DailyFile = { id: string; name: string; size: number; drawing: boolean };
type Daily = { id: string | null; title: string; text: string; files: DailyFile[] };

const MAX_ENTRY_CHARACTERS = 5_000;

const two = (value: number) => String(value).padStart(2, "0");

/** The day and time on this computer, as the note of the day names them. */
function now() {
  const moment = new Date();
  return {
    day: `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}`,
    time: `${two(moment.getHours())}:${two(moment.getMinutes())}`,
  };
}

type DailyComposerProps = {
  accountConnected: boolean;
  onExit: (status?: string) => void;
  onDismiss: () => Promise<boolean>;
  pinned: boolean;
  onTogglePin: () => void;
  /** What was typed before this opened, such as a task that turns out to be an entry. */
  initialLine?: string;
  /** A message for the writer from outside, such as why the window did not move on. */
  notice?: { text: string };
  /** What is typed on the line, so that it can go with another shortcut. */
  onLine?: (line: string) => void;
  /** Tells whether nothing is typed, so that the window may move on. */
  onEmpty?: (empty: boolean) => void;
};

/** One line in, today's note below: every entry is added to the same note. */
export function DailyComposer({ accountConnected, onExit, onDismiss, pinned, onTogglePin, initialLine = "", notice, onEmpty, onLine }: DailyComposerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<MarkdownEditorHandle>(null);
  const entryKey = useRef<string | null>(null);
  const [line, setLine] = useState(initialLine);
  const [daily, setDaily] = useState<Daily | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const { attachments, setAttachments, addFiles, remove, clear, upload } = useAttachments({
    active: !saving,
    count: (held) => held.length,
    onAdded: () => setStatus(""),
    onProblem: (message) => setStatus(message),
  });
  const pictures = usePictures(daily?.text ?? "");

  useEffect(() => {
    if (notice) setStatus(notice.text);
  }, [notice]);

  useEffect(() => {
    onLine?.(line);
  }, [line, onLine]);

  useEffect(() => {
    onEmpty?.(!line.trim() && attachments.length === 0);
  }, [line, attachments.length, onEmpty]);

  const loads = useRef(0);
  const loadFailed = useRef(false);
  const load = () => {
    if (!accountConnected) return;
    // Only the newest answer counts, and a quiet refresh keeps a message that is on view.
    const mine = ++loads.current;
    invoke<Daily>("daily_note", { day: now().day })
      .then((found) => {
        if (mine !== loads.current) return;
        setDaily(found);
        if (loadFailed.current) setStatus("");
        loadFailed.current = false;
      })
      .catch((error) => {
        if (mine !== loads.current) return;
        loadFailed.current = true;
        setStatus(typeof error === "string" ? error : "Could not read today's note.");
      });
  };

  useEffect(() => {
    load();
    const refresh = () => {
      requestAnimationFrame(() => refocus(inputRef.current));
      load();
    };
    refresh();
    window.addEventListener("buddy-for-opentodo-activate-capture", refresh);
    return () => window.removeEventListener("buddy-for-opentodo-activate-capture", refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountConnected]);

  // The newest entry is at the end.
  useEffect(() => {
    editorRef.current?.scrollToEnd();
  }, [daily?.text]);

  useEffect(() => {
    const close = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void onDismiss();
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [onDismiss]);

  async function add(closeAfter: boolean) {
    if (saving) return;
    if (!accountConnected) {
      setStatus("Connect your OpenTodo account before adding to today's note.");
      return;
    }
    if (!line.trim() && attachments.length === 0) {
      if (closeAfter) void onDismiss();
      else setStatus("Write something to add.");
      return;
    }
    entryKey.current ??= crypto.randomUUID();
    setSaving(true);
    setStatus("");
    try {
      const { day, time } = now();
      let text = line.trim();
      if (attachments.length > 0) {
        // The files go to the note first, so that the line can show them.
        const note = await invoke<Daily>("daily_note_for_files", { day, entryId: entryKey.current });
        const result = await upload("note", note.id!, attachments);
        if (result.failures.length > 0) {
          setStatus(`Not everything was attached. Add again to retry. ${result.failures[0]}`);
          setSaving(false);
          return;
        }
        const stored = new Map(attachments.flatMap((file) => file.serverId ? [[file.id, file.serverId] as const] : []));
        for (const file of result.uploaded) stored.set(file.id, file.serverId!);
        // Read back from the server: the line is written only for files it keeps.
        const kept = await invoke<{ id: string; uploaded: boolean; size: number }[]>("check_daily_files", { noteId: note.id, ids: [...stored.values()] });
        const good = new Set(kept.filter((file) => file.uploaded).map((file) => file.id));
        const lost = attachments.filter((file) => !good.has(stored.get(file.id) ?? ""));
        if (lost.length > 0) {
          const held = new Set(kept.map((file) => file.id));
          setAttachments((current) => current.map((file) => lost.some((gone) => gone.id === file.id) ? { ...file, serverId: undefined } : file));
          setStatus(`The server did not keep ${lost.map((file) => `${file.name}${held.has(stored.get(file.id) ?? "") ? " (record without the file)" : ""}`).join(", ")}. Add again to retry.`);
          setSaving(false);
          return;
        }
        const images = attachments.filter((file) => file.url);
        const others = attachments.filter((file) => !file.url);
        text = [
          text || (images.length === 0 ? `Attached: ${others.map((file) => file.name).join(", ")}` : attachments.map((file) => file.name).join(", ")),
          ...images.map((file) => imageEmbed(file.name, stored.get(file.id)!)),
          ...(text && others.length > 0 ? [`Attached: ${others.map((file) => file.name).join(", ")}`] : []),
        ].join("\n");
      }
      const updated = await invoke<Daily>("add_daily_entry", { day, time, text, entryId: entryKey.current });
      entryKey.current = null;
      clear();
      loads.current += 1;
      setDaily(updated);
      setLine("");
      setSaving(false);
      if (closeAfter) {
        onExit();
        await onDismiss();
      } else {
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not add to today's note. Check the connection and try again.");
      setSaving(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.key !== "Enter") return;
    event.preventDefault();
    void add(event.metaKey || event.ctrlKey);
  }

  async function removeFile(attachmentId: string) {
    if (!daily?.id) return;
    try {
      await invoke("remove_daily_file", { noteId: daily.id, attachmentId });
      setDaily((current) => current && { ...current, files: current.files.filter((file) => file.id !== attachmentId) });
      setStatus("");
    } catch (reason) {
      setStatus(String(reason));
    }
    setRemoving(null);
  }

  function openNote() {
    if (daily?.id) void invoke("open_note_in_pwa", { noteId: daily.id }).then(() => onDismiss()).catch(() => setStatus("Could not open the note in OpenTodo."));
  }

  const entries = daily?.text.split("\n").filter((row) => row.startsWith("- ")).length ?? 0;

  return (
    <div className="note-composer daily-composer" data-expanded="true">
      <div className="capture-input-row">
        <span className="capture-mode-badge">Daily</span>
        <div className="capture-input-wrap">
          <input
            ref={inputRef}
            value={line}
            readOnly={saving}
            maxLength={MAX_ENTRY_CHARACTERS}
            placeholder="Add to today’s note…"
            aria-label="Add to today’s note"
            autoComplete="off"
            autoFocus
            onChange={(event) => { entryKey.current = null; setStatus(""); setLine(event.currentTarget.value); }}
            onKeyDown={handleKeyDown}
          />
        </div>
        <button className="capture-icon-button" type="button" onClick={() => void onDismiss()} aria-label="Close Quick Add" title="Close (Escape)">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg>
        </button>
        <button className="capture-submit" type="button" onClick={() => void add(false)} disabled={saving || !accountConnected || (!line.trim() && attachments.length === 0)} title="Add to today’s note">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 5v3.5a3 3 0 0 1-3 3h-8m0 0L8 8m-3.5 3.5L8 15" /></svg>
          <span className="visually-hidden">Add</span>
        </button>
      </div>

      <div className="note-editor-slot daily-body">
        <div className="daily-text">
        <Suspense fallback={null}>
          <MarkdownEditor
            handle={editorRef}
            resolveImage={pictures.resolve}
            pictures={pictures.version}
            value={daily?.text ?? ""}
            follow
            readOnly
            autoFocus={false}
            label="Today’s note"
            onChange={() => undefined}
            onSave={() => undefined}
          />
        </Suspense>
        {daily && !daily.text && <p className="daily-empty">Nothing yet today. What you add here goes to “{daily.title}”.</p>}
        </div>
        {daily && daily.files.length > 0 && (
          <div className="capture-chips daily-files" aria-label={`Attachments ${daily.files.length}`}>
            <span className="daily-files-label">Attachments {daily.files.length}</span>
            {daily.files.map((file) => (
              <span className="capture-chip note-attachment daily-file" data-hue="slate" key={file.id}>
                {removing === file.id ? (
                  <>
                    <span title={`Remove ${file.name} from OpenTodo?`}>Remove?</span>
                    <button type="button" className="daily-file-yes" onClick={() => void removeFile(file.id)}>Remove</button>
                    <button type="button" onClick={() => setRemoving(null)}>Keep</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="daily-file-open" onClick={openNote} title={`${file.name}: open the note in OpenTodo`}>
                      <span>{file.name}</span>
                      <small>{Math.max(1, Math.round(file.size / 1024))} KB</small>
                    </button>
                    <button type="button" aria-label={`Remove ${file.name}`} title="Remove from the note" onClick={() => setRemoving(file.id)}>×</button>
                  </>
                )}
              </span>
            ))}
          </div>
        )}
      </div>

      {(status || attachments.length > 0) && (
        <div className="capture-preview note-details" aria-live="polite">
          {status && <p className="capture-inline-error">{status}</p>}
          {attachments.length > 0 && (
            <div className="capture-chips" aria-label="Files for this entry">
              <AttachmentChips attachments={attachments} locked={saving} onRemove={(file) => remove(file.id)} />
              <span className="daily-send-hint">{saving ? "Sending…" : <>Not sent yet: press <kbd>Enter</kbd> to add {attachments.length === 1 ? "it" : "them"}</>}</span>
            </div>
          )}
        </div>
      )}

      <footer className="capture-footer">
        <AttachmentControls disabled={saving} pinned={pinned} onTogglePin={onTogglePin} onFiles={addFiles} />
        {daily?.id && <button className="note-footer-button" type="button" onClick={openNote}>Open</button>}
        <span className="capture-spacer" />
        {daily && entries > 0 && <span className="capture-key-help">{entries} {entries === 1 ? "entry" : "entries"} today</span>}
        <span className="capture-key-help"><kbd>Enter</kbd> {attachments.length > 0 ? `Add with ${attachments.length} ${attachments.length === 1 ? "file" : "files"}` : "Add"}</span>
        <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>Enter</kbd> Add and close</span>
        <span className="capture-key-help"><kbd>Esc</kbd> Close</span>
      </footer>
    </div>
  );
}
