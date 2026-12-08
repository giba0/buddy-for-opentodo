import "./excalidrawAssets";
import { Excalidraw, exportToBlob, loadFromBlob } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";

type Props = {
  name: string;
  /** The picture being edited, with its scene inside; none for a new drawing. */
  picture: Blob | null;
  /** Resolves once the drawing is stored. */
  onSave: (png: Blob) => Promise<void>;
  onClose: () => void;
};

type Api = Parameters<NonNullable<ComponentProps<typeof Excalidraw>["excalidrawAPI"]>>[0];
type Initial = ComponentProps<typeof Excalidraw>["initialData"];

/** What counts as a change: the shapes, not the scrolling and selecting. */
const stamp = (elements: readonly { version: number; isDeleted: boolean }[]) =>
  elements.reduce((total, element) => total + (element.isDeleted ? 0 : element.version + 1), 0);

export default function Drawing({ name, picture, onSave, onClose }: Props) {
  const api = useRef<Api | null>(null);
  const saved = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

  const initial = useMemo<Initial>(
    () => (picture ? loadFromBlob(picture, null, null).then((scene) => ({ ...scene, scrollToContent: true })) : null),
    [picture],
  );
  useEffect(() => {
    void Promise.resolve(initial).catch(() => setUnreadable(true));
  }, [initial]);

  const changed = () => api.current !== null && saved.current !== null && stamp(api.current.getSceneElementsIncludingDeleted()) !== saved.current;

  const save = async () => {
    if (!api.current || busy) return;
    const elements = api.current.getSceneElements();
    if (elements.length === 0) return setError("There is nothing drawn yet.");
    setBusy(true);
    setError("");
    try {
      const png = await exportToBlob({
        elements,
        files: api.current.getFiles(),
        appState: { ...api.current.getAppState(), exportEmbedScene: true, exportBackground: true, exportWithDarkMode: false },
        mimeType: "image/png",
      });
      await onSave(png);
      onClose();
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  };

  // In the window's card, away from the Planner's rules for its own icons.
  return createPortal(
    <div className="drawing" role="dialog" aria-modal="true" aria-label={name}>
      <header data-tauri-drag-region>
        <strong data-tauri-drag-region>{name}</strong>
        <span role="alert">{error}</span>
        {leaving ? (
          <>
            <span>Discard the changes?</span>
            <button type="button" onClick={onClose}>Discard</button>
            <button type="button" onClick={() => setLeaving(false)}>Keep drawing</button>
          </>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={() => (changed() ? setLeaving(true) : onClose())}>Close</button>
            <button type="button" className="drawing-save" disabled={busy || unreadable} onClick={() => void save()}>{busy ? "Saving…" : "Save to note"}</button>
          </>
        )}
      </header>
      <div className="drawing-canvas">
        {unreadable ? <p>This picture holds no Excalidraw drawing that can be read.</p> : (
          <Excalidraw
            initialData={initial}
            theme={theme}
            handleKeyboardGlobally
            aiEnabled={false}
            validateEmbeddable={false}
            excalidrawAPI={(next) => { api.current = next; }}
            // The first report is the drawing as loaded.
            onChange={(elements) => { saved.current ??= stamp(elements); }}
            UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false } }}
          />
        )}
      </div>
    </div>,
    document.querySelector(".floating-page") ?? document.body,
  );
}
