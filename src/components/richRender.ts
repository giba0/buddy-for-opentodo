/**
 * Formulas and diagrams, drawn from text that may have been written by someone
 * else. Both libraries are loaded only when a note needs them, make no request,
 * and may not run commands or follow links.
 */

const failed = (element: HTMLElement, source: string, what: string) => {
  element.classList.add("cm-preview-error");
  element.textContent = `${what} could not be drawn.\n${source}`;
};

export async function drawMath(element: HTMLElement, source: string, display: boolean): Promise<void> {
  try {
    const [{ default: katex }] = await Promise.all([import("katex"), import("katex/dist/katex.min.css")]);
    katex.render(source, element, { displayMode: display, throwOnError: true, trust: false, maxSize: 20, maxExpand: 500 });
  } catch {
    failed(element, source, "This formula");
  }
}

const drawn = new Map<string, string>();
let count = 0;

function show(element: HTMLElement, svg: string): void {
  element.innerHTML = svg;
  // A link inside a diagram would take the app's own window elsewhere.
  for (const link of element.querySelectorAll("a")) {
    link.removeAttribute("href");
    link.removeAttribute("xlink:href");
    link.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
  }
}

export async function drawDiagram(element: HTMLElement, source: string): Promise<void> {
  const theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "default";
  const key = `${theme}\n${source}`;
  const known = drawn.get(key);
  if (known) return show(element, known);
  try {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true, theme });
    const { svg } = await mermaid.render(`buddy-diagram-${++count}`, source);
    if (drawn.size >= 20) drawn.delete(drawn.keys().next().value!);
    drawn.set(key, svg);
    show(element, svg);
  } catch {
    failed(element, source, "This diagram");
  }
}
