import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { tooltips, type EditorView } from "@codemirror/view";
import { ICONS } from "./commandIcons";
import { linkMarkdown, linkTrigger, type LinkTarget } from "./linkModel";
import { COMMANDS, formatting, today } from "./markdownCommands";

/** Something only the page around the editor can do, such as a drawing. */
export type SlashAction = { name: string; icon: "drawing"; run: () => void };

/** What `[[` can link to. */
export type LinkFinder = (query: string) => Promise<LinkTarget[]>;

// The groups, in the order of the general search.
const SECTIONS = { task: { name: "Tasks", rank: 0 }, note: { name: "Notes", rank: 1 }, project: { name: "Projects", rank: 2 } } as const;
type LinkOption = Completion & { target?: LinkTarget };

function links(finder: () => LinkFinder | undefined) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const find = finder();
    const line = context.state.doc.lineAt(context.pos);
    const trigger = linkTrigger(context.state.sliceDoc(line.from, context.pos));
    if (!find || !trigger || context.state.readOnly || inCode(context, line.from + trigger.from)) return null;
    const targets = await find(trigger.query).catch(() => []);
    if (context.aborted) return null;
    return {
      from: line.from + trigger.from + 2,
      filter: false,
      options: targets.map((target): LinkOption => ({
        label: target.title || "Untitled",
        detail: target.detail,
        type: target.kind,
        section: SECTIONS[target.kind],
        target,
        apply: (view: EditorView, _completion: Completion, from: number, to: number) => {
          const insert = linkMarkdown(target);
          // The trigger goes too, and a `]]` typed ahead of time.
          const end = view.state.sliceDoc(to, to + 2) === "]]" ? to + 2 : to;
          view.dispatch({ changes: { from: from - 2, to: end, insert }, selection: { anchor: from - 2 + insert.length }, userEvent: "input.complete" });
        },
      })),
    };
  };
}

function inCode(context: CompletionContext, at: number): boolean {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(context.state).resolveInner(at, 1); node; node = node.parent) {
    if (/^(InlineCode|FencedCode|CodeBlock)$/.test(node.name)) return true;
  }
  return false;
}

function source(actions: () => SlashAction[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const typed = context.matchBefore(/\/[\p{L}\p{N}]*/u);
    if (!typed || context.state.readOnly) return null;
    const line = context.state.doc.lineAt(typed.from);
    // Only at the start of a line or after a space, so addresses and fractions stay text.
    if (typed.from > line.from && !/\s/.test(context.state.sliceDoc(typed.from - 1, typed.from))) return null;
    if (inCode(context, typed.from)) return null;
    // Inside `[[` or `&&` a slash is part of the name.
    if (linkTrigger(context.state.sliceDoc(line.from, context.pos))) return null;
    const item = (id: keyof typeof ICONS, name: string, hint: string, index: number, run: (view: EditorView, from: number, to: number) => void): Completion => ({
      label: name,
      detail: hint,
      type: id,
      sortText: String(index).padStart(2, "0"),
      // The slash goes with what was typed after it.
      apply: (view, _completion, from, to) => run(view, from - 1, to),
    });
    const options = COMMANDS.map((command, index) => item(command.id, command.name, command.hint, index, (view, from, to) => {
      view.dispatch({ changes: { from, to } });
      view.dispatch(formatting(view.state, command.id, today(), from, from));
    }));
    options.push(...actions().map((action, index) => item(action.icon, action.name, "", COMMANDS.length + index, (view, from, to) => {
      view.dispatch({ changes: { from, to } });
      action.run();
    })));
    return { from: typed.from + 1, options, validFor: /^[\p{L}\p{N}]*$/u };
  };
}

/** A dot for a task or a project, as the search draws them. */
function dot(target: LinkTarget): HTMLElement {
  const mark = document.createElement("i");
  mark.className = "link-dot";
  mark.setAttribute("aria-hidden", "true");
  if (target.hue) mark.dataset.hue = target.hue;
  if (target.color?.startsWith("#")) mark.style.background = target.color;
  return mark;
}

function tile(id: keyof typeof ICONS): HTMLElement {
  const box = document.createElement("span");
  box.className = "command-tile";
  box.setAttribute("aria-hidden", "true");
  const icon = ICONS[id];
  if ("text" in icon) box.appendChild(document.createElement("b")).textContent = icon.text;
  else {
    const svg = box.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "path")).setAttribute("d", icon.path);
  }
  return box;
}

export function slashMenu(actions: () => SlashAction[], finder: () => LinkFinder | undefined): Extension {
  return [
    autocompletion({
      override: [source(actions), links(finder)],
      icons: false,
      maxRenderedOptions: 40,
      tooltipClass: () => "slash-menu",
      optionClass: (completion) => ((completion as LinkOption).target ? "link-option" : ""),
      // The icon, before the name.
      addToOptions: [{
        position: 20,
        render: (completion) => {
          const { target } = completion as LinkOption;
          return target && target.kind !== "note" ? dot(target) : tile(completion.type as keyof typeof ICONS);
        },
      }],
    }),
    // Outside the editor's box, which would cut the menu off.
    tooltips({ position: "fixed", parent: document.body }),
  ];
}
