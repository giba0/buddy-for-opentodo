import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { instantText } from "./timeFormat";

type Comment = { id: string; parentId: string | null; body: string; mine: boolean; createdAt: number | null; edited: boolean };

/** "Dec 9, 16:36", for display. */
function when(ms: number | null): string {
  if (ms === null) return "";
  const day = new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${day}, ${instantText(ms)}`;
}

type Props = {
  taskId: string;
  onProblem: (message: string) => void;
};

/** The comments of a task: read as a thread, add one, reply, edit or delete your own. */
export function CommentList({ taskId, onProblem }: Props) {
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [text, setText] = useState("");
  /** The comment being replied to or edited, and what is written for it. */
  const [reply, setReply] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setComments(await invoke<Comment[]>("task_comments", { taskId }));
    } catch {
      setComments((current) => current ?? []);
    }
  }, [taskId]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (work: () => Promise<void>, fallback: string): Promise<boolean> => {
    setBusy(true);
    try {
      await work();
      await load();
      return true;
    } catch (reason) {
      onProblem(typeof reason === "string" ? reason : fallback);
      await load();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const send = async (body: string, parentId: string | null) => {
    if (!body.trim()) return;
    const sent = await run(async () => {
      await invoke("add_comment", { taskId, body, parentId, idempotencyKey: crypto.randomUUID() });
    }, "Could not add the comment.");
    if (!sent) return;
    if (parentId) { setReply(null); setDraft(""); } else setText("");
  };

  const save = async (comment: Comment) => {
    if (!draft.trim()) return;
    const saved = await run(async () => {
      await invoke("edit_comment", { taskId, commentId: comment.id, body: draft });
    }, "Could not change the comment.");
    if (saved) { setEditing(null); setDraft(""); }
  };

  const remove = (comment: Comment) => void run(async () => {
    await invoke("delete_comment", { taskId, commentId: comment.id });
  }, "Could not delete the comment.");

  const box = (value: string, change: (value: string) => void, submit: () => void, cancel: () => void, placeholder: string, label: string) => (
    <textarea
      className="comment-input"
      value={value}
      rows={2}
      maxLength={10000}
      placeholder={placeholder}
      aria-label={label}
      disabled={busy}
      onChange={(event) => change(event.currentTarget.value)}
      onKeyDown={(event) => {
        // The task screen's own keys must not fire while writing.
        event.stopPropagation();
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(); }
        else if (event.key === "Escape") { event.preventDefault(); cancel(); }
      }}
    />
  );

  if (!comments) return null;
  return (
    <section className="task-comments" aria-label="Comments">
      <h3>
        Comments
        {comments.length > 0 && <span>{comments.length}</span>}
      </h3>
      {comments.map((comment) => (
        <div className="comment" key={comment.id} data-reply={comment.parentId ? true : undefined}>
          <div className="comment-head">
            <strong>{comment.mine ? "You" : "A teammate"}</strong>
            <small>{when(comment.createdAt)}{comment.edited ? " · edited" : ""}</small>
          </div>
          {editing === comment.id ? (
            <>
              {box(draft, setDraft, () => void save(comment), () => { setEditing(null); setDraft(""); }, "", "Edit your comment")}
              <div className="comment-actions">
                <button type="button" disabled={busy || !draft.trim()} onClick={() => void save(comment)}>Save</button>
                <button type="button" onClick={() => { setEditing(null); setDraft(""); }}>Cancel</button>
              </div>
            </>
          ) : (
            <p className="comment-body">{comment.body}</p>
          )}
          {editing !== comment.id && (
            <div className="comment-actions">
              {!comment.parentId && <button type="button" disabled={busy} onClick={() => { setEditing(null); setReply(reply === comment.id ? null : comment.id); setDraft(""); }}>Reply</button>}
              {comment.mine && <button type="button" disabled={busy} onClick={() => { setReply(null); setEditing(comment.id); setDraft(comment.body); }}>Edit</button>}
              {comment.mine && <button type="button" disabled={busy} onClick={() => remove(comment)}>Delete</button>}
            </div>
          )}
          {reply === comment.id && (
            <div className="comment-reply">
              {box(draft, setDraft, () => void send(draft, comment.id), () => { setReply(null); setDraft(""); }, "Write a reply…", "Reply")}
              <div className="comment-actions">
                <button type="button" disabled={busy || !draft.trim()} onClick={() => void send(draft, comment.id)}>Reply</button>
                <button type="button" onClick={() => { setReply(null); setDraft(""); }}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      ))}
      <div className="comment-new">
        {box(text, setText, () => void send(text, null), () => setText(""), "Add a comment…", "New comment")}
        {text.trim() && (
          <div className="comment-actions">
            <button type="button" disabled={busy} onClick={() => void send(text, null)}>Comment</button>
          </div>
        )}
      </div>
    </section>
  );
}
