import { lazy } from "react";

export const loadMarkdownEditor = () => import("./MarkdownEditor");
export const MarkdownEditor = lazy(loadMarkdownEditor);
