import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AttachmentChips, AttachmentControls } from "./AttachmentControls";
import {
  captureTokenAtCaret,
  suggestionsForToken,
  type CaptureSuggestion,
  type CaptureSuggestions,
} from "./captureSuggestions";
import { isCommandLine, matchingCommands, typedCommand, type PaletteCommand } from "./commands";
import { NoteComposer } from "./NoteComposer";
import { MOD_KEY } from "./platform";
import { createPreviewBudget } from "./previewBudget";
import { rebaseQuickAddChips, retainPreviewChips, type QuickAddChip } from "./quickAddChips";
import { SuggestionList } from "./SuggestionList";
import { useAttachments } from "./useAttachments";

type QuickAddPreview = {
  title: string;
  chips: QuickAddChip[];
  fields?: {
    due?: {
      time?: string;
    };
  };
  unmatched?: string[];
};

type CreatedTask = {
  id: string;
  title: string;
  warnings: string[];
};

type SelectedCaptureLabel = {
  id: string;
  name: string;
  token: string;
};

type QuickAddTintSegment = {
  text: string;
  kind?: string;
};

function getUnrepresentedRemovedTextRanges(
  sourceLine: string,
  parsedTitle: string,
  chips: readonly QuickAddChip[],
): Array<{ start: number; end: number }> {
  const represented = new Uint8Array(sourceLine.length);
  for (const chip of chips) {
    if (!Number.isInteger(chip.start) || !Number.isInteger(chip.end)) continue;
    const start = chip.start!;
    const end = chip.end!;
    if (start < 0 || end <= start || end > sourceLine.length) continue;
    represented.fill(1, start, end);
  }

  const retained = new Uint8Array(sourceLine.length);
  let sourceIndex = 0;
  for (let titleIndex = 0; titleIndex < parsedTitle.length; titleIndex += 1) {
    const titleCharacter = parsedTitle[titleIndex]!;
    if (/\s/.test(titleCharacter)) {
      while (
        sourceIndex < sourceLine.length
        && (represented[sourceIndex] === 1 || !/\s/.test(sourceLine[sourceIndex]!))
      ) {
        sourceIndex += 1;
      }
      if (sourceIndex >= sourceLine.length) return [];
      sourceIndex += 1;
      continue;
    }

    while (
      sourceIndex < sourceLine.length
      && (represented[sourceIndex] === 1 || sourceLine[sourceIndex] !== titleCharacter)
    ) {
      sourceIndex += 1;
    }
    if (sourceIndex >= sourceLine.length) return [];
    retained[sourceIndex] = 1;
    sourceIndex += 1;
  }

  const removedTextIndexes: number[] = [];
  for (let index = 0; index < sourceLine.length; index += 1) {
    const character = sourceLine[index]!;
    const isRemovedText = represented[index] !== 1
      && retained[index] !== 1
      && !/\s/.test(character)
      && character !== '"';
    if (isRemovedText) removedTextIndexes.push(index);
  }

  const ranges: Array<{ start: number; end: number }> = [];
  for (const index of removedTextIndexes) {
    const previous = ranges[ranges.length - 1];
    if (previous && sourceLine.slice(previous.end, index).trim() === "") previous.end = index + 1;
    else ranges.push({ start: index, end: index + 1 });
  }
  return ranges;
}

