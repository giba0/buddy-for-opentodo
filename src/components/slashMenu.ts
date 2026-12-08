import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { tooltips, type EditorView } from "@codemirror/view";
import { COMMANDS, formatting, today } from "./markdownCommands";

/** Something only the page around the editor can do, such as a drawing. */
export type SlashAction = { name: string; run: () => void };

function source(actions: () => SlashAction[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const typed = context.matchBefore(/\/[\p{L}\p{N}]*/u);
    if (!typed || context.state.readOnly) return null;
    const line = context.state.doc.lineAt(typed.from);
    // Only at the start of a line or after a space, so addresses and fractions stay text.
    if (typed.from > line.from && !/\s/.test(context.state.sliceDoc(typed.from - 1, typed.from))) return null;
    for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(context.state).resolveInner(typed.from, 1); node; node = node.parent) {
      if (/^(InlineCode|FencedCode|CodeBlock)$/.test(node.name)) return null;
    }
    const item = (name: string, index: number, section: string, run: (view: EditorView, from: number, to: number) => void): Completion => ({
      label: name,
      sortText: String(index).padStart(2, "0"),
      section: { name: section, rank: ["Text", "Lists", "Blocks", "Math and diagrams", "Insert"].indexOf(section) },
      // The slash goes with what was typed after it.
      apply: (view, _completion, from, to) => run(view, from - 1, to),
    });
    const options = COMMANDS.map((command, index) => item(command.name, index, command.group, (view, from, to) => {
      view.dispatch({ changes: { from, to } });
      view.dispatch(formatting(view.state, command.id, today(), from, from));
    }));
    options.push(...actions().map((action, index) => item(action.name, COMMANDS.length + index, "Insert", (view, from, to) => {
      view.dispatch({ changes: { from, to } });
      action.run();
    })));
    return { from: typed.from + 1, options, validFor: /^[\p{L}\p{N}]*$/u };
  };
}

export function slashMenu(actions: () => SlashAction[]): Extension {
  return [
    autocompletion({ override: [source(actions)], icons: false, maxRenderedOptions: 40 }),
    // Outside the editor's box, which would cut the menu off.
    tooltips({ position: "fixed", parent: document.body }),
  ];
}
