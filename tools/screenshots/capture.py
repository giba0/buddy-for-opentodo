#!/usr/bin/env python3
"""Renders the documentation pictures and recordings from the built frontend and invented data.

macOS only; recordings need ffmpeg. Run from the repository root after `npm run build`:

    python3 tools/screenshots/capture.py            # everything
    python3 tools/screenshots/capture.py today tray # only these
    python3 tools/screenshots/capture.py --dark week tray   # the dark appearance, as week-dark.png
"""
import functools
import http.server
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT = ROOT / "guide" / "images"

BACKDROP = "linear-gradient(135deg, #1f2937 0%, #334155 55%, #475569 100%)"
BAR = (880, 520)
PAGE = (1120, 760)
SCENES = {
    "quickadd": (880, 250),
    "quicknote": (880, 250),
    "dailynote": (880, 470),
    "commands": BAR,
    "search": BAR,
    "note": (880, 250),
    "today": PAGE,
    "upcoming": PAGE,
    "project": PAGE,
    "task": PAGE,
    "keys": PAGE,
    "agenda": PAGE,
    "anytime": PAGE,
    "workspaces": PAGE,
    "everywhere": PAGE,
    "week": PAGE,
    "month": PAGE,
    "plan": PAGE,
    "quarter": PAGE,
    "inboxplan": PAGE,
    "day": PAGE,
    "settings": PAGE,
    "whatsnew": PAGE,
    "connect": PAGE,
    "habits": PAGE,
    "notes": PAGE,
    "drawing": PAGE,
    "notes-split": PAGE,
    "tray": (420, 640),
    "trayupdate": (420, 640),
    "reminder": (372, 280),
}
# name: (width, height, seconds, width of the finished GIF)
RECORDINGS = {
    "capture": (880, 300, 10.5, 760),
    "find": (880, 520, 9.5, 760),
    "planner": (1120, 760, 19.0, 960),
    "edit": (1120, 760, 23.0, 960),
}


def encode(frames: pathlib.Path, name: str, width: int) -> None:
    filters = (
        f"fps=10,scale={width}:-1:flags=lanczos,split[a][b];"
        "[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle"
    )
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-i", str(frames / "frames.txt"),
         "-filter_complex", filters, "-loop", "0", str(OUT / f"{name}.gif")],
        check=True,
    )


def main() -> None:
    with tempfile.TemporaryDirectory() as work:
        work = pathlib.Path(work)
        site = work / "site"
        shutil.copytree(ROOT / "build", site)
        shutil.copy(HERE / "mock.js", site / "mock.js")
        style = (
            f"<style>html:root, html.capture-mode:root {{ background: {BACKDROP} !important; min-height: 100%; }}"
            " .reminder-card { animation: none !important }</style>"
        )
        index = site / "index.html"
        index.write_text(index.read_text().replace("<head>", f'<head>{style}<script src="/mock.js"></script>', 1))

        snap = work / "snap"
        subprocess.run(["swiftc", str(HERE / "snap.swift"), "-o", str(snap)], check=True)

        quiet = type("Quiet", (http.server.SimpleHTTPRequestHandler,), {"log_message": lambda *a: None})
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(quiet, directory=str(site)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        OUT.mkdir(parents=True, exist_ok=True)
        try:
            dark = "--dark" in sys.argv
            wanted = set(arg for arg in sys.argv[1:] if arg != "--dark")
            env = {**os.environ, **({"SNAP_DARK": "1"} if dark else {})}
            for name, (width, height) in SCENES.items():
                if wanted and name not in wanted:
                    continue
                url = f"http://127.0.0.1:{server.server_port}/index.html#{name}"
                picture = OUT / f"{name}-dark.png" if dark else OUT / f"{name}.png"
                subprocess.run([str(snap), url, str(picture), "4.5", str(height), str(width)], check=True, timeout=60, env=env)
                print(name)
            for name, (width, height, seconds, gif_width) in RECORDINGS.items():
                if dark:
                    break
                if wanted and name not in wanted and f"{name}.gif" not in wanted:
                    continue
                frames = work / f"frames-{name}"
                frames.mkdir()
                url = f"http://127.0.0.1:{server.server_port}/index.html#video-{name}"
                subprocess.run([str(snap), url, str(frames), "1.2", str(height), str(width), str(seconds)], check=True, timeout=180)
                encode(frames, name, gif_width)
                print(f"{name}.gif")
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
