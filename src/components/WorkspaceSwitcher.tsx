import { useEffect, useRef, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ALL_WORKSPACES, faceLetter, type WorkspaceInfo } from "./workspaceModel";

export function Face({ workspace, size = 24 }: { workspace: Pick<WorkspaceInfo, "name" | "color"> | null; size?: number }) {
  const style = { "--size": `${size}px`, ...(workspace?.color?.startsWith("#") ? { "--hue": workspace.color } : {}) } as CSSProperties;
  return <i className="ws-face" style={style} data-all={workspace ? undefined : true} aria-hidden="true">{workspace ? faceLetter(workspace.name) : "∗"}</i>;
}

type Props = {
  workspaces: readonly WorkspaceInfo[];
  current: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  onChoose: (id: string) => void;
};

/** The workspace in view at the top of the sidebar, and the menu that changes it. */
export function WorkspaceSwitcher({ workspaces, current, open, onOpen, onChoose }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shown = workspaces.find((workspace) => workspace.id === current) ?? null;
  const choices = [ALL_WORKSPACES, ...workspaces.map((workspace) => workspace.id)];

  useEffect(() => {
    if (!open) return;
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
    (items[Math.max(0, choices.indexOf(current))] ?? items[0])?.focus();
    const away = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) onOpen(false);
    };
    window.addEventListener("mousedown", away);
    return () => window.removeEventListener("mousedown", away);
    // Focus moves once, when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const key = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const move = event.key === "ArrowDown" || event.key === "j" ? 1 : event.key === "ArrowUp" || event.key === "k" ? -1 : 0;
    if (move) items[(at + move + items.length) % items.length]?.focus();
    else if (event.key === "Escape") {
      onOpen(false);
      button.current?.focus();
    } else if (event.key !== "Enter" && event.key !== " " && event.key !== "Tab") return;
    // The Planner's own keys wait while the menu is open.
    if (event.key !== "Tab") event.preventDefault();
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
  };

  return (
    <div className="ws-switcher">
      <button ref={button} type="button" className="ws-switch" aria-haspopup="menu" aria-expanded={open} title="Switch workspace (g ⇧W)" onClick={() => onOpen(!open)}>
        <Face workspace={shown} size={26} />
        <span>{shown ? shown.name : "All workspaces"}</span>
      </button>
      {open && (
        <div ref={menu} className="ws-menu" role="menu" aria-label="Workspaces" onKeyDown={key}>
          <div className="ws-menu-head"><span>Switch workspace</span><span>Inbox · Today</span></div>
          {[null, ...workspaces].map((workspace) => {
            const id = workspace ? workspace.id : ALL_WORKSPACES;
            return (
              <button type="button" key={id} role="menuitemradio" aria-checked={id === current} onClick={() => onChoose(id)}>
                <Face workspace={workspace} />
                <span>{workspace ? workspace.name : "All workspaces"}</span>
                {workspace && <small>{workspace.inbox} · {workspace.today}</small>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
