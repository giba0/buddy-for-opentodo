import { COMMANDS, type CommandId } from "./markdownCommands";

/** Every formatting choice of the `/` menu, in reach of the mouse. */
export function FormattingBar({ onChoose }: { onChoose: (id: CommandId) => void }) {
  return (
    <div className="notes-formatting" role="toolbar" aria-label="Formatting">
      {COMMANDS.map((command, index) => (
        <button
          type="button"
          key={command.id}
          data-command={command.id}
          data-start={index > 0 && COMMANDS[index - 1]!.group !== command.group ? true : undefined}
          title={command.name}
          aria-label={command.name}
          // The editor keeps its focus and selection.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChoose(command.id)}
        >
          {command.short}
        </button>
      ))}
    </div>
  );
}
