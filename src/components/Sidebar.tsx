import { slotForStep, slotNear, type Slot } from "./reorderModel";
import { useSectionDrag } from "./useSectionDrag";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { CaptureSuggestions } from "./captureSuggestions";
import { favouriteLists, findLists, projectTree, type Finding, type ListCounts, type ListRef, type SidebarChoices } from "./sidebarModel";

const hue = (color: string | null) => (color?.startsWith("#") ? { "--hue": color } as CSSProperties : undefined);

function Mark({ kind, color }: { kind: ListRef["kind"]; color: string | null }) {
  return <i className={kind === "project" ? "side-dot" : "side-at"} style={hue(color)} aria-hidden="true">{kind === "label" && "@"}</i>;
}

function Head({ name, open, keys, onToggle, onKeys, onNew }: { name: string; open: boolean; keys?: string; onToggle: () => void; onKeys?: () => void; onNew?: () => void }) {
  return (
    <div className="side-head">
      <button type="button" className="side-fold" aria-expanded={open} onClick={onToggle}>{name}</button>
      {onNew && <button type="button" className="side-new" aria-label={`New ${name.toLowerCase().slice(0, -1)}`} title={`New ${name.toLowerCase().slice(0, -1)}`} onClick={onNew}>+</button>}
      {keys && <button type="button" className="side-keys" aria-label={`Find among ${name.toLowerCase()}`} title={`Find (${keys})`} onClick={onKeys}>{keys}</button>}
    </div>
  );
}

