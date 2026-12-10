// Records the clips of the "What's new" screen from the built frontend and
// invented data, in a headless Chromium of its own. Needs ffmpeg and a Chromium:
//
//   npm run build && node tools/screenshots/whats-new.mjs            # all clips
//   node tools/screenshots/whats-new.mjs drawing                     # only these
//
// Set CHROME to the executable of another Chromium, for example the one that
// `npx playwright install chromium-headless-shell` downloads.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const out = join(root, "public", "whats-new");
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const [WIDTH, HEIGHT, CLIP] = [1120, 760, 840];
// HI_DIR also writes each clip as a 1440 px wide video there, for the launch film.
const HI_DIR = process.env.HI_DIR;
const SCALE = HI_DIR ? 1440 / WIDTH : 1;
const wait = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));

const work = mkdtempSync(join(tmpdir(), "buddy-clips-"));
const site = join(work, "site");
cpSync(join(root, "build"), site, { recursive: true });
cpSync(join(here, "mock.js"), join(site, "mock.js"));
const style = "<style>html:root, html.capture-mode:root { background: linear-gradient(135deg, #1f2937 0%, #334155 55%, #475569 100%) !important; min-height: 100%; }</style>";
const index = join(site, "index.html");
writeFileSync(index, readFileSync(index, "utf8").replace("<head>", `<head>${style}<script src="/mock.js"></script>`));

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };
const server = createServer((request, response) => {
  const path = join(site, normalize(decodeURIComponent(new URL(request.url, "http://local").pathname)));
  if (!path.startsWith(site) || !existsSync(path)) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" }).end(readFileSync(path));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

const profile = join(work, "profile");
const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "--lang=en-US", "about:blank"], { stdio: "ignore" });

