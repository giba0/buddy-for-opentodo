import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { recordedSeconds, recordingFormat, STOP_AFTER_MS } from "./dictationModel";

export type Dictation = "idle" | "listening" | "sending";

/** What to tell the person when the microphone cannot be used. */
function microphoneProblem(reason: unknown): string {
  const name = reason instanceof DOMException ? reason.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Buddy cannot use the microphone. Allow it in your system's privacy settings.";
  if (name === "NotFoundError") return "No microphone was found.";
  return "The microphone could not be started.";
}

/**
 * Records one short phrase and turns it into text through the account's server. The audio goes to Rust
 * and nowhere else, and nothing is kept: the recording is dropped once it is sent or cancelled.
 */
export function useDictation(onText: (text: string) => void, onProblem: (message: string) => void) {
  const [state, setState] = useState<Dictation>("idle");
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const began = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const send = useRef(true);
  const alive = useRef(true);

  const release = (stream?: MediaStream) => {
    window.clearTimeout(timer.current);
    stream?.getTracks().forEach((track) => track.stop());
    recorder.current = null;
  };

  const stop = useCallback((keep: boolean) => {
    const active = recorder.current;
    if (!active || active.state === "inactive") return;
    send.current = keep;
    active.stop();
  }, []);

  const start = useCallback(async () => {
    if (recorder.current) return;
    const format = typeof MediaRecorder === "undefined" ? null : recordingFormat((type) => MediaRecorder.isTypeSupported(type));
    if (!format || !navigator.mediaDevices?.getUserMedia) {
      onProblem("This window cannot record sound.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (reason) {
      onProblem(microphoneProblem(reason));
      return;
    }
    if (!alive.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const next = new MediaRecorder(stream, { mimeType: format });
    chunks.current = [];
    send.current = true;
    next.ondataavailable = (event) => { if (event.data.size > 0) chunks.current.push(event.data); };
    next.onerror = () => {
      send.current = false;
      onProblem("The recording stopped unexpectedly.");
    };
    next.onstop = async () => {
      const seconds = recordedSeconds(Date.now() - began.current);
      const audio = new Blob(chunks.current, { type: format.split(";")[0] });
      chunks.current = [];
      release(stream);
      if (!send.current || !alive.current) {
        setState("idle");
        return;
      }
      if (audio.size === 0) {
        setState("idle");
        onProblem("Nothing was recorded.");
        return;
      }
      setState("sending");
      try {
        const text = await invoke<string>("transcribe_voice", new Uint8Array(await audio.arrayBuffer()), {
          headers: { "x-content-type": audio.type, "x-seconds": String(seconds) },
        });
        if (!alive.current) return;
        if (text.trim()) onText(text);
        else onProblem("Nothing was heard. Try again a little closer to the microphone.");
      } catch (reason) {
        if (alive.current) onProblem(typeof reason === "string" ? reason : "Could not turn the recording into text.");
      } finally {
        if (alive.current) setState("idle");
      }
    };
    recorder.current = next;
    began.current = Date.now();
    next.start();
    timer.current = window.setTimeout(() => stop(true), STOP_AFTER_MS);
    setState("listening");
  }, [onProblem, onText, stop]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      send.current = false;
      if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
      window.clearTimeout(timer.current);
    };
  }, []);

  return {
    state,
    start,
    finish: () => stop(true),
    cancel: () => stop(false),
    toggle: () => (state === "listening" ? stop(true) : state === "idle" ? void start() : undefined),
  };
}