function Finder({ suggestions, finding, onOpen, onClose }: {
  suggestions: CaptureSuggestions;
  finding: Finding;
  onOpen: (list: ListRef) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const found = findLists(suggestions, finding, text);
  const current = Math.min(index, found.length - 1);
  useEffect(() => input.current?.focus(), [finding]);
  useEffect(() => {
    document.getElementById(`found-${current}`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      setIndex(Math.max(0, Math.min(current + (event.key === "ArrowDown" ? 1 : -1), found.length - 1)));
    } else if (event.key === "Enter") {
      const chosen = found[current];
      if (chosen) onOpen({ kind: chosen.kind, id: chosen.id });
    } else if (event.key === "Escape") onClose();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const what = finding === "projects" ? "a project" : finding === "labels" ? "a label" : "a project or label";
  return (
    <div className="side-finder">
      <input
        ref={input}
        type="text"
        value={text}
        placeholder={`Find ${what}`}
        aria-label={`Find ${what}`}
        aria-controls="side-found"
        aria-activedescendant={current >= 0 ? `found-${current}` : undefined}
        spellCheck={false}
        onChange={(event) => { setText(event.target.value); setIndex(0); }}
        onKeyDown={onKeyDown}
        onBlur={onClose}
      />
      <ul id="side-found" role="listbox">
        {found.map((item, position) => (
          <li
            key={`${item.kind}-${item.id}`}
            id={`found-${position}`}
            role="option"
            aria-selected={position === current}
            className="side-row"
            onMouseMove={() => setIndex(position)}
            onMouseDown={(event) => { event.preventDefault(); onOpen({ kind: item.kind, id: item.id }); }}
          >
            <Mark kind={item.kind} color={item.color} />
            <span>{item.name}</span>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p>Nothing by that name.</p>}
    </div>
  );
}

export function Sidebar({ suggestions, counts, current, choices, finding, onChoose, onOpen, onFinding, onNew, onPlaceLabel, children }: {
  suggestions: CaptureSuggestions | null;
  counts: ListCounts | null;
  current: ListRef | null;
  choices: SidebarChoices;
  finding: Finding | null;
  onChoose: (choices: SidebarChoices) => void;
  onOpen: (list: ListRef) => void;
  onFinding: (finding: Finding | null) => void;
  onNew: (kind: ListRef["kind"]) => void;
  /** A label put between two others, or at an end. */
  onPlaceLabel: (id: string, slot: Slot) => void;
  /** The destinations above the lists. */
  children: ReactNode;
}) {
  const folded = new Set(choices.folded);
  const labelIds = (suggestions?.labels ?? []).map((label) => ({ id: label.id }));
  const labelDrag = useSectionDrag((id, _section, near) => {
    const slot = near && slotNear(labelIds, id, near.id, near.after);
    if (slot) onPlaceLabel(id, slot);
  }, "label");
  const fold = (id: string, closed: boolean) => {
    if (closed === folded.has(id)) return;
    onChoose({ ...choices, folded: closed ? [...choices.folded, id] : choices.folded.filter((other) => other !== id) });
  };
  const isCurrent = (kind: ListRef["kind"], id: string) => (current?.kind === kind && current.id === id ? "page" as const : undefined);

  const favourites = suggestions ? favouriteLists(suggestions, choices) : [];

  return (
    <>
      {children}
      <div className="side-lists">
        {suggestions && finding && (
          <Finder suggestions={suggestions} finding={finding} onOpen={onOpen} onClose={() => onFinding(null)} />
        )}
        {suggestions && !finding && (
          <>
            {favourites.length > 0 && (
              <>
                <Head name="Favourites" open={choices.favouritesOpen} onToggle={() => onChoose({ ...choices, favouritesOpen: !choices.favouritesOpen })} />
                {choices.favouritesOpen && (
                  <ul>
                    {favourites.map((item) => {
                      const count = (item.kind === "project" ? counts?.projects[item.id] : isCurrent("label", item.id) && counts?.labels[item.id]) || 0;
                      return (
                        <li key={`${item.kind}-${item.id}`}>
                          <button type="button" className="side-row" aria-current={isCurrent(item.kind, item.id)} onClick={() => onOpen({ kind: item.kind, id: item.id })}>
                            <Mark kind={item.kind} color={item.color} />
                            <span>{item.name}</span>
                            {count > 0 && <b>{count}</b>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
            <Head name="Projects" open={choices.projectsOpen} keys="g ⇧P" onToggle={() => onChoose({ ...choices, projectsOpen: !choices.projectsOpen })} onKeys={() => onFinding("projects")} onNew={() => onNew("project")} />
            {choices.projectsOpen && (
              <ul>
                {projectTree(suggestions.projects, counts?.projects ?? {}, folded).map((row) => (
                  <li key={row.project.id} style={{ "--depth": row.depth } as CSSProperties}>
                    {row.parent && (
                      <button type="button" className="side-twist" tabIndex={-1} aria-label={`${row.folded ? "Show" : "Hide"} the sub-projects of ${row.project.name}`} aria-expanded={!row.folded} onClick={() => fold(row.project.id, !row.folded)} />
                    )}
                    <button
                      type="button"
                      className="side-row"
                      aria-current={isCurrent("project", row.project.id)}
                      data-folded={row.folded || undefined}
                      onClick={() => onOpen({ kind: "project", id: row.project.id })}
                      onKeyDown={(event) => {
                        if (!row.parent || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
                        event.preventDefault();
                        fold(row.project.id, event.key === "ArrowLeft");
                      }}
                    >
                      <Mark kind="project" color={row.project.color} />
                      <span>{row.project.name}</span>
                      {row.count > 0 && <b>{row.count}</b>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <Head name="Labels" open={choices.labelsOpen} keys="g l" onToggle={() => onChoose({ ...choices, labelsOpen: !choices.labelsOpen })} onKeys={() => onFinding("labels")} onNew={() => onNew("label")} />
            {choices.labelsOpen && (
              <ul>
                {suggestions.labels.map((label) => (
                  <li
                    key={label.id}
                    data-label={label.id}
                    data-dragged={labelDrag.drag?.id === label.id || undefined}
                    data-drop-before={(labelDrag.drag?.near?.id === label.id && labelDrag.drag.id !== label.id && !labelDrag.drag.near.after) || undefined}
                    data-drop-after={(labelDrag.drag?.near?.id === label.id && labelDrag.drag.id !== label.id && labelDrag.drag.near.after) || undefined}
                  >
                    <button
                      type="button"
                      className="side-row"
                      aria-current={isCurrent("label", label.id)}
                      title="Drag to reorder, or Alt ↑ ↓"
                      {...(labelIds.length > 1 ? labelDrag.handlers(label.id) : {})}
                      onKeyDown={(event) => {
                        if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const step = event.shiftKey ? (event.key === "ArrowUp" ? "top" : "bottom") : event.key === "ArrowUp" ? "up" : "down";
                        const slot = slotForStep(labelIds, label.id, step);
                        if (slot) onPlaceLabel(label.id, slot);
                      }}
                      onClick={() => onOpen({ kind: "label", id: label.id })}
                    >
                      <Mark kind="label" color={label.color} />
                      <span>{label.name}</span>
                      {isCurrent("label", label.id) && (counts?.labels[label.id] ?? 0) > 0 && <b>{counts!.labels[label.id]}</b>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </>
  );
}
