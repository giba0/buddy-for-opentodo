import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";
import { formatBytes } from "./noteAttachments";
import { MOD_KEY } from "./platform";
import type { Attachment } from "./useAttachments";

export function AttachmentChips({ attachments, locked, onRemove }: {
  attachments: readonly Attachment[];
  locked: boolean;
  onRemove: (attachment: Attachment) => void;
}) {
  return attachments.map((attachment) => (
    <span className="capture-chip note-attachment" data-hue={attachment.serverId ? "green" : "slate"} key={attachment.id}>
      <span>{attachment.name} · {formatBytes(attachment.file.size)}</span>
      {!locked && (
        <button type="button" aria-label={`Remove ${attachment.name}`} onClick={() => onRemove(attachment)}>×</button>
      )}
    </span>
  ));
}

function setDialogOpen(open: boolean) {
  return invoke("set_capture_dialog", { open }).catch(() => undefined);
}

export function AttachmentControls({ disabled, pinned, onTogglePin, onFiles }: {
  disabled: boolean;
  pinned: boolean;
  onTogglePin: () => void;
  onFiles: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    const closed = () => void setDialogOpen(false);
    input?.addEventListener("cancel", closed);
    return () => input?.removeEventListener("cancel", closed);
  }, []);

  async function pickFiles() {
    // The system file dialog takes focus, which would otherwise dismiss the palette.
    await setDialogOpen(true);
    inputRef.current?.click();
  }

  return (
    <div className="capture-attach">
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          onFiles([...(event.currentTarget.files ?? [])]);
          event.currentTarget.value = "";
          void setDialogOpen(false);
        }}
      />
      <button className="note-footer-button" type="button" disabled={disabled} onClick={() => void pickFiles()}>
        Attach
      </button>
      <button
        className="note-footer-button capture-pin"
        type="button"
        aria-pressed={pinned}
        aria-label="Keep Quick Add open"
        title={`Keep Quick Add open while you use other windows (${MOD_KEY}+Shift+P)`}
        onClick={onTogglePin}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 3h6l-1 5 3 3v1.5H5V11l3-3-1-5Zm3 9.5V18" /></svg>
      </button>
    </div>
  );
}
