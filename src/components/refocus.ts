/**
 * Gives the keyboard back to a field when its window is shown again. When the
 * field is already the focused element, `focus()` does nothing, yet the web view
 * may no longer be receiving keys after the native window was shown a second
 * time; leaving and re-entering the field makes it take them again.
 */
export function refocus(element: HTMLElement | null | undefined): void {
  if (!element) return;
  if (document.activeElement === element) element.blur();
  element.focus();
}