function getQuickAddTintSegments(
  line: string,
  sourceLine: string,
  preview: QuickAddPreview | null,
): QuickAddTintSegment[] {
  const leadingWhitespace = line.length - line.trimStart().length;
  const sourceChips = preview?.chips ?? [];
  const hasDueTime = typeof preview?.fields?.due?.time === "string"
    && preview.fields.due.time.length > 0;
  const hasDueChip = sourceChips.some((chip) => chip.kind === "due");
  const missingRanges = hasDueTime && hasDueChip
    ? getUnrepresentedRemovedTextRanges(sourceLine, preview.title, sourceChips)
    : [];
  // The v1 parser omits the time's source range when it folds date + time into one due chip.
  // Infer a tint only when there is exactly one unrepresented deletion; ambiguous lines stay untouched.
  const inferredDueChips = missingRanges.length === 1
    ? missingRanges.map(({ start, end }) => ({ kind: "due", text: sourceLine.slice(start, end), start, end }))
    : [];
  const rebasedChips = rebaseQuickAddChips(sourceLine, line.trim(), [...sourceChips, ...inferredDueChips]).map((chip) => ({
    ...chip,
    start: chip.start === undefined ? undefined : chip.start + leadingWhitespace,
    end: chip.end === undefined ? undefined : chip.end + leadingWhitespace,
  }));
  const marks = rebasedChips
    .filter((chip): chip is QuickAddChip & { start: number; end: number } =>
      Number.isInteger(chip.start)
      && Number.isInteger(chip.end)
      && chip.start! >= 0
      && chip.end! > chip.start!
      && chip.end! <= line.length,
    )
    .map(({ start, end, kind }) => ({ start, end, kind }))
    .sort((left, right) => left.start - right.start || left.end - right.end);

  const segments: QuickAddTintSegment[] = [];
  let offset = 0;
  for (const mark of marks) {
    if (mark.start < offset) continue;
    if (mark.start > offset) segments.push({ text: line.slice(offset, mark.start) });
    segments.push({ text: line.slice(mark.start, mark.end), kind: mark.kind });
    offset = mark.end;
  }
  if (offset < line.length) segments.push({ text: line.slice(offset) });
  return segments;
}

// Mirrors the web app's chip hues so a recognised detail looks the same in both places.
const CHIP_HUES: Record<string, string> = {
  due: "violet",
  date: "violet",
  time: "violet",
  sector: "violet",
  deadline: "red",
  someday: "slate",
  project: "slate",
  link: "slate",
  evening: "indigo",
  daypart: "indigo",
  label: "cyan",
  priority: "orange",
  estimate: "green",
  spent: "lime",
  recurrence: "teal",
  reminder: "yellow",
  energy: "pink",
};

const PRIORITY_HUES: Record<string, string> = { p1: "red", p2: "orange", p3: "blue", p4: "slate" };

function chipHue(kind: string, text: string): string {
  if (kind === "priority") return PRIORITY_HUES[text.trim().toLowerCase()] ?? "orange";
  return CHIP_HUES[kind] ?? "slate";
}

declare global {
  interface Window {
    __OPEN_TODO_DESKTOP_CAPTURE__?: boolean;
  }
}

