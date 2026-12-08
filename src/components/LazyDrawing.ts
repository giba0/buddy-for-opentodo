import { lazy } from "react";

/** Excalidraw is large: it loads when a drawing is first opened. */
export const Drawing = lazy(() => import("./Drawing"));
