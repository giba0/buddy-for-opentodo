import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  captureTokenAtCaret,
  suggestionsForToken,
  type CaptureSuggestion,
  type CaptureSuggestions,
} from "./captureSuggestions";

type QuickAddChip = {
  kind: string;
  text: string;
  start?: number;
  end?: number;
};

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

function rebaseQuickAddChips(
  sourceLine: string,
  nextLine: string,
  chips: readonly QuickAddChip[],
): QuickAddChip[] {
  if (sourceLine === nextLine) return [...chips];

  let prefix = 0;
  while (prefix < sourceLine.length && prefix < nextLine.length && sourceLine[prefix] === nextLine[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < sourceLine.length - prefix
    && suffix < nextLine.length - prefix
    && sourceLine[sourceLine.length - suffix - 1] === nextLine[nextLine.length - suffix - 1]
  ) {
    suffix += 1;
  }

  const sourceChangeEnd = sourceLine.length - suffix;
  const offsetDelta = nextLine.length - sourceLine.length;
  return chips.flatMap((chip) => {
    if (!Number.isInteger(chip.start) || !Number.isInteger(chip.end)) return [];
    const start = chip.start!;
    const end = chip.end!;
    if (start < 0 || end <= start || end > sourceLine.length) return [];
    if (end <= prefix) return [chip];
    if (start >= sourceChangeEnd) return [{ ...chip, start: start + offsetDelta, end: end + offsetDelta }];
    return [];
  });
}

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

declare global {
  interface Window {
    __OPEN_TODO_DESKTOP_CAPTURE__?: boolean;
  }
}

export function QuickAddPalette() {
  const inputRef = useRef<HTMLInputElement>(null);
  const tintTextRef = useRef<HTMLSpanElement>(null);
  const refocusAfterSubmit = useRef(false);
  const latestPreviewRequest = useRef(0);
  const pendingRequest = useRef<{ line: string; key: string } | null>(null);
  const lastPreviewStartedAt = useRef(0);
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
  const [suggestions, setSuggestions] = useState<CaptureSuggestions | null>(null);
  const [suggestionsClosedAt, setSuggestionsClosedAt] = useState<number | null>(null);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [selectedLabels, setSelectedLabels] = useState<SelectedCaptureLabel[]>([]);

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

    const minimumInterval = 1_050;
    const delay = Math.max(160, minimumInterval - (Date.now() - lastPreviewStartedAt.current));

    const timer = window.setTimeout(() => {
      lastPreviewStartedAt.current = Date.now();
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
          if (requestId === latestPreviewRequest.current) {
            setPreviewError(typeof error === "string" ? error : "Could not preview this task.");
          }
        });
    }, delay);

    return () => window.clearTimeout(timer);
  }, [accountConnected, line]);

  const createTask = useCallback(async (openAfterCreate: boolean) => {
    const taskLine = line.trim();
    if (!taskLine || submitting) return;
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
      const task = await invoke<CreatedTask>("create_quick_add", {
        line: taskLine,
        idempotencyKey,
        selectedLabels,
      });
      pendingRequest.current = null;
      setLine("");
      setCaret(0);
      setSuggestionsClosedAt(null);
      setSelectedLabels([]);
      setPreview(null);
      setPreviewLine("");
      setPreviewError("");
      setStatus(`Added “${task.title}”.${task.warnings.length > 0 ? ` ${task.warnings.join(" ")}` : ""}`);

      if (openAfterCreate) {
        try {
          await invoke("open_task_in_pwa", { taskId: task.id });
          refocusAfterSubmit.current = !(await dismiss());
        } catch (error) {
          setStatus(typeof error === "string" ? error : "The task was added, but its OpenTodo page could not be opened.");
        }
      }
    } catch (error) {
      setStatus(typeof error === "string" ? error : "Could not add this task. Check the connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }, [accountConnected, dismiss, line, selectedLabels, submitting]);

  const tokenAtCaret = caret === null ? null : captureTokenAtCaret(line, caret);
  const suggestionsOpen = Boolean(
    tokenAtCaret && tokenAtCaret.start !== suggestionsClosedAt,
  );
  const visibleSuggestions = useMemo(
    () => tokenAtCaret && suggestions ? suggestionsForToken(tokenAtCaret, suggestions) : [],
    [suggestions, tokenAtCaret],
  );
  const suggestionListId = "capture-token-suggestions";

  useEffect(() => {
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (suggestionsOpen && visibleSuggestions.length > 0 && tokenAtCaret) {
        setSuggestionsClosedAt(tokenAtCaret.start);
        return;
      }
      void dismiss();
    };

    window.addEventListener("keydown", handleWindowKeyDown, true);
    return () => window.removeEventListener("keydown", handleWindowKeyDown, true);
  }, [dismiss, suggestionsOpen, tokenAtCaret, visibleSuggestions.length]);

  useEffect(() => {
    if (!suggestionsOpen || visibleSuggestions.length === 0) return;
    const activeOption = document.getElementById(
      `${suggestionListId}-${Math.min(activeSuggestion, visibleSuggestions.length - 1)}`,
    );
    activeOption?.scrollIntoView({ block: "nearest" });
  }, [activeSuggestion, suggestionListId, suggestionsOpen, visibleSuggestions.length]);

  useEffect(() => {
    if (suggestionsClosedAt !== null && tokenAtCaret?.start !== suggestionsClosedAt) {
      setSuggestionsClosedAt(null);
    }
  }, [suggestionsClosedAt, tokenAtCaret?.start]);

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

  const previewIsStale = Boolean(preview && previewLine !== line.trim());
  const visibleChips = previewIsStale ? [] : preview?.chips ?? [];
  const tintSegments = useMemo(
    () => previewIsStale ? [{ text: line }] : getQuickAddTintSegments(line, previewLine, preview),
    [line, preview, previewIsStale, previewLine],
  );

  useEffect(() => {
    const input = inputRef.current;
    const tintText = tintTextRef.current;
    if (input && tintText) tintText.style.transform = `translateX(-${input.scrollLeft}px)`;
  }, [line, preview, previewLine]);

  return (
    <main className="capture-root">
      <section className="capture-card" aria-label="Quick Add task">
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
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void createTask(false);
          }}
        >
          <div className="capture-input-row">
            <span className="capture-plus" aria-hidden="true">+</span>
            <div className="capture-input-wrap">
              <div className="capture-tint" aria-hidden="true">
                <span ref={tintTextRef} className="capture-tint-text">
                  {tintSegments.map((segment, index) => segment.kind
                    ? <mark key={`${segment.kind}-${index}`} data-kind={segment.kind}>{segment.text}</mark>
                    : <span key={index}>{segment.text}</span>)}
                </span>
              </div>
              <input
                ref={inputRef}
                value={line}
                readOnly={submitting}
                aria-busy={submitting}
                onChange={(event) => {
                  const nextLine = event.currentTarget.value;
                  const trimmed = nextLine.trim();
                  pendingRequest.current = trimmed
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
                aria-expanded={suggestionsOpen && visibleSuggestions.length > 0}
                aria-controls={suggestionsOpen && visibleSuggestions.length > 0 ? suggestionListId : undefined}
                aria-activedescendant={suggestionsOpen && visibleSuggestions.length > 0
                  ? `${suggestionListId}-${Math.min(activeSuggestion, visibleSuggestions.length - 1)}`
                  : undefined}
                autoComplete="off"
                spellCheck
                maxLength={2000}
              />
              {suggestionsOpen && tokenAtCaret && visibleSuggestions.length > 0 && (
                <div className="capture-suggestions-popover" data-kind={tokenAtCaret.kind}>
                  <ul
                    className="capture-suggestions-list"
                    id={suggestionListId}
                    role="listbox"
                    aria-label={tokenAtCaret.kind === "project" ? "Projects" : "Labels"}
                  >
                    {visibleSuggestions.map((suggestion, index) => (
                      <li key={`${tokenAtCaret.kind}-${suggestion.id}`} role="presentation">
                        <button
                          id={`${suggestionListId}-${index}`}
                          className="capture-suggestion-option"
                          type="button"
                          role="option"
                          aria-selected={index === Math.min(activeSuggestion, visibleSuggestions.length - 1)}
                          onMouseDown={(event) => {
                            event.preventDefault();
                            chooseSuggestion(suggestion);
                          }}
                          onMouseEnter={() => setActiveSuggestion(index)}
                        >
                          <span
                            className={`capture-suggestion-mark ${tokenAtCaret.kind}`}
                            aria-hidden="true"
                            style={suggestion.color ? { backgroundColor: suggestion.color } : undefined}
                          >
                            {tokenAtCaret.kind === "project" ? "▰" : ""}
                          </span>
                          <span className="capture-suggestion-name">{suggestion.label}</span>
                          {suggestion.secondary && (
                            <span className="capture-suggestion-path">{suggestion.secondary}</span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <button
              className="capture-icon-button"
              type="button"
              onClick={() => void dismiss()}
              aria-label="Close Quick Add"
              title="Close (Escape)"
            >
              <span aria-hidden="true">×</span>
            </button>
            <button
              className="capture-submit"
              type="submit"
              disabled={!line.trim() || submitting || accountConnected !== true}
              title="Add task (Enter)"
            >
              <span aria-hidden="true">↵</span>
              <span className="visually-hidden">Add task</span>
            </button>
          </div>
        </form>

        <div className="capture-preview" aria-live="polite" aria-atomic="true">
          {previewError ? <p className="capture-inline-error">{previewError}</p>
            : status ? <p className="capture-status" role="status">{status}</p>
            : visibleChips.length > 0 && (
            <div className="capture-chips" aria-label="OpenTodo recognized details">
              {visibleChips.slice(0, 8).map((chip, index) => (
                <span className={`capture-chip chip-${chip.kind.replace(/[^a-z0-9-]/gi, "")}`} key={`${chip.kind}-${index}`}>
                  {chip.text}
                </span>
              ))}
            </div>
          )}
        </div>

        <footer className="capture-footer">
          <span className="capture-parser-note"><span aria-hidden="true">✦</span> OpenTodo understands task details as you type</span>
          <span className="capture-key-help"><kbd>Enter</kbd> Add</span>
          <span className="capture-key-help"><kbd>⌘/Ctrl/Shift + Enter</kbd> Add and open</span>
          <span className="capture-key-help"><kbd>Esc</kbd> Close</span>
        </footer>
      </section>
    </main>
  );
}
