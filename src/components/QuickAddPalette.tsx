import { refocus } from "./refocus";
import { inboxNotice } from "./workspaceModel";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AttachmentChips, AttachmentControls } from "./AttachmentControls";
import {
  captureTokenAtCaret,
  suggestionsForToken,
  type CaptureSuggestion,
  type CaptureSuggestions,
} from "./captureSuggestions";
import { isCommandLine, matchingCommands, typedCommand, type PaletteCommand } from "./commands";
import { loadMarkdownEditor, MarkdownEditor } from "./LazyMarkdownEditor";
import { hasToken, setDue, setPriority, setProject, toggleToken } from "./lineTokens";
import type { MarkdownEditorHandle } from "./MarkdownEditor";
import { imageEmbed, referencedAttachmentIds, resolveEmbeds } from "./noteAttachments";
import { DailyComposer } from "./DailyComposer";
import { NoteComposer } from "./NoteComposer";
import { barInset, grow, type Shift, shrink } from "./pageMotion";
import { Planner } from "./Planner";
import type { PlannerEntry } from "./shortcuts";
import { ALT_KEY, MOD_KEY } from "./platform";
import { useDictation } from "./useDictation";
import { withDictation } from "./dictationModel";
import { createPreviewBudget } from "./previewBudget";
import { rebaseQuickAddChips, retainPreviewChips, type QuickAddChip } from "./quickAddChips";
import { type Running, RunningLine } from "./RunningTimer";
import { TIMER_MATCHES_ID, TimerMatches, useTimerMatches } from "./TimerMatches";
import { duration } from "./timerText";
import { QuickToolbar, type DueChange, type ToolbarMenu } from "./QuickToolbar";
import { AppendPanel } from "./AppendPanel";
import { SearchPanel } from "./SearchPanel";
import { SettingsPage } from "./SettingsPage";
import { TaskView } from "./TaskView";
import { SuggestionList } from "./SuggestionList";
import { useAttachments } from "./useAttachments";
import { useTimeFormat } from "./timeFormatSync";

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
  bodyVersion: string;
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
    __BUDDY_CAPTURE__?: boolean;
    /** Set with each activation: which global shortcut showed Quick Add. */
    __buddyCaptureMode?: "task" | "note" | "daily" | "";
  }
}

type Page = "planner" | "settings" | "account";