export function QuickAddPalette() {
  const inputRef = useRef<HTMLInputElement>(null);
  const tintTextRef = useRef<HTMLSpanElement>(null);
  const refocusAfterSubmit = useRef(false);
  const refocusAfterNote = useRef(false);
  const latestPreviewRequest = useRef(0);
  const pendingRequest = useRef<{ line: string; key: string } | null>(null);
  const previewBudget = useRef(createPreviewBudget());
  const rateLimitedLine = useRef<string | null>(null);
  const suggestionRequest = useRef<Promise<void> | null>(null);
  const suggestionsLoadedAt = useRef(0);
  const [line, setLine] = useState("");
  const [preview, setPreview] = useState<QuickAddPreview | null>(null);
  const [previewLine, setPreviewLine] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [accountConnected, setAccountConnected] = useState<boolean | null>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [previewRetry, setPreviewRetry] = useState(0);
  // Null while capturing a task; a note keeps its own draft until it is saved or left.
  const [noteTitle, setNoteTitle] = useState<string | null>(null);
  const [activeCommand, setActiveCommand] = useState(0);
  const [suggestions, setSuggestions] = useState<CaptureSuggestions | null>(null);
  const [suggestionsClosedAt, setSuggestionsClosedAt] = useState<number | null>(null);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [selectedLabels, setSelectedLabels] = useState<SelectedCaptureLabel[]>([]);

  const [pinned, setPinned] = useState(false);
  // Set once the task exists on the server while some attachments are still missing.
  const [savedTask, setSavedTask] = useState<CreatedTask | null>(null);
  const { attachments, addFiles, remove, clear, upload } = useAttachments({
    active: noteTitle === null && !submitting && savedTask === null,
    count: (held) => held.length,
    onAdded: () => setStatus(""),
    onProblem: (message) => setStatus(message),
  });
  const locked = submitting || savedTask !== null;

  const changePin = useCallback((next: boolean) => {
    setPinned(next);
    void invoke("set_capture_pinned", { pinned: next }).catch(() => setPinned(false));
  }, []);

  useEffect(() => {
    const togglePin = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== "p") return;
      event.preventDefault();
      changePin(!pinned);
    };
    window.addEventListener("keydown", togglePin, true);
    return () => window.removeEventListener("keydown", togglePin, true);
  }, [changePin, pinned]);

  useEffect(() => {
    const drag = (event: Event) => {
      document.documentElement.classList.toggle("drag-active", (event as CustomEvent<boolean>).detail);
    };
    window.addEventListener("opentodo-desktop-drag", drag);
    return () => window.removeEventListener("opentodo-desktop-drag", drag);
  }, []);

  const refreshSuggestions = useCallback(async (force = false) => {
    if (suggestionRequest.current) return suggestionRequest.current;
    if (!force && Date.now() - suggestionsLoadedAt.current < 20_000) return;

    const request = invoke<CaptureSuggestions>("capture_suggestions")
      .then((result) => {
        setSuggestions(result);
        suggestionsLoadedAt.current = Date.now();
        setActiveSuggestion(0);
      })
      .catch(() => undefined)
      .finally(() => {
        suggestionRequest.current = null;
      });
    suggestionRequest.current = request;
    return request;
  }, []);

  const checkAccount = useCallback(async (forceSuggestions = false) => {
    try {
      const connected = await invoke<boolean>("capture_account_connected");
      setAccountConnected(connected);
      if (connected) {
        void refreshSuggestions(forceSuggestions);
      } else {
        setSuggestions(null);
      }
    } catch {
      setAccountConnected(false);
      setSuggestions(null);
    }
  }, [refreshSuggestions]);

  const dismiss = useCallback(async () => {
    try {
      await invoke("dismiss_capture_window");
      // Dismissing releases the pin on the native side as well.
      setPinned(false);
      return true;
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not close Quick Add.");
      return false;
    }
  }, []);

  useLayoutEffect(() => {
    document.documentElement.classList.add("capture-mode");
    document.body.classList.add("capture-mode");
    return () => {
      document.documentElement.classList.remove("capture-mode");
      document.body.classList.remove("capture-mode");
    };
  }, []);

  useEffect(() => {
    const activate = () => {
      setStatus("");
      void checkAccount();
      requestAnimationFrame(() => inputRef.current?.focus());
    };
    const accountConnectedEvent = () => void checkAccount(true);
    window.addEventListener("opentodo-desktop-activate-capture", activate);
    window.addEventListener("opentodo-desktop-account-connected", accountConnectedEvent);
    void checkAccount(true);
    void invoke("capture_window_ready").catch(() => {
      setStatus("Quick Add could not finish starting. Try opening it again from the tray.");
    });
    return () => {
      window.removeEventListener("opentodo-desktop-activate-capture", activate);
      window.removeEventListener("opentodo-desktop-account-connected", accountConnectedEvent);
    };
  }, [checkAccount]);

  useEffect(() => {
    if (submitting || !refocusAfterSubmit.current) return;
    refocusAfterSubmit.current = false;
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input || input.disabled) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }, [submitting]);

  useEffect(() => {
    const trimmed = line.trim();
    const request = pendingRequest.current;
    const requestId = ++latestPreviewRequest.current;
    setPreviewError("");
    if (!trimmed) {
      setPreview(null);
      setPreviewLine("");
      return;
    }
    if (accountConnected !== true || !request || request.line !== trimmed) return;

    const timer = window.setTimeout(() => {
      previewBudget.current.record(Date.now());
      void invoke<QuickAddPreview>("preview_quick_add", {
        line: trimmed,
        idempotencyKey: request.key,
      })
        .then((result) => {
          if (requestId === latestPreviewRequest.current) {
            setPreview(result);
            setPreviewLine(trimmed);
          }
        })
        .catch((error: unknown) => {
          const rateLimited = typeof error === "string" && error.includes("(HTTP 429)");
          if (rateLimited) previewBudget.current.coolDown(Date.now());
          if (requestId !== latestPreviewRequest.current) return;
          // Retry a rate-limited line once, quietly, before reporting it.
          if (rateLimited && rateLimitedLine.current !== trimmed) {
            rateLimitedLine.current = trimmed;
            setPreviewRetry((count) => count + 1);
            return;
          }
          setPreviewError(typeof error === "string" ? error : "Could not preview this task.");
        });
    }, previewBudget.current.delay(Date.now()));

    return () => window.clearTimeout(timer);
  }, [accountConnected, line, previewRetry]);

  const finishTask = useCallback(async (task: CreatedTask, openAfterCreate: boolean) => {
    pendingRequest.current = null;
    setLine("");
    setCaret(0);
    setSuggestionsClosedAt(null);
    setSelectedLabels([]);
    setPreview(null);
    setPreviewLine("");
    setPreviewError("");
    setSavedTask(null);
    clear();
    changePin(false);
    setStatus(`Added “${task.title}”.${task.warnings.length > 0 ? ` ${task.warnings.join(" ")}` : ""}`);

    if (openAfterCreate) {
      try {
        await invoke("open_task_in_pwa", { taskId: task.id });
        refocusAfterSubmit.current = !(await dismiss());
      } catch (error) {
        setStatus(typeof error === "string" ? error : "The task was added, but its OpenTodo page could not be opened.");
      }
    }
  }, [changePin, clear, dismiss]);

  const createTask = useCallback(async (openAfterCreate: boolean) => {
    const taskLine = line.trim();
    if (submitting) return;
    if (!taskLine) {
      if (attachments.length > 0) setStatus("Type a task title first.");
      return;
    }
    if (isCommandLine(taskLine)) {
      setStatus("Unknown command. Type > to list the available commands.");
      return;
    }
    if (accountConnected !== true) {
      setStatus("Connect your OpenTodo account before adding tasks.");
      return;
    }

    if (!pendingRequest.current || pendingRequest.current.line !== taskLine) {
      pendingRequest.current = { line: taskLine, key: crypto.randomUUID() };
    }
    const idempotencyKey = pendingRequest.current.key;
    refocusAfterSubmit.current = true;
    setSubmitting(true);
    setStatus("");

    try {
      const task = savedTask ?? await invoke<CreatedTask>("create_quick_add", {
        line: taskLine,
        idempotencyKey,
        selectedLabels,
      });
      if (attachments.length > 0) {
        // Keep the created task so that a retry only uploads what is missing.
        setSavedTask(task);
        const { failures } = await upload("task", task.id, attachments);
        if (failures.length > 0) {
          setStatus(`The task was added, but not everything was attached. Press Enter to retry. ${failures[0]}`);
          return;
        }
      }
      await finishTask(task, openAfterCreate);
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not add this task. Check the connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }, [accountConnected, attachments, finishTask, line, savedTask, selectedLabels, submitting, upload]);

  const tokenAtCaret = caret === null ? null : captureTokenAtCaret(line, caret);
  const suggestionsOpen = Boolean(
    tokenAtCaret && tokenAtCaret.start !== suggestionsClosedAt,
  );
  const visibleSuggestions = useMemo(
    () => tokenAtCaret && suggestions ? suggestionsForToken(tokenAtCaret, suggestions) : [],
    [suggestions, tokenAtCaret],
  );
  const suggestionListId = "capture-token-suggestions";

  const commands = useMemo(() => matchingCommands(line), [line]);
  const commandsOpen = commands.length > 0 && suggestionsClosedAt !== 0;
  const commandIndex = Math.min(activeCommand, commands.length - 1);
  const commandListId = "capture-commands";

  const resetTask = useCallback(() => {
    pendingRequest.current = null;
    setLine("");
    setCaret(0);
    setSuggestionsClosedAt(null);
    setSelectedLabels([]);
    setPreview(null);
    setPreviewLine("");
    setPreviewError("");
    setActiveCommand(0);
  }, []);

  function runCommand(command: PaletteCommand, rest: string) {
    resetTask();
    setStatus("");
    if (command.id === "note") setNoteTitle(rest);
  }

  const leaveNote = useCallback((nextStatus = "") => {
    refocusAfterNote.current = true;
    setNoteTitle(null);
    setStatus(nextStatus);
  }, []);

  // The task input exists only after the note composer has left the document, so
  // focus it once that render is committed rather than on the next frame.
  useEffect(() => {
    if (noteTitle !== null || !refocusAfterNote.current) return;
    refocusAfterNote.current = false;
    inputRef.current?.focus();
  }, [noteTitle]);

  useEffect(() => {
    if (noteTitle !== null) return;
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (commandsOpen) {
        setSuggestionsClosedAt(0);
        return;
      }
      if (suggestionsOpen && visibleSuggestions.length > 0 && tokenAtCaret) {
        setSuggestionsClosedAt(tokenAtCaret.start);
        return;
      }
      void dismiss();
    };

    window.addEventListener("keydown", handleWindowKeyDown, true);
    return () => window.removeEventListener("keydown", handleWindowKeyDown, true);
  }, [commandsOpen, dismiss, noteTitle, suggestionsOpen, tokenAtCaret, visibleSuggestions.length]);

  useEffect(() => {
    if (!isCommandLine(line) && suggestionsClosedAt !== null && tokenAtCaret?.start !== suggestionsClosedAt) {
      setSuggestionsClosedAt(null);
    }
  }, [line, suggestionsClosedAt, tokenAtCaret?.start]);

  function trackCaret(input = inputRef.current) {
    setCaret(input ? input.selectionStart : null);
  }

  function chooseSuggestion(suggestion: CaptureSuggestion) {
    if (!tokenAtCaret) return;
    const after = line.slice(tokenAtCaret.end).replace(/^\s*/, "");
    const nextLine = `${line.slice(0, tokenAtCaret.start)}${suggestion.token} ${after}`;
    const nextCaret = tokenAtCaret.start + suggestion.token.length + 1;
    const trimmed = nextLine.trim();
    pendingRequest.current = trimmed ? { line: trimmed, key: crypto.randomUUID() } : null;
    if (tokenAtCaret.kind === "label") {
      setSelectedLabels((current) => [
        ...current.filter((label) => label.token.toLowerCase() !== suggestion.token.toLowerCase()),
        { id: suggestion.id, name: suggestion.label, token: suggestion.token },
      ]);
    }
    setLine(nextLine);
    setCaret(nextCaret);
    setSuggestionsClosedAt(null);
    setActiveSuggestion(0);
    setStatus("");
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(nextCaret, nextCaret);
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (commandsOpen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActiveCommand((commandIndex + (event.key === "ArrowDown" ? 1 : commands.length - 1)) % commands.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        runCommand(commands[commandIndex]!, "");
        return;
      }
    }
    if (suggestionsOpen && visibleSuggestions.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActiveSuggestion((index) =>
          (index + (event.key === "ArrowDown" ? 1 : visibleSuggestions.length - 1)) % visibleSuggestions.length,
        );
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        chooseSuggestion(visibleSuggestions[Math.min(activeSuggestion, visibleSuggestions.length - 1)]!);
        return;
      }
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      void createTask(event.metaKey || event.ctrlKey || event.shiftKey);
    }
  }

  // While a newer preview is pending, keep what the latest edit did not touch so
  // the chips do not blink on every keystroke.
  const visibleChips = preview ? retainPreviewChips(previewLine, line.trim(), preview.chips) : [];
  const tintSegments = useMemo(
    () => getQuickAddTintSegments(line, previewLine, preview),
    [line, preview, previewLine],
  );

  useEffect(() => {
    const input = inputRef.current;
    const tintText = tintTextRef.current;
    if (input && tintText) tintText.style.transform = `translateX(-${input.scrollLeft}px)`;
  }, [line, preview, previewLine]);

  return (
    <main
      className="capture-root"
      onMouseDown={(event) => {
        // The window is taller than the card; its empty area counts as outside.
        if (event.target === event.currentTarget) void dismiss();
      }}
    >
      <section
        className="capture-card"
        aria-label="Quick Add task"
        onMouseDown={(event) => {
          // A click on the card's own background must not take focus from the field being edited.
          const target = event.target as Element;
          if (!target.closest("input, button, a, .cm-editor, [role=listbox]")) event.preventDefault();
        }}
      >
        {accountConnected === false && (
          <div className="capture-account-prompt" role="status">
            <span>Connect your OpenTodo account to preview and add tasks.</span>
            <button
              type="button"
              onClick={() => {
                void invoke("open_account_setup").catch(() => {
                  setStatus("Could not open account settings.");
                });
              }}
            >
              Connect account
            </button>
          </div>
        )}
        {noteTitle !== null ? (
          <NoteComposer
            initialTitle={noteTitle}
            accountConnected={accountConnected === true}
            suggestions={suggestions}
            onExit={leaveNote}
            onDismiss={dismiss}
            pinned={pinned}
            onTogglePin={() => changePin(!pinned)}
            onSaved={() => changePin(false)}
          />
        ) : (
        <>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void createTask(false);
          }}
        >
          <div className="capture-input-row">
            <svg className="capture-plus" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" /></svg>
            <div className="capture-input-wrap">
              <div className="capture-tint" aria-hidden="true">
                <span ref={tintTextRef} className="capture-tint-text">
                  {tintSegments.map((segment, index) => segment.kind
                    ? <mark key={`${segment.kind}-${index}`} data-hue={chipHue(segment.kind, segment.text)}>{segment.text}</mark>
                    : <span key={index}>{segment.text}</span>)}
                </span>
              </div>
              <input
                ref={inputRef}
                value={line}
                readOnly={locked}
                aria-busy={submitting}
                onChange={(event) => {
                  const nextLine = event.currentTarget.value;
                  const command = typedCommand(nextLine);
                  if (command) {
                    runCommand(command.command, command.rest);
                    return;
                  }
                  const trimmed = nextLine.trim();
                  pendingRequest.current = trimmed && !isCommandLine(nextLine)
                    ? { line: trimmed, key: crypto.randomUUID() }
                    : null;
                  const tokens = new Set(
                    nextLine
                      .split(/\s+/)
                      .map((word) => word.replace(/[,;]+$/g, "").toLowerCase()),
                  );
                  setSelectedLabels((current) => current.filter((label) => tokens.has(label.token.toLowerCase())));
                  setLine(nextLine);
                  setCaret(event.currentTarget.selectionStart);
                  setSuggestionsClosedAt(null);
                  setActiveSuggestion(0);
                  setStatus("");
                }}
                onClick={(event) => trackCaret(event.currentTarget)}
                onSelect={(event) => trackCaret(event.currentTarget)}
                onKeyUp={(event) => trackCaret(event.currentTarget)}
                onFocus={(event) => trackCaret(event.currentTarget)}
                onBlur={() => setCaret(null)}
                onScroll={(event) => {
                  if (tintTextRef.current) {
                    tintTextRef.current.style.transform = `translateX(-${event.currentTarget.scrollLeft}px)`;
                  }
                }}
                onKeyDown={handleKeyDown}
                placeholder="Add a task…"
                aria-label="Task title and details"
                role="combobox"
                aria-autocomplete="list"
                aria-haspopup="listbox"
                aria-expanded={commandsOpen || (suggestionsOpen && visibleSuggestions.length > 0)}
                aria-controls={commandsOpen ? commandListId
                  : suggestionsOpen && visibleSuggestions.length > 0 ? suggestionListId : undefined}
                aria-activedescendant={commandsOpen ? `${commandListId}-${commandIndex}`
                  : suggestionsOpen && visibleSuggestions.length > 0
                    ? `${suggestionListId}-${Math.min(activeSuggestion, visibleSuggestions.length - 1)}`
                    : undefined}
                autoComplete="off"
                spellCheck
                maxLength={2000}
              />
              {suggestionsOpen && tokenAtCaret && visibleSuggestions.length > 0 && (
                <SuggestionList
                  id={suggestionListId}
                  label={tokenAtCaret.kind === "project" ? "Projects" : "Labels"}
                  items={visibleSuggestions.map((suggestion) => ({
                    id: suggestion.id,
                    name: suggestion.label,
                    detail: suggestion.secondary,
                    color: suggestion.color,
                  }))}
                  activeIndex={Math.min(activeSuggestion, visibleSuggestions.length - 1)}
                  onActivate={setActiveSuggestion}
                  onChoose={(index) => chooseSuggestion(visibleSuggestions[index]!)}
                />
              )}
              {commandsOpen && (
                <SuggestionList
                  id={commandListId}
                  label="Commands"
                  items={commands.map((command) => ({ id: command.id, name: command.name, detail: command.hint, shortcut: `>${command.alias}` }))}
                  activeIndex={commandIndex}
                  onActivate={setActiveCommand}
                  onChoose={(index) => runCommand(commands[index]!, "")}
                />
              )}
            </div>
            <button
              className="capture-icon-button"
              type="button"
              onClick={() => void dismiss()}
              aria-label="Close Quick Add"
              title="Close (Escape)"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" /></svg>
            </button>
            <button
              className="capture-submit"
              type="submit"
              disabled={!line.trim() || isCommandLine(line) || submitting || accountConnected !== true}
              title="Add task (Enter)"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 5v3.5a3 3 0 0 1-3 3h-8m0 0L8 8m-3.5 3.5L8 15" /></svg>
              <span className="visually-hidden">Add task</span>
            </button>
          </div>
        </form>

        <div className={`capture-preview${attachments.length > 0 ? " note-details" : ""}`} aria-live="polite">
          {previewError ? <p className="capture-inline-error">{previewError}</p>
            : status && <p className={savedTask ? "capture-inline-error" : "capture-status"} role="status">{status}</p>}
          {((!previewError && !status && visibleChips.length > 0) || attachments.length > 0) && (
            <div className="capture-chips" aria-label="Task details">
              {!previewError && !status && visibleChips.slice(0, 8).map((chip, index) => (
                <span className="capture-chip" data-hue={chipHue(chip.kind, chip.text)} key={`${chip.kind}-${index}`}>
                  {chip.text}
                </span>
              ))}
              <AttachmentChips attachments={attachments} locked={locked} onRemove={(attachment) => remove(attachment.id)} />
            </div>
          )}
        </div>

        <footer className="capture-footer">
          <AttachmentControls disabled={locked} pinned={pinned} onTogglePin={() => changePin(!pinned)} onFiles={addFiles} />
          {savedTask ? (
            <button className="note-footer-button" type="button" disabled={submitting} onClick={() => void finishTask(savedTask, false)}>
              Skip missing files
            </button>
          ) : (
            <span className="capture-key-help"><kbd>&gt;</kbd> Commands</span>
          )}
          <span className="capture-spacer" />
          <span className="capture-key-help"><kbd>Enter</kbd> {savedTask ? "Retry" : "Add"}</span>
          <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>Enter</kbd> {savedTask ? "Retry and open" : "Add and open"}</span>
          <span className="capture-key-help"><kbd>Esc</kbd> Close</span>
        </footer>
        </>
        )}
      </section>
    </main>
  );
}
