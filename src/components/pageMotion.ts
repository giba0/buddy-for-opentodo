/** Motion between the Quick Add bar and the larger pages of the floating window. */

export type Shift = { dx: number; dy: number };
export type BarSize = { width: number; height: number };

const OPEN = "inset(0px 0px 0px 0px round 14px)";
const GROW_MS = 280;
const SHRINK_MS = 200;
const EASING = "cubic-bezier(0.22, 0.9, 0.28, 1)";

/** The part of a page that covers where the bar is, or was before the window moved. */
export function barInset(bar: BarSize, shift: Shift = { dx: 0, dy: 0 }): string {
  const right = bar.width / 2 + shift.dx;
  const left = bar.width / 2 - shift.dx;
  return `inset(${shift.dy}px calc(50% - ${right}px) calc(100% - ${shift.dy + bar.height}px) calc(50% - ${left}px) round 14px)`;
}

function still(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function fade(card: HTMLElement, from: number, to: number, duration: number, fill: FillMode) {
  for (const child of card.children) child.animate([{ opacity: from }, { opacity: to }], { duration, easing: "ease-out", fill });
}

export function grow(card: HTMLElement, from: string) {
  if (still()) return;
  card.animate([{ clipPath: from }, { clipPath: OPEN }], { duration: GROW_MS, easing: EASING });
  fade(card, 0, 1, GROW_MS, "backwards");
}

export async function shrink(card: HTMLElement, to: string): Promise<void> {
  if (still()) return;
  const animation = card.animate([{ clipPath: OPEN }, { clipPath: to }], { duration: SHRINK_MS, easing: EASING, fill: "forwards" });
  fade(card, 1, 0, SHRINK_MS, "forwards");
  // A window that is not being drawn must not hold up the change of page.
  await Promise.race([animation.finished, new Promise((resolve) => window.setTimeout(resolve, SHRINK_MS + 100))]);
}
