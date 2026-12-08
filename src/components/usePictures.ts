import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { pictureIds } from "./notesModel";

/** Reads the stored pictures of a text and keeps them while it is shown. */
export function usePictures(text: string) {
  const known = useRef(new Map<string, string>());
  const asked = useRef(new Set<string>());
  const shown = useRef(true);
  const [version, setVersion] = useState(0);
  const wanted = pictureIds(text).join(" ");

  useEffect(() => {
    for (const id of wanted.split(" ").filter(Boolean)) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      void invoke<ArrayBuffer>("attachment_picture", { attachmentId: id })
        .then((bytes) => {
          if (!shown.current) return;
          known.current.set(id, URL.createObjectURL(new Blob([bytes])));
          setVersion((count) => count + 1);
        })
        // A file that cannot be shown stays as it is written.
        .catch(() => undefined);
    }
  }, [wanted]);

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      for (const url of known.current.values()) URL.revokeObjectURL(url);
      known.current.clear();
      asked.current.clear();
    };
  }, []);

  const resolve = useCallback((id: string) => known.current.get(id), []);
  return { resolve, version };
}
