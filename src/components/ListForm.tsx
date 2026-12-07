import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formProblem, LIST_COLORS, type ListForm as Form } from "./manageModel";

/** Names and colours a project, label, or section, and archives a project. */
export function ListForm({ form, onSaved, onClose }: {
  form: Form;
  onSaved: (id: string, archived: boolean) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(form.name);
  const [color, setColor] = useState(form.color);
  const [archiving, setArchiving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // The same request may be sent again after a failure without creating twice.
  const request = useRef({ text: "", key: "" });
  useEffect(() => input.current?.select(), []);

  const send = async (change: Record<string, unknown>, archived = false) => {
    const text = JSON.stringify(change);
    if (request.current.text !== text) request.current = { text, key: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      onSaved(await invoke<string>("manage_list", { change, requestKey: request.current.key }), archived);
    } catch (reason) {
      setError(String(reason));
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    const problem = formProblem(form, name);
    if (problem) setError(problem);
    else void send(form.change(name.trim(), color === form.color && form.id ? undefined : color ?? undefined));
  };

  return (
    <div className="planner-modal" role="dialog" aria-modal="true" aria-label={form.title} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <form className="capture-card list-form" onSubmit={save}>
        <h2>{form.title}</h2>
        <input ref={input} type="text" value={name} aria-label="Name" placeholder="Name" maxLength={100} spellCheck={false} onChange={(event) => setName(event.target.value)} />
        {form.color !== null && (
          <div className="list-colors" role="radiogroup" aria-label="Colour">
            {LIST_COLORS.map((choice) => (
              <button
                type="button"
                key={choice.hex}
                role="radio"
                aria-checked={choice.hex === color?.toLowerCase()}
                aria-label={choice.name}
                title={choice.name}
                style={{ "--hue": choice.hex } as CSSProperties}
                onClick={() => setColor(choice.hex)}
              />
            ))}
          </div>
        )}
        {form.note && <p>{form.note}</p>}
        {error && <p className="list-error" role="alert">{error}</p>}
        {archiving ? (
          <div className="list-actions">
            <span>Archive it and its sub-projects? Bring it back in OpenTodo.</span>
            <button type="button" className="list-danger" disabled={busy} onClick={() => void send({ action: "archiveProject", id: form.id }, true)}>Archive</button>
            <button type="button" disabled={busy} onClick={() => setArchiving(false)}>Keep</button>
          </div>
        ) : (
          <div className="list-actions">
            {form.archivable && <button type="button" className="list-archive" disabled={busy} onClick={() => setArchiving(true)}>Archive…</button>}
            <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
            <button type="submit" className="list-save" disabled={busy}>{form.id ? "Save" : "Create"}</button>
          </div>
        )}
      </form>
    </div>
  );
}