async function connect() {
  const portFile = join(profile, "DevToolsActivePort");
  for (let tries = 0; tries < 200 && !existsSync(portFile); tries += 1) await wait(100);
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const socket = new WebSocket(targets.find((target) => target.type === "page").webSocketDebuggerUrl);
  await new Promise((done) => { socket.onopen = done; });
  let id = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  };
  return (method, params = {}) => new Promise((done, fail) => {
    id += 1;
    waiting.set(id, (message) => (message.error ? fail(new Error(`${method}: ${message.error.message}`)) : done(message.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
}

const send = await connect();
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;

// ---- Hands: a drawn pointer, a mouse, and a keyboard ----
let at = [WIDTH * 0.7, HEIGHT * 0.7];
const pointer = `(() => {
  const arrow = document.createElement("div");
  arrow.id = "clip-pointer";
  arrow.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M4 2l14 10-6.5 1 3.5 6.5-3 1.5-3.4-6.6L4 19z" fill="#111" stroke="#fff" stroke-width="1.4"/></svg>';
  arrow.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;left:-40px;top:-40px";
  document.documentElement.append(arrow);
})()`;
const show = () => evaluate(`Object.assign(document.getElementById("clip-pointer").style, { left: "${at[0] - 4}px", top: "${at[1] - 2}px" })`);
const mouse = (type, extra = {}) => send("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", ...extra });
async function move(x, y, { held = false, steps = 14 } = {}) {
  const [fromX, fromY] = at;
  for (let step = 1; step <= steps; step += 1) {
    const part = 1 - (1 - step / steps) ** 2;
    at = [fromX + (x - fromX) * part, fromY + (y - fromY) * part];
    await mouse("mouseMoved", held ? { buttons: 1 } : { button: "none" });
    await show();
    await wait(18);
  }
}
async function press() {
  await mouse("mousePressed", { buttons: 1, clickCount: 1 });
  await wait(90);
  await mouse("mouseReleased", { clickCount: 1 });
}
async function drag(from, to) {
  await move(...from);
  await mouse("mousePressed", { buttons: 1, clickCount: 1 });
  await move(...to, { held: true, steps: 18 });
  await mouse("mouseReleased", { clickCount: 1 });
}
async function find(selector, text) {
  for (let tries = 0; tries < 100; tries += 1) {
    const box = await evaluate(`(() => {
      const all = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const found = ${JSON.stringify(text ?? null)} === null ? all[0] : all.find((item) => item.textContent.includes(${JSON.stringify(text ?? "")}));
      if (!found) return null;
      const box = found.getBoundingClientRect();
      return box.width ? [box.x + box.width / 2, box.y + box.height / 2, box.x, box.y, box.width, box.height] : null;
    })()`);
    if (box) return box;
    await wait(100);
  }
  throw new Error(`Not on screen: ${selector} ${text ?? ""}`);
}
async function click(selector, text) {
  const [x, y] = await find(selector, text);
  await move(x, y);
  await press();
}
const CODES = { Enter: 13, Escape: 27 };
async function key(name, modifiers = 0) {
  const text = modifiers ? undefined : name === "Enter" ? "\r" : name.length === 1 ? name : undefined;
  const code = name.length === 1 ? name.toUpperCase().charCodeAt(0) : CODES[name];
  const base = { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, windowsVirtualKeyCode: code, modifiers };
  await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, text });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
async function write(words, pace = 45) {
  for (const letter of words) {
    // Inserted, not typed: the editor would continue a list on Enter.
    await send("Input.insertText", { text: letter });
    await wait(pace);
  }
}

// ---- The clips: what happens before filming, and what is filmed ----
const openNotes = async () => {
  await key("g");
  await key("e");
  await find(".notes-list button");
};
const clips = {
  notes: {
    ready: async () => {
      await openNotes();
      await click(".notes-calendar-toggle");
      await click(".notes-list button", "landing page");
    },
    film: async () => {
      await wait(900);
      await click(".notes-modes button", "Split");
      await wait(900);
      const [, , x, y, width, height] = await find(".notes-source .cm-line");
      await move(x + width - 4, y + height / 2);
      await press();
      await write("\n\n## Next steps\n\n- [ ] Draft the headline\n- [x] Pick the photo\n\n> [!tip]\n> Ship it on ==Friday==.", 42);
      await wait(2400);
    },
  },
  days: {
    ready: async () => {
      await openNotes();
      await find(".notes-week li input");
    },
    film: async () => {
      await wait(900);
      await click(".daily-grid button[data-written]");
      await wait(1500);
      await click(".daily-today");
      await wait(1200);
      await click(".notes-week input:not(:checked)");
      await wait(900);
      await click(".notes-week input:not(:checked)");
      await wait(1800);
    },
  },
  drawing: {
    ready: async () => {
      await openNotes();
      await click(".notes-draw:not(:disabled)");
      await find(".drawing canvas");
      await wait(2500);
    },
    film: async () => {
      const [, , left, top] = await find(".drawing-canvas");
      const spot = (x, y) => [left + x, top + y];
      // The tool's properties cover the left edge, so the sketch starts past them.
      const box = async (tool, from, to, label, colour) => {
        await key(tool);
        await drag(spot(...from), spot(...to));
        await wait(150);
        await click(`[data-testid="color-top-pick-${colour}"]`);
        await key("Enter");
        await write(label, 60);
        await key("Escape");
        await wait(200);
      };
      const arrow = async (from, to) => {
        await key("a");
        await drag(spot(...from), spot(...to));
        await wait(150);
      };
      await wait(600);
      await box("r", [300, 235], [460, 325], "Sketch", "#ffec99");
      await arrow([478, 280], [552, 280]);
      await box("d", [570, 205], [770, 355], "Plan", "#a5d8ff");
      await arrow([788, 280], [862, 280]);
      await box("o", [880, 225], [1050, 335], "Ship it", "#b2f2bb");
      await move(...spot(660, 480));
      await press();
      await wait(2000);
    },
  },
  task: {
    ready: async () => {
      await key("g");
      await key("t");
      await wait(700);
      await key("j");
      await key("Enter");
      await find(".task-subtasks");
    },
    film: async () => {
      const scroll = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ behavior: "smooth", block: "center" })`);
      await wait(1100);
      await click(".subtask-row:not([data-done]) .tray-check");
      await wait(1000);
      await scroll(".task-comments");
      await wait(1700);
      await scroll(".task-time");
      await click(".time-toggle");
      await wait(1800);
    },
  },
  mention: {
    ready: async () => {
      await key("g");
      await key("t");
      await wait(700);
      await key("j");
      await key("Enter");
      await find(".task-comments");
      await evaluate(`document.querySelector(".task-comments").scrollIntoView({ block: "center" })`);
    },
    film: async () => {
      await wait(1000);
      await click(".comment-new textarea");
      await write("Thanks! @ra", 90);
      await wait(1300);
      await key("Enter");
      await wait(700);
      await write("can you check the dates?", 55);
      await wait(2200);
    },
  },
  reorder: {
    ready: async () => {
      await click(".side-row", "Design");
      await find(".plan-group-header[data-slot]");
      await find(".plan-row .plan-title");
      await evaluate(`document.querySelectorAll(".plan-group-grip").forEach((grip) => { grip.style.opacity = 1; })`);
    },
    film: async () => {
      await wait(900);
      const grip = await find('.plan-group-header[data-slot="s2"] .plan-group-grip');
      const target = await find('.plan-group-header[data-slot="s1"] .plan-group-toggle');
      await drag([grip[0], grip[1]], [target[0], target[1] - 8]);
      await wait(1200);
      const first = await find(".plan-row .plan-title");
      const third = await find('.plan-row[data-row="pd2"] .plan-title');
      await drag([first[0], first[1]], [third[0], third[1] + 10]);
      await wait(2000);
    },
  },
  trash: {
    ready: async () => {
      await key("g");
      await key("x");
      await find(".trash-row");
    },
    film: async () => {
      await wait(1200);
      await key("j");
      await wait(500);
      await key("r");
      await wait(1500);
      await click("button", "Empty the Trash");
      await wait(1500);
    },
  },
  repeat: {
    ready: async () => {
      await key("g");
      await key("t");
      await wait(700);
      await key("j");
      await key("Enter");
      await find(".task-view-title");
    },
    film: async () => {
      await wait(1000);
      await key("r");
      await wait(1100);
      await click(".toolbar-item", "Every weekday");
      await wait(2000);
    },
  },
  dictate: {
    ready: async () => {
      await evaluate(`document.getElementById("root").style.cssText = "width: 720px; margin: 190px auto 0"`);
            await evaluate(`(() => { const context = new AudioContext(); const sink = context.createMediaStreamDestination(); const tone = context.createOscillator(); tone.connect(sink); tone.start(); navigator.mediaDevices.getUserMedia = async () => sink.stream; })()`);
      await find(".capture-dictate");
      await evaluate(`document.querySelector("input, textarea")?.focus()`);
    },
    film: async () => {
      await wait(900);
      await click(".capture-dictate");
      await wait(2600);
      await click(".capture-dictate");
      await wait(2600);
    },
  },
  capture: {
    ready: async () => {
      await evaluate(`document.getElementById("root").style.cssText = "width: 880px; margin: 120px auto 0"`);
      await evaluate(`window.__buddyCaptureMode = "note"; window.dispatchEvent(new Event("buddy-for-opentodo-activate-capture"))`);
      await wait(900);
    },
    film: async () => {
      await wait(900);
      await write("Landing page: lead with the shortcut", 60);
      await wait(700);
      await key("Enter", 8);
      await wait(500);
      await write("Show the key on the first screen, then the tour.", 50);
      await wait(900);
      await key("Enter", 4);
      await wait(2200);
    },
  },
  daily: {
    ready: async () => {
      await evaluate(`document.getElementById("root").style.cssText = "width: 880px; margin: 80px auto 0"`);
      await evaluate(`window.__buddyCaptureMode = "daily"; window.dispatchEvent(new Event("buddy-for-opentodo-activate-capture"))`);
      await wait(900);
    },
    film: async () => {
      await wait(900);
      await write("Call with Ana: ship the video on Wednesday", 55);
      await wait(500);
      await key("Enter");
      await wait(1100);
      await write("Idea: a shortcut for notes, another for tasks", 55);
      await wait(500);
      await key("Enter");
      await wait(1100);
      await evaluate(`(() => { const dt = new DataTransfer(); dt.items.add(new File(["x"], "launch-brief.pdf", { type: "application/pdf" })); window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
      await wait(1200);
      await write("Brief from the team", 55);
      await wait(400);
      await key("Enter");
      await wait(2400);
    },
  },
  append: {
    ready: async () => {
      await evaluate(`document.getElementById("root").style.cssText = "width: 720px; margin: 190px auto 0"`);
            await evaluate(`document.querySelector("input, textarea")?.focus()`);
    },
    film: async () => {
      await wait(800);
      await write(">a", 160);
      await wait(900);
      await key("Enter");
      await wait(500);
      await write("release", 110);
      await wait(1000);
      await key("Enter");
      await wait(500);
      await write("- decided: green for the logo", 55);
      await wait(900);
      await key("Enter");
      await wait(2000);
    },
  },
  bell: {
    ready: async () => {
      await find(".notification-bell button");
    },
    film: async () => {
      await wait(1000);
      await click(".notification-bell button");
      await wait(3200);
    },
  },
  activity: {
    ready: async () => {
      await click(".side-row", "Design");
      await find(".planner-favourite[aria-label=Activity]");
    },
    film: async () => {
      await wait(1000);
      await click(".planner-favourite[aria-label=Activity]");
      await wait(2800);
    },
  },
  search: {
    ready: async () => {
      await find(".plan-row");
    },
    film: async () => {
      await wait(900);
      await key("k", 4);
      await wait(700);
      await write("rel", 140);
      await wait(2400);
    },
  },
  links: {
    ready: async () => {
      await openNotes();
      await click(".notes-calendar-toggle");
      await click(".notes-list button", "landing page");
      await wait(900);
      await click(".notes-modes button", "Split");
      await find(".notes-source .cm-line");
    },
    film: async () => {
      await wait(900);
      const [, , x, y, width, height] = await find(".notes-source .cm-line");
      await move(x + width - 4, y + height / 2);
      await press();
      await write("\n\nSee also [[", 70);
      await wait(1800);
      await write("Rev", 120);
      await wait(2000);
    },
  },
  slash: {
    ready: async () => {
      await openNotes();
      await click(".notes-calendar-toggle");
      await click(".notes-list button", "landing page");
      await wait(900);
      await click(".notes-modes button", "Split");
      await find(".notes-source .cm-line");
    },
    film: async () => {
      await wait(900);
      const [, , x, y, width, height] = await find(".notes-source .cm-line");
      await move(x + width - 4, y + height / 2);
      await press();
      await write("\n\n/", 120);
      await wait(2200);
      await write("tab", 140);
      await wait(2200);
    },
  },
  assign: {
    ready: async () => {
      await key("g");
      await key("t");
      await wait(700);
      await key("j");
      await key("Enter");
      await find(".task-view-title");
    },
    film: async () => {
      await wait(1000);
      await key("A", 8);
      await wait(1200);
      await click(".toolbar-item", "Amy");
      await wait(2200);
    },
  },
  tokens: {
    ready: async () => {
      await find(".api-tokens");
      await evaluate("document.querySelector('.api-tokens').scrollIntoView({ block: 'center' })");
    },
    film: async () => {
      await wait(1000);
      await click(".api-tokens button", "Show tokens");
      await wait(1500);
      await click(".token-list button", "Revoke");
      await wait(1500);
      await evaluate("document.querySelector('.token-list').closest('section').previousElementSibling?.scrollIntoView({ block: 'center', behavior: 'smooth' })");
      await wait(1800);
    },
  },
  files: {
    ready: async () => {
      await openNotes();
      await click(".notes-calendar-toggle");
      await click(".notes-list button", "Planning for the week");
      await find(".notes-files");
    },
    film: async () => {
      const drop = (names) => evaluate(`(() => {
        window.dispatchEvent(new CustomEvent("buddy-for-opentodo-drag", { detail: true }));
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent("buddy-for-opentodo-drag", { detail: false }));
          window.dispatchEvent(new CustomEvent("buddy-for-opentodo-files", { detail: { rejected: 0, files: ${JSON.stringify(names)}.map((name, at) => ({ id: "drop-" + at, name, size: 9000, type: "application/pdf" })) } }));
        }, 1100);
      })()`);
      await wait(900);
      await evaluate(`document.querySelector(".notes-files")?.scrollIntoView({ block: "center" })`);
      await move(WIDTH * 0.55, HEIGHT * 0.45);
      await drop(["Floor plan.pdf"]);
      await wait(2000);
      await drop(["Moodboard.png", "Budget.xlsx"]);
      await wait(2600);
    },
  },
  window: {
    ready: async () => {
      await find(".choice > button[aria-describedby='planner-setting-title']:not(:disabled)");
      await evaluate("document.getElementById('planner-setting-title').scrollIntoView({ block: 'center' })");
    },
    film: async () => {
      await wait(900);
      await click(".choice > button[aria-describedby='planner-setting-title']");
      await wait(900);
      await click("[role=option]", "Window");
      await wait(2400);
    },
  },
};

async function record(name) {
  await send("Page.navigate", { url: "about:blank" });
  // Each clip starts from the settings of a new installation.
  await send("Storage.clearDataForOrigin", { origin: `http://127.0.0.1:${server.address().port}`, storageTypes: "local_storage" });
  await send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: SCALE, mobile: false });
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html#clip-${name}` });
  await wait(2500);
  await evaluate(pointer);
  at = [WIDTH * 0.7, HEIGHT * 0.7];
  await clips[name].ready();
  await wait(600);
  await show();

  const frames = join(work, `frames-${name}`);
  mkdirSync(frames);
  const shots = [];
  let filming = true;
  const camera = (async () => {
    while (filming) {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      const file = join(frames, `${shots.length}.png`);
      writeFileSync(file, Buffer.from(data, "base64"));
      shots.push({ file, time: Date.now() });
      await wait(50);
    }
  })();
  try {
    await clips[name].film();
  } finally {
    filming = false;
    await camera;
  }

  const list = shots.map((shot, number) => `file '${shot.file}'\nduration ${((shots[number + 1]?.time ?? shot.time + 900) - shot.time) / 1000}`);
  writeFileSync(join(frames, "frames.txt"), `${list.join("\n")}\nfile '${shots.at(-1).file}'\n`);
  mkdirSync(out, { recursive: true });
  const filters = `fps=10,scale=${CLIP}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(frames, "frames.txt"), "-filter_complex", filters, "-loop", "0", join(out, `${name}.gif`)]);
  if (HI_DIR) {
    mkdirSync(HI_DIR, { recursive: true });
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(frames, "frames.txt"), "-vf", "fps=25,scale=1440:978:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-crf", "20", join(HI_DIR, `${name}.mp4`)]);
  }
  // The still shown to those who asked the system for less motion.
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", shots.at(-1).file, "-vf", `scale=${CLIP}:-1:flags=lanczos`, "-q:v", "4", join(out, `${name}.jpg`)]);
  console.log(name);
}

try {
  const wanted = process.argv.slice(2);
  for (const name of Object.keys(clips)) if (!wanted.length || wanted.includes(name)) await record(name);
} finally {
  browser.kill();
  server.close();
  await wait(500);
  rmSync(work, { recursive: true, force: true });
}