export function QuickAddPalette() {
  useTimeFormat();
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
  // The text a note starts with when a task is turned into one.
  const [noteBody, setNoteBody] = useState("");
  // The composer open is the line for today's note, not a new note.
  const [dailyOpen, setDailyOpen] = useState(false);
  // Something the open note should tell its writer; a new object each time.
  const [notice, setNotice] = useState<{ text: string } | undefined>(undefined);
  const dailyOpenRef = useRef(false);
  const dailyLineRef = useRef("");
  dailyOpenRef.current = dailyOpen;
  // The search mode adds a line to a note or task instead of viewing one.
  const [appending, setAppending] = useState(false);
  // Null outside search; otherwise the text the search started with.
  const [searchStart, setSearchStart] = useState<string | null>(null);
  // A task chosen in the tray panel, shown without going through search.
  const [trayTask, setTrayTask] = useState<string | null>(null);
  // The larger pages that take the place of the palette in the same window.
  const [page, setPage] = useState<Page | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  // The page shown before this one, so that Settings goes back to the Planner it was opened from.
  const pageTrail = useRef<{ now: Page | null; before: Page | null }>({ now: null, before: null });
  useEffect(() => {
    if (pageTrail.current.now !== page) pageTrail.current = { now: page, before: pageTrail.current.now };
  }, [page]);
  const unsavedTaskRef = useRef(false);
  const noteOpenRef = useRef(false);
  const noteEmptyRef = useRef(true);
  noteOpenRef.current = noteTitle !== null;
  const reportUnsaved = useCallback((unsaved: boolean) => { unsavedTaskRef.current = unsaved; }, []);
  const [activeCommand, setActiveCommand] = useState(0);
  // Set by `>t`: the task being written gets a timer once it is added.
  const [timed, setTimed] = useState(false);
  const [running, setRunning] = useState<Running | null>(null);
  const [suggestions, setSuggestions] = useState<CaptureSuggestions | null>(null);
  const [suggestionsClosedAt, setSuggestionsClosedAt] = useState<number | null>(null);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [selectedLabels, setSelectedLabels] = useState<SelectedCaptureLabel[]>([]);

  const [pinned, setPinned] = useState(false);
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  // Set once the task exists on the server while some attachments are still missing.
  const [savedTask, setSavedTask] = useState<CreatedTask | null>(null);
  // Null while the description is closed.
  const [description, setDescription] = useState<string | null>(null);
  const [menu, setMenu] = useState<ToolbarMenu | null>(null);
  const editorRef = useRef<MarkdownEditorHandle>(null);
  const { attachments, addFiles, remove, clear, upload } = useAttachments({
    active: page === null && noteTitle === null && searchStart === null && trayTask === null && !submitting && savedTask === null,
    count: (held) => held.length,
    onAdded: (added) => {
      setStatus("");
      const embeds = added.filter((attachment) => attachment.url).map((attachment) => imageEmbed(attachment.name, attachment.id));
      // Pictures go into the description only while it is open; otherwise they are plain attachments.
      if (embeds.length > 0) editorRef.current?.insertLine(embeds.join("\n"));
    },
    onProblem: (message) => setStatus(message),
  });
  const locked = submitting || savedTask !== null;
  const lineRef = useRef(line);
  lineRef.current = line;
  const dictation = useDictation(
    useCallback((text: string) => {
      applyLine(withDictation(lineRef.current, text));
      inputRef.current?.focus();
    }, []),
    useCallback((message: string) => setStatus(message), []),
  );

  const changePin = useCallback((next: boolean) => {
    setPinned(next);
    void invoke("set_capture_pinned", { pinned: next }).catch(() => setPinned(false));
  }, []);

  useEffect(() => void loadMarkdownEditor(), []);

  const shownStatus = dictation.state === "listening" ? `Listening… ${MOD_KEY} ⇧ D writes it down, Esc drops it.`
    : dictation.state === "sending" ? "Writing it down…" : status;

  // ⌘⇧D starts and stops dictating; Escape while listening drops the recording.
  useEffect(() => {
    const dictate = (event: globalThis.KeyboardEvent) => {
      if (page !== null || noteTitle !== null || searchStart !== null || trayTask !== null || locked) return;
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== "d") return;
      event.preventDefault();
      dictation.toggle();
    };
    const drop = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || dictation.state === "idle") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      dictation.cancel();
    };
    window.addEventListener("keydown", dictate, true);
    window.addEventListener("keydown", drop, true);
    return () => {
      window.removeEventListener("keydown", dictate, true);
      window.removeEventListener("keydown", drop, true);
    };
  }, [dictation, locked, noteTitle, page, searchStart, trayTask]);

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
    window.addEventListener("buddy-for-opentodo-drag", drag);
    return () => window.removeEventListener("buddy-for-opentodo-drag", drag);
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

  const refreshTimer = useCallback(() => {
    void invoke<Running | null>("capture_timer").then(setRunning).catch(() => setRunning(null));
  }, []);

  const stopTimer = useCallback(async () => {
    try {
      const stopped = await invoke<Running | null>("stop_capture_timer");
      setRunning(null);
      setStatus(stopped
        ? `Stopped the timer on “${stopped.title}” after ${duration(Date.now() - stopped.startedAt)}.`
        : "No timer is running.");
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not stop the timer.");
      refreshTimer();
    }
  }, [refreshTimer]);

  useEffect(() => {
    if (accountConnected !== true) {
      setRunning(null);
      return;
    }
    refreshTimer();
    window.addEventListener("buddy-for-opentodo-activate-capture", refreshTimer);
    return () => window.removeEventListener("buddy-for-opentodo-activate-capture", refreshTimer);
  }, [accountConnected, refreshTimer, noteTitle, searchStart, trayTask]);

  const dismiss = useCallback(async () => {
    try {
      await invoke("dismiss_capture_window");
      // Dismissing releases the pin on the native side as well.
      setPinned(false);
      // The next opening starts on Quick Add, without showing the page left behind.
      setPage(null);
      return true;
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not close Quick Add.");
      return false;
    }
  }, []);

  /** Shows a page and sizes the window for it. */
  const showPage = useCallback((next: Page | null) => {
    setPage(next);
    void invoke("set_capture_page", { page: next ?? "capture" }).catch(() => undefined);
  }, []);

  const plannerView = useRef<PlannerEntry>("today");
  const caretAtStart = useRef(false);
  const cardRef = useRef<HTMLElement>(null);
  const barSize = useRef({ width: 852, height: 148 });
  const growFrom = useRef<string | null>(null);
  const moving = useRef(false);

  /** Moves between pages, growing out of the bar and shrinking back into it. */
  const goPage = useCallback((next: Page | null) => {
    if (moving.current) return;
    refocusAfterNote.current = true;
    setStatus("");
    // The larger pages share one size.
    if ((pageRef.current === null) === (next === null)) {
      showPage(next);
      return;
    }
    moving.current = true;
    void (async () => {
      const card = cardRef.current;
      if (next === null) {
        if (card) await shrink(card, barInset(barSize.current));
        showPage(null);
      } else {
        if (card) barSize.current = { width: card.offsetWidth, height: card.offsetHeight };
        const shift = await invoke<Shift | null>("set_capture_page", { page: next }).catch(() => null);
        growFrom.current = barInset(barSize.current, shift ?? undefined);
        setPage(next);
      }
    })().finally(() => {
      moving.current = false;
    });
  }, [showPage]);

  useLayoutEffect(() => {
    if (page !== null && growFrom.current && cardRef.current) grow(cardRef.current, growFrom.current);
    growFrom.current = null;
  }, [page]);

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
      requestAnimationFrame(() => refocus(inputRef.current));
    };
    window.addEventListener("buddy-for-opentodo-activate-capture", activate);
    void checkAccount(true);
    void invoke("capture_window_ready").catch(() => {
      setStatus("Quick Add could not finish starting. Try opening it again from the tray.");
    });
    return () => {
      window.removeEventListener("buddy-for-opentodo-activate-capture", activate);
    };
  }, [checkAccount]);

  useEffect(() => {
    if (submitting || !refocusAfterSubmit.current) return;
    refocusAfterSubmit.current = false;
    // The render that unlocked the line is already committed, even when the
    // focused element (the description editor) has just been removed.
    const input = inputRef.current;
    if (!input || input.disabled) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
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
      void invoke<QuickAddPreview>("preview_quick_add", { line: trimmed })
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
    setDescription(null);
    setMenu(null);
    setTimed(false);
    clear();
    changePin(false);
    refreshTimer();
    setStatus(`Added “${task.title}”.${task.warnings.length > 0 ? ` ${task.warnings.join(" ")}` : ""}`);

    if (openAfterCreate) {
      try {
        await invoke("open_task_in_pwa", { taskId: task.id });
        refocusAfterSubmit.current = !(await dismiss());
      } catch (error) {
        setStatus(typeof error === "string" ? error : "The task was added, but its OpenTodo page could not be opened.");
      }
    }
  }, [changePin, clear, dismiss, refreshTimer]);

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
      setMenu(null);
      let task = savedTask ?? await invoke<CreatedTask>("create_quick_add", {
        line: taskLine,
        idempotencyKey,
        selectedLabels,
        // Pictures are added to the text once the server has them.
        description: description?.trim() ? resolveEmbeds(description, new Map()) : null,
      });
      if (attachments.length > 0) {
        // Keep the created task so that a retry only uploads what is missing.
        setSavedTask(task);
        const { uploaded, failures } = await upload("task", task.id, attachments);
        const stored = new Map([...attachments, ...uploaded].flatMap((attachment) =>
          attachment.serverId ? [[attachment.id, attachment.serverId] as const] : []));
        if (description && [...referencedAttachmentIds(description)].some((id) => stored.has(id))) {
          try {
            const bodyVersion = await invoke<string>("update_description", {
              ownerKind: "task",
              ownerId: task.id,
              body: resolveEmbeds(description, stored),
              bodyVersion: task.bodyVersion,
            });
            task = { ...task, bodyVersion };
            setSavedTask(task);
          } catch (error) {
            failures.push(typeof error === "string" ? error : "The pictures could not be placed in the description.");
          }
        }
        if (failures.length > 0) {
          setStatus(`The task was added, but not everything was attached. Press Enter to retry. ${failures[0]}`);
          return;
        }
      }
      if (timed) {
        try {
          await invoke("set_task_timer", { taskId: task.id, running: true });
          task = { ...task, warnings: [...task.warnings, "Timer started."] };
        } catch (error) {
          const reason = typeof error === "string" ? error : "Open the task to start it.";
          task = { ...task, warnings: [...task.warnings, `The timer did not start. ${reason}`] };
        }
      }
      await finishTask(task, openAfterCreate);
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not add this task. Check the connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }, [accountConnected, attachments, description, finishTask, line, savedTask, selectedLabels, submitting, timed, upload]);

  function applyLine(nextLine: string) {
    if (nextLine.length > 2000) return;
    const trimmed = nextLine.trim();
    pendingRequest.current = trimmed ? { line: trimmed, key: crypto.randomUUID() } : null;
    setLine(nextLine);
    setCaret(null);
    setStatus("");
  }

  function focusLine() {
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }

  function closeMenu() {
    setMenu(null);
    focusLine();
  }

  function openDescription() {
    setDescription((current) => current ?? "");
    setMenu(null);
  }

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

  // After `>t`, tasks that already exist can be timed instead of adding one.
  const timerMatches = useTimerMatches(
    timed && accountConnected === true && noteTitle === null && searchStart === null && trayTask === null
      && !locked && description === null && attachments.length === 0,
    line,
  );
  const matchesOpen = timerMatches.length > 0 && !commandsOpen && !(suggestionsOpen && visibleSuggestions.length > 0);
  const [activeMatch, setActiveMatch] = useState(-1);
  // Enter adds a new task until another one is picked.
  useEffect(() => setActiveMatch(-1), [line]);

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

  async function timeExisting(task: { id: string; title: string }, openAfter: boolean) {
    if (submitting) return;
    setSubmitting(true);
    refocusAfterSubmit.current = true;
    try {
      await invoke("set_task_timer", { taskId: task.id, running: true });
      resetTask();
      setTimed(false);
      setStatus(`Timer started on “${task.title}”.`);
      refreshTimer();
      if (openAfter) {
        await invoke("open_task_in_pwa", { taskId: task.id });
        refocusAfterSubmit.current = !(await dismiss());
      }
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not start the timer.");
    } finally {
      setSubmitting(false);
    }
  }

  // The server files a task without a project in the default workspace.
  const fields = preview?.fields as { project_id?: unknown } | undefined;
  const workspaceNote = preview && line.trim() && !fields?.project_id ? inboxNotice() : null;

  function openPlanner(view: PlannerEntry) {
    void invoke<boolean>("open_planner_window", { view })
      .catch(() => false)
      .then((inItsWindow) => {
        if (inItsWindow) {
          void dismiss();
          return;
        }
        plannerView.current = view;
        goPage("planner");
      });
  }

  /** Back to the bar, with a day or a list already on an empty line. */
  function addOn(context?: string) {
    if (context && !line.trim()) {
      applyLine(` ${context}`);
      setCaret(0);
      caretAtStart.current = true;
    }
    goPage(null);
  }

  /** Today's note: what was typed becomes its next entry. */
  function openDaily(entry: string) {
    // What a task has beyond its title would be lost: ask to finish it first.
    if (attachments.length > 0 || (description ?? "").trim()) {
      setStatus("This task has a description or files. Add the task first, or clear them to write in today's note.");
      return;
    }
    resetTask();
    setDescription(null);
    setTimed(false);
    noteEmptyRef.current = true;
    setNoteBody(entry);
    setDailyOpen(true);
    setNoteTitle("");
  }

  /** A task being written becomes a note: the line is the title, the description the body. */
  function switchToNote() {
    if (attachments.length > 0) {
      setStatus("Files are attached to this task. Add the task first, or remove them to write a note.");
      return;
    }
    const title = line.trim();
    const body = description ?? "";
    resetTask();
    setDescription(null);
    setTimed(false);
    setNoteBody(body);
    setNoteTitle(title);
  }

  /** A note being written becomes a task: the title is the line, the body the description. */
  function switchToTask(title: string, body: string) {
    refocusAfterNote.current = true;
    setNoteTitle(null);
    setNoteBody("");
    applyLine(title);
    setDescription(body.trim() ? body : null);
    setStatus("");
  }

  function runCommand(command: PaletteCommand, rest: string) {
    resetTask();
    setStatus("");
    setTimed(command.id === "timer");
    if (command.id === "daily") openDaily(rest);
    else if (command.id === "note") { setNoteBody(""); setDailyOpen(false); setNoteTitle(rest); }
    else if (command.id === "find" || command.id === "append") {
      setAppending(command.id === "append");
      setSearchStart(rest);
    }
    else if (command.id === "stop") void stopTimer();
    else if (command.id === "planner" || command.id === "today") openPlanner("today");
    else if (command.id === "upcoming" || command.id === "inbox" || command.id === "anytime" || command.id === "agenda" || command.id === "day" || command.id === "week" || command.id === "month" || command.id === "quarter" || command.id === "plan" || command.id === "workspaces") openPlanner(command.id);
    else if (command.id === "settings") goPage("settings");
    else if (rest) applyLine(rest);
  }

  const leaveMode = useCallback((nextStatus = "") => {
    refocusAfterNote.current = true;
    setDailyOpen(false);
    setSearchStart(null);
    setAppending(false);
    setNoteTitle(null);
    setStatus(nextStatus);
  }, []);

  // The task input exists only after the other mode has left the document, so
  // focus it once that render is committed rather than on the next frame.
  useEffect(() => {
    if (page !== null || noteTitle !== null || searchStart !== null || trayTask !== null || !refocusAfterNote.current) return;
    refocusAfterNote.current = false;
    inputRef.current?.focus();
    // The title is typed in front of the day.
    if (caretAtStart.current) inputRef.current?.setSelectionRange(0, 0);
    caretAtStart.current = false;
  }, [noteTitle, page, searchStart, trayTask]);

  useEffect(() => {
    if (page !== "account") return;
    void invoke("set_capture_pinned", { pinned: true }).catch(() => undefined);
    return () => {
      void invoke("set_capture_pinned", { pinned: pinnedRef.current }).catch(() => undefined);
    };
  }, [page]);

  const applyLineRef = useRef<(line: string) => void>(() => undefined);
  applyLineRef.current = applyLine;
  const openDailyRef = useRef<(entry: string) => void>(() => undefined);
  openDailyRef.current = openDaily;
  const switchToNoteRef = useRef<() => void>(() => undefined);
  switchToNoteRef.current = switchToNote;

  // ⌘⌥X turns the task being written into a note.
  useEffect(() => {
    if (page !== null || noteTitle !== null || searchStart !== null || trayTask !== null || locked) return;
    const toNote = (event: globalThis.KeyboardEvent) => {
      // The code, not the letter: Option X types a different character on a Mac.
      if (!(event.metaKey || event.ctrlKey) || !event.altKey || event.code !== "KeyX") return;
      event.preventDefault();
      switchToNoteRef.current();
    };
    window.addEventListener("keydown", toNote, true);
    return () => window.removeEventListener("keydown", toNote, true);
  }, [locked, noteTitle, page, searchStart, trayTask]);

  const handoffRef = useRef<(handoff: { to: "add" | "search"; context: string | null }) => void>(() => undefined);
  handoffRef.current = ({ to, context }) => {
    // Unsaved text and a note being written stay in front.
    if (unsavedTaskRef.current || noteOpenRef.current) {
      showPage(pageRef.current);
      return;
    }
    setTrayTask(null);
    showPage(null);
    refocusAfterNote.current = true;
    setSearchStart(to === "search" ? "" : null);
    if (to === "add") addOn(context ?? undefined);
  };

  // The window reopens ready for a new task, or on the page or task chosen in
  // the tray. Unsaved text and a note being written are left in place.
  useEffect(() => {
    const open = () => {
      // Read before anything is awaited: it belongs to this activation only.
      const mode = window.__buddyCaptureMode ?? "";
      window.__buddyCaptureMode = "";
      void (async () => {
        const handoff = await invoke<{ to: "add" | "search"; context: string | null } | null>("take_handoff");
        if (handoff) {
          handoffRef.current(handoff);
          return;
        }
        const requested = await invoke<Page | "capture" | null>("take_requested_page");
        const taskId = await invoke<string | null>("take_requested_task");
        if (dailyOpenRef.current && (mode === "task" || mode === "note")) {
          // Another shortcut: what is typed on the line goes with you.
          const typed = dailyLineRef.current.trim();
          if (mode === "note") {
            setDailyOpen(false);
            setNoteBody("");
            setNoteTitle(typed);
          } else {
            leaveMode();
            if (typed) applyLineRef.current(typed);
          }
          return;
        }
        if (mode === "daily") {
          if (pageRef.current !== null) showPage(null);
          if (noteOpenRef.current && !dailyOpenRef.current && !noteEmptyRef.current) {
            // A note being written is not given up for a line of the day.
            setNotice({ text: "Finish or clear what you are writing first." });
            return;
          }
          if (!dailyOpenRef.current) openDailyRef.current(lineRef.current.trim());
          return;
        }
        if (mode === "note") {
          // A task already typed becomes the note's title, so nothing is lost.
          if (pageRef.current !== null) showPage(null);
          if (!noteOpenRef.current) switchToNoteRef.current();
          return;
        }
        const next = requested === "capture" ? null : requested;
        if (dailyOpenRef.current && (next || taskId)) {
          // The tray or Settings asked for something while the line of the day is open:
          // an empty line gives way, one with text stays and says why.
          if (dailyLineRef.current.trim()) {
            setNotice({ text: "Finish or clear what you are writing first." });
            return;
          }
          leaveMode();
        }
        if (unsavedTaskRef.current) {
          showPage(pageRef.current);
          return;
        }
        if (noteOpenRef.current && next) {
          // Settings or the Planner were asked for: an empty note gives way,
          // one with text stays and says why.
          if (!noteEmptyRef.current) {
            setNotice({ text: "Finish or clear what you are writing first." });
            showPage(pageRef.current);
            return;
          }
          leaveMode();
        } else if (noteOpenRef.current) {
          // An empty note left behind gives way to the task bar the next time.
          if (noteEmptyRef.current && !requested && !taskId) {
            leaveMode();
            return;
          }
          // A shortcut was pressed over text that is still being written: keep it, and say so.
          if (mode === "task") setNotice({ text: "Finish or clear what you are writing first." });
          showPage(requested === null ? pageRef.current : null);
          return;
        }
        setTrayTask(taskId);
        if (next === "planner") plannerView.current = "today";
        if (taskId || next) {
          refocusAfterNote.current = true;
          setSearchStart(null);
        }
        showPage(next);
      })().catch(() => undefined);
    };
    window.addEventListener("buddy-for-opentodo-activate-capture", open);
    return () => window.removeEventListener("buddy-for-opentodo-activate-capture", open);
  }, []);

  // ⌘K finds a task, as it opens search in OpenTodo.
  useEffect(() => {
    if (page !== null || noteTitle !== null || searchStart !== null || trayTask !== null) return;
    const find = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      setStatus("");
      setMenu(null);
      setSearchStart("");
    };
    window.addEventListener("keydown", find, true);
    return () => window.removeEventListener("keydown", find, true);
  }, [noteTitle, page, searchStart, trayTask]);

  useEffect(() => {
    if (page !== null || noteTitle !== null || searchStart !== null || trayTask !== null) return;
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (menu) {
        setMenu(null);
        inputRef.current?.focus();
        return;
      }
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
  }, [commandsOpen, dismiss, menu, noteTitle, page, searchStart, suggestionsOpen, tokenAtCaret, trayTask, visibleSuggestions.length]);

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
    if (matchesOpen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const choices = timerMatches.length + 1;
        setActiveMatch((index) => ((index + 1 + (event.key === "ArrowDown" ? 1 : choices - 1)) % choices) - 1);
        return;
      }
      const match = timerMatches[activeMatch];
      if (event.key === "Enter" && !event.shiftKey && match) {
        event.preventDefault();
        event.stopPropagation();
        void timeExisting(match, event.metaKey || event.ctrlKey);
        return;
      }
    }
    if (event.key === "Backspace" && timed && !line) {
      event.preventDefault();
      setTimed(false);
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey && !event.metaKey && !event.ctrlKey) {
        if (!locked) openDescription();
        return;
      }
      void createTask(event.metaKey || event.ctrlKey);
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

  if (page !== null) {
    return (
      <main
        className="capture-root"
        data-page={page}
        onMouseDown={(event) => {
          // A stray click beside the card must not throw away a drawing or unsaved text.
          if (event.target === event.currentTarget && !unsavedTaskRef.current) void dismiss();
        }}
      >
        <section className="floating-page" key="page" ref={cardRef} aria-label="Buddy for OpenTodo">
          {page === "planner" ? (
            <Planner
              initialView={plannerView.current}
              pinned={pinned}
              onTogglePin={() => changePin(!pinned)}
              onUnsaved={reportUnsaved}
              onQuickAdd={addOn}
              onSettings={() => goPage("settings")}
              onClose={() => void dismiss()}
            />
          ) : (
            <SettingsPage
              account={page === "account"}
              connected={accountConnected === true}
              pinned={pinned}
              onTogglePin={() => changePin(!pinned)}
              onChangeAccount={() => goPage("account")}
              onSignedOut={() => {
                void checkAccount(true);
                goPage("account");
              }}
              onGo={(to) => (to === "settings" ? undefined : openPlanner(to))}
              onConnected={() => {
                void checkAccount(true);
                goPage(null);
                setStatus("Account connected.");
              }}
              onBack={() => {
                if (page !== "settings") {
                  goPage(page === "account" && accountConnected === true ? "settings" : null);
                  return;
                }
                // Opened from the Planner's own window: go back to that window.
                void invoke<boolean>("return_to_planner_window")
                  .then((returned) => {
                    if (returned) void dismiss();
                    else goPage(pageTrail.current.before === "planner" ? "planner" : null);
                  })
                  .catch(() => goPage(null));
              }}
              onClose={() => void dismiss()}
            />
          )}
        </section>
      </main>
    );
  }

  return (
    <main
      className="capture-root"
      onMouseDown={(event) => {
        // The window is taller than the card; its empty area counts as outside.
        if (event.target !== event.currentTarget) return;
        if (menu) closeMenu();
        else void dismiss();
      }}
    >
      <section
        className="capture-card"
        key="bar"
        ref={cardRef}
        aria-label="Quick Add task"
        onMouseDown={(event) => {
          // A click on the card's own background must not take focus from the field being edited.
          const target = event.target as Element;
          if (!target.closest("input, textarea, select, label, button, a, .cm-editor, [role=listbox], .toolbar-popover")) {
            event.preventDefault();
            // The bar is moved by its background; a scrollbar is left to scroll.
            if (event.button === 0 && !menu && target.scrollHeight <= target.clientHeight) {
              void getCurrentWindow().startDragging().catch(() => undefined);
            }
          }
          if (menu && !target.closest(".quick-toolbar")) setMenu(null);
        }}
      >
        {accountConnected === false && (
          <div className="capture-account-prompt" role="status">
            <span>Connect your OpenTodo account to preview and add tasks.</span>
            <button
              type="button"
              onClick={() => {
                goPage("account");
              }}
            >
              Connect account
            </button>
          </div>
        )}
        {trayTask !== null ? (
          <TaskView
            key={trayTask}
            taskId={trayTask}
            suggestions={suggestions}
            pinned={pinned}
            onTogglePin={() => changePin(!pinned)}
            onUnsaved={reportUnsaved}
            onBack={() => { setTrayTask(null); void dismiss(); }}
            onChanged={() => undefined}
            onOpenInWeb={(taskId) => {
              void invoke("open_task_in_pwa", { taskId })
                .then(() => { setTrayTask(null); return dismiss(); })
                .catch(() => setStatus("Could not open the task in OpenTodo."));
            }}
            onDismiss={() => { setTrayTask(null); void dismiss(); }}
          />
        ) : noteTitle !== null && dailyOpen ? (
          <DailyComposer
            onLine={(text) => { dailyLineRef.current = text; }}
            initialLine={noteBody}
            notice={notice}
            onEmpty={(empty) => { noteEmptyRef.current = empty; }}
            accountConnected={accountConnected === true}
            onExit={leaveMode}
            onDismiss={dismiss}
            pinned={pinned}
            onTogglePin={() => changePin(!pinned)}
          />
        ) : noteTitle !== null ? (
          <NoteComposer
            initialTitle={noteTitle}
            initialBody={noteBody}
            notice={notice}
            onSwitchToTask={switchToTask}
            onEmpty={(empty) => { noteEmptyRef.current = empty; }}
            accountConnected={accountConnected === true}
            suggestions={suggestions}
            onExit={leaveMode}
            onDismiss={dismiss}
            pinned={pinned}
            onTogglePin={() => changePin(!pinned)}
            onSaved={() => changePin(false)}
          />
        ) : searchStart !== null && appending ? (
          <AppendPanel
            initialQuery={searchStart}
            accountConnected={accountConnected === true}
            suggestions={suggestions}
            onExit={leaveMode}
            onDismiss={dismiss}
          />
        ) : searchStart !== null ? (
          <SearchPanel
            initialQuery={searchStart}
            accountConnected={accountConnected === true}
            suggestions={suggestions}
            timedTaskId={running?.taskId ?? null}
            onTimerChanged={refreshTimer}
            pinned={pinned}
            onTogglePin={() => changePin(!pinned)}
            onUnsaved={reportUnsaved}
            onExit={leaveMode}
            onDismiss={dismiss}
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
                  setMenu(null);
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
                placeholder={timed ? "Find a task to time, or type a new one…" : "Add a task…"}
                aria-label="Task title and details"
                role="combobox"
                aria-autocomplete="list"
                aria-haspopup="listbox"
                aria-expanded={commandsOpen || matchesOpen || (suggestionsOpen && visibleSuggestions.length > 0)}
                aria-controls={commandsOpen ? commandListId
                  : suggestionsOpen && visibleSuggestions.length > 0 ? suggestionListId
                    : matchesOpen ? TIMER_MATCHES_ID : undefined}
                aria-activedescendant={commandsOpen ? `${commandListId}-${commandIndex}`
                  : suggestionsOpen && visibleSuggestions.length > 0
                    ? `${suggestionListId}-${Math.min(activeSuggestion, visibleSuggestions.length - 1)}`
                    : matchesOpen ? `${TIMER_MATCHES_ID}-${activeMatch + 1}` : undefined}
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
            <QuickToolbar
              open={menu}
              disabled={locked}
              projects={suggestions && menu === "project"
                ? suggestionsForToken({ kind: "project", start: 0, end: 0, query: "" }, suggestions, 100) : []}
              labels={suggestions && menu === "label"
                ? suggestionsForToken({ kind: "label", start: 0, end: 0, query: "" }, suggestions, 100) : []}
              isLabelSelected={(label) => hasToken(line, label.token)}
              onOpen={(next) => {
                if (next === "project" || next === "label") void refreshSuggestions();
                setCaret(null);
                setMenu(next);
              }}
              onDue={(change: DueChange, close) => {
                let offset = 0;
                const due = tintSegments.flatMap((segment) => {
                  const start = offset;
                  offset += segment.text.length;
                  return segment.kind === "due" ? [{ start, end: offset }] : [];
                });
                applyLine(setDue(line, due, change));
                if (close) closeMenu();
              }}
              onPriority={(priority) => { applyLine(setPriority(line, priority)); closeMenu(); }}
              onProject={(project) => { applyLine(setProject(line, project.token)); closeMenu(); }}
              onLabel={(label) => {
                const next = toggleToken(line, label.token);
                setSelectedLabels((current) => [
                  ...current.filter((candidate) => candidate.token.toLowerCase() !== label.token.toLowerCase()),
                  ...(hasToken(next, label.token) ? [{ id: label.id, name: label.label, token: label.token }] : []),
                ]);
                applyLine(next);
              }}
            />
            <button
              className="capture-icon-button capture-dictate"
              type="button"
              data-listening={dictation.state === "listening" || undefined}
              data-busy={dictation.state === "sending" || undefined}
              disabled={locked || dictation.state === "sending" || accountConnected !== true}
              aria-pressed={dictation.state === "listening"}
              onClick={() => dictation.toggle()}
              aria-label={dictation.state === "listening" ? "Stop dictating" : "Dictate a task"}
              title={dictation.state === "listening" ? `Stop and write it (${MOD_KEY} ⇧ D, Esc drops it)` : `Dictate a task (${MOD_KEY} ⇧ D)`}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 12.500a2.500 2.500 0 0 0 2.500-2.500V5.500a2.500 2.500 0 0 0-5 0V10a2.500 2.500 0 0 0 2.500 2.500ZM5.500 9.500a4.500 4.500 0 0 0 9 0M10 14v3" /></svg>
            </button>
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

        {description !== null && (
          <div className="note-editor-slot task-description">
            <Suspense fallback={null}>
              <MarkdownEditor
                handle={editorRef}
                label="Task description"
                resolveImage={(id) => attachments.find((attachment) => attachment.id === id)?.url ?? undefined}
                value={description}
                readOnly={locked}
                onChange={(next) => {
                  // A changed description is a different task for the idempotency key.
                  if (pendingRequest.current) pendingRequest.current = { ...pendingRequest.current, key: crypto.randomUUID() };
                  setDescription(next);
                  setStatus("");
                  setMenu(null);
                }}
                onSave={(open) => void createTask(open)}
                onEmptyBackspace={() => { setDescription(null); focusLine(); }}
              />
            </Suspense>
          </div>
        )}

        {timed ? (
          <div className="capture-timer" data-pending>
            <i aria-hidden="true" />
            <span>{matchesOpen ? "Press ↓ to time one of your tasks" : "A timer starts when you add this task"}{running ? ", replacing the running one" : ""}.</span>
            <button type="button" onClick={() => { setTimed(false); focusLine(); }}>Cancel</button>
          </div>
        ) : running && !line && description === null && (
          <RunningLine timer={running} onStop={() => { void stopTimer(); focusLine(); }} />
        )}

        {matchesOpen && (
          <TimerMatches
            line={line}
            matches={timerMatches}
            activeIndex={activeMatch}
            suggestions={suggestions}
            onActivate={setActiveMatch}
            onAdd={() => void createTask(false)}
            onStart={(task) => void timeExisting(task, false)}
          />
        )}

        <div className={`capture-preview${attachments.length > 0 ? " note-details" : ""}`} aria-live="polite">
          {previewError ? <p className="capture-inline-error">{previewError}</p>
            : shownStatus && <p className={savedTask ? "capture-inline-error" : "capture-status"} role="status">{shownStatus}</p>}
          {((!previewError && !shownStatus && (visibleChips.length > 0 || workspaceNote)) || attachments.length > 0) && (
            <div className="capture-chips" aria-label="Task details">
              {!previewError && !shownStatus && visibleChips.slice(0, 8).map((chip, index) => (
                <span className="capture-chip" data-hue={chipHue(chip.kind, chip.text)} key={`${chip.kind}-${index}`}>
                  {chip.text}
                </span>
              ))}
              {!previewError && !shownStatus && workspaceNote && (
                <span className="capture-chip" data-hue="slate" title="A task without a project goes to the Inbox of your default workspace.">{workspaceNote}</span>
              )}
              <AttachmentChips
                attachments={attachments}
                locked={locked}
                onRemove={(attachment) => {
                  if (attachment.url) editorRef.current?.removeText(imageEmbed(attachment.name, attachment.id));
                  remove(attachment.id);
                }}
              />
            </div>
          )}
        </div>

        <footer className="capture-footer">
          <AttachmentControls disabled={locked} pinned={pinned} onTogglePin={() => changePin(!pinned)} onFiles={addFiles} />
          {savedTask ? (
            <button className="note-footer-button" type="button" disabled={submitting} onClick={() => { void finishTask(savedTask, false); focusLine(); }}>
              Skip missing files
            </button>
          ) : (
            <span className="capture-key-help"><kbd>&gt;</kbd> Commands</span>
          )}
          <span className="capture-spacer" />
          {description === null ? (
            <>
              <span className="capture-key-help"><kbd>Shift</kbd><kbd>Enter</kbd> Description</span>
              <span className="capture-key-help"><kbd>Enter</kbd> {savedTask ? "Retry" : "Add"}</span>
              <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>Enter</kbd> {savedTask ? "Retry and open" : "Add and open"}</span>
              {!savedTask && <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>{ALT_KEY}</kbd><kbd>X</kbd> As note</span>}
            </>
          ) : (
            <>
              <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>Enter</kbd> {savedTask ? "Retry" : "Add"}</span>
              <span className="capture-key-help"><kbd>{MOD_KEY}</kbd><kbd>Shift</kbd><kbd>Enter</kbd> {savedTask ? "Retry and open" : "Add and open"}</span>
              <span className="capture-key-help"><kbd>Esc</kbd> Close</span>
            </>
          )}
        </footer>
        </>
        )}
      </section>
    </main>
  );
}
