#!/usr/bin/env python3
"""Assemble the website in _site/: the landing page, and the user guide rendered from guide/*.md.

The guide stays the single source. This script turns each Markdown page into an HTML page that
shares the landing page's look, with a sidebar, an "on this page" list, and previous/next links.
It has no dependencies beyond the Python standard library.
"""

import html
import re
import shutil
from pathlib import Path

root = Path(__file__).resolve().parent.parent
out = root / "_site"
SITE = "https://giba0.github.io/buddy-for-opentodo/"
REPO = "https://github.com/giba0/buddy-for-opentodo"

# Guide pages in reading order: (source file, short label for the menu)
PAGES = [
    ("getting-started", "Getting started"),
    ("quick-add", "Quick Add and notes"),
    ("planner", "Planner and tasks"),
    ("keyboard", "Keyboard"),
    ("timers-reminders-tray", "Timers, reminders, and tray"),
    ("settings-and-privacy", "Settings and privacy"),
    ("troubleshooting", "Troubleshooting"),
]


# ---------------------------------------------------------------- Markdown
def slug(text: str) -> str:
    text = re.sub(r"<[^>]+>", "", text).lower()
    text = re.sub(r"[^\w\s-]", "", text)
    return re.sub(r"\s+", "-", text.strip())


def link_target(url: str) -> str:
    """Point guide links at the generated pages."""
    m = re.fullmatch(r"([a-z-]+)\.md(#.*)?", url)
    if m:
        name = "index" if m.group(1) == "README" else m.group(1)
        return f"{name}.html{m.group(2) or ''}"
    return url


def inline(text: str) -> str:
    codes: list[str] = []

    def stash(m):
        codes.append(f"<code>{html.escape(m.group(1), quote=False)}</code>")
        return f"\x00{len(codes) - 1}\x00"

    text = re.sub(r"`([^`]+)`", stash, text)
    text = html.escape(text, quote=False)
    text = re.sub(
        r"\[([^\]]+)\]\(([^)\s]+)\)",
        lambda m: '<a href="%s"%s>%s</a>'
        % (
            link_target(m.group(2)),
            ' rel="noopener"' if m.group(2).startswith("http") else "",
            m.group(1),
        ),
        text,
    )
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<![\w*])\*([^*\s][^*]*?)\*(?![\w*])", r"<em>\1</em>", text)
    return re.sub(r"\x00(\d+)\x00", lambda m: codes[int(m.group(1))], text)


def split_row(line: str) -> list[str]:
    cells = re.split(r"(?<!\\)\|", line.strip().strip("|"))
    return [c.strip().replace("\\|", "|") for c in cells]


def render(md: str):
    """Return (html, headings, title) for one guide page."""
    lines = md.splitlines()
    body: list[str] = []
    heads: list[tuple[int, str, str]] = []
    seen: dict[str, int] = {}
    title = ""
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        m = re.match(r"(#{1,4}) (.+)", line)
        if m:
            level, text = len(m.group(1)), m.group(2).strip()
            if level == 1:
                title = text
                i += 1
                continue
            base = slug(text)
            n = seen.get(base, 0)
            seen[base] = n + 1
            ident = base if n == 0 else f"{base}-{n}"
            heads.append((level, ident, re.sub(r"<[^>]+>|`", "", text)))
            body.append(
                f'<h{level} id="{ident}">{inline(text)}'
                f'<a class="anchor" href="#{ident}" aria-label="Link to this section">#</a></h{level}>'
            )
            i += 1
            continue
        im = re.fullmatch(r"!\[([^\]]*)\]\(([^)\s]+)\)", line.strip())
        if im:
            body.append(
                '<p class="shot"><img loading="lazy" src="../%s" alt="%s"></p>'
                % (im.group(2), html.escape(im.group(1)))
            )
            i += 1
            continue
        if line.lstrip().startswith("<img") or line.lstrip().startswith("<picture"):
            body.append(f'<p class="shot">{fix_img(line.strip())}</p>')
            i += 1
            continue
        if line.startswith("|") and i + 1 < len(lines) and re.match(r"\|[\s:|-]+\|?$", lines[i + 1]):
            head = split_row(line)
            i += 2
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                rows.append(split_row(lines[i]))
                i += 1
            t = "<div class=\"table\"><table><thead><tr>%s</tr></thead><tbody>" % "".join(
                f"<th>{inline(c)}</th>" for c in head
            )
            for r in rows:
                t += "<tr>%s</tr>" % "".join(
                    '<td class="keys">%s</td>' % inline(c)
                    if re.fullmatch(r"(`[^`]+`\s*)+", c)
                    else f"<td>{inline(c)}</td>"
                    for c in r
                )
            body.append(t + "</tbody></table></div>")
            continue
        m = re.match(r"(-|\d+\.) ", line)
        if m:
            tag = "ul" if m.group(1) == "-" else "ol"
            items: list[str] = []
            while i < len(lines):
                mm = re.match(r"(?:-|\d+\.) (.*)", lines[i])
                if mm:
                    items.append(mm.group(1))
                    i += 1
                elif lines[i].startswith("  ") and items and lines[i].strip():
                    items[-1] += " " + lines[i].strip()
                    i += 1
                else:
                    break
            body.append(f"<{tag}>" + "".join(f"<li>{inline(x)}</li>" for x in items) + f"</{tag}>")
            continue
        para = [line.strip()]
        i += 1
        while i < len(lines) and lines[i].strip() and not re.match(r"(#|\||-\s|\d+\.\s|<img|<picture)", lines[i]):
            para.append(lines[i].strip())
            i += 1
        body.append(f"<p>{inline(' '.join(para))}</p>")
    return "\n".join(body), heads, title


def fix_img(tag: str) -> str:
    tag = re.sub(r'src="images/', 'src="../images/', tag)
    tag = re.sub(r'\swidth="\d+"', "", tag)
    return tag.replace("<img ", '<img loading="lazy" ', 1)


# ---------------------------------------------------------------- pages
SPRITE = re.search(r'<svg[^>]*class="sprite".*?</svg>', (root / "site" / "index.html").read_text(), re.S).group(0)

ICONS = {
    "getting-started": "download",
    "quick-add": "bolt",
    "planner": "calendar",
    "keyboard": "keyboard",
    "timers-reminders-tray": "timer",
    "settings-and-privacy": "shield",
    "troubleshooting": "help",
}
EXTRA_ICONS = {
    "help": '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01"/>',
    "arrow-right": '<path d="M5 12h14M13 6l6 6-6 6"/>',
}


def icon(name: str, cls: str = "i") -> str:
    if name in EXTRA_ICONS:
        return f'<svg class="{cls}" viewBox="0 0 24 24" aria-hidden="true">{EXTRA_ICONS[name]}</svg>'
    return f'<svg class="{cls}" aria-hidden="true"><use href="#i-{name}"/></svg>'


def shell(title, desc, body, path, nav, toc="", image="images/today.png"):
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)} · Buddy for OpenTodo</title>
<meta name="description" content="{html.escape(desc)}">
<meta property="og:title" content="{html.escape(title)} · Buddy for OpenTodo">
<meta property="og:description" content="{html.escape(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="{SITE}guide/{path}">
<meta property="og:image" content="{SITE}{image}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0f172a">
<link rel="canonical" href="{SITE}guide/{path}">
<link rel="icon" href="../icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="../style.css">
<link rel="stylesheet" href="../docs.css">
</head>
<body class="docs">
{SPRITE}
<a class="skip" href="#main">Skip to content</a>
<header class="docbar">
  <div class="docbar-in">
    <a class="brand" href="../"><img src="../icon.svg" alt="" width="30" height="30">Buddy <span>for OpenTodo</span></a>
    <nav class="links" aria-label="Site">
      <a href="../#features">Features</a>
      <a href="./" aria-current="page">Guide</a>
      <a href="../#download">Download</a>
      <a href="{REPO}">GitHub</a>
    </nav>
  </div>
</header>
<div class="layout">
  <aside class="side">
    <details class="menu" open>
      <summary>Guide</summary>
      {nav}
    </details>
  </aside>
  <main id="main" class="doc">
{body}
  </main>
  {toc}
</div>
<footer class="docfoot">
  <div class="wrap">Buddy is an unofficial community project, not affiliated with OpenTodo. ·
  <a href="{REPO}/edit/main/guide/{path.replace('.html', '.md') if path != 'index.html' else 'README.md'}">Suggest an edit to this page</a> ·
  <a href="{REPO}/issues/new/choose">Report a problem</a></div>
</footer>
<script>
(function () {{
  var m = document.querySelector('.menu');
  if (m && window.matchMedia('(max-width: 900px)').matches) m.removeAttribute('open');
  var links = [].slice.call(document.querySelectorAll('.toc a'));
  if (!links.length || !('IntersectionObserver' in window)) return;
  var map = {{}};
  links.forEach(function (a) {{ map[a.getAttribute('href').slice(1)] = a; }});
  var io = new IntersectionObserver(function (es) {{
    es.forEach(function (e) {{
      if (e.isIntersecting) {{
        links.forEach(function (a) {{ a.classList.remove('on'); }});
        var a = map[e.target.id]; if (a) a.classList.add('on');
      }}
    }});
  }}, {{ rootMargin: '-72px 0px -70% 0px' }});
  document.querySelectorAll('.doc h2[id]').forEach(function (h) {{ io.observe(h); }});
}})();
</script>
</body>
</html>
"""


def menu(active: str) -> str:
    items = ['<a href="./"%s><span class="n">%s</span>Overview</a>' % (' aria-current="page"' if active == "index" else "", icon("book"))]
    for n, (name, label) in enumerate(PAGES, 1):
        cur = ' aria-current="page"' if name == active else ""
        items.append(f'<a href="{name}.html"{cur}><span class="n">{n}</span>{html.escape(label)}</a>')
    return '<nav class="menu-list" aria-label="Guide">' + "".join(items) + "</nav>"


def build_guide():
    gdir = out / "guide"
    gdir.mkdir()
    sources = {name: (root / "guide" / f"{name}.md").read_text() for name, _ in PAGES}
    for idx, (name, label) in enumerate(PAGES):
        # The old "User guide · Next:" line is replaced by generated previous/next links.
        md = re.sub(r"^\[User guide\]\(README\.md\).*\n", "", sources[name], count=1, flags=re.M)
        body, heads, title = render(md)
        lede_m = re.search(r"<p>(.*?)</p>", body)
        desc = re.sub(r"<[^>]+>", "", lede_m.group(1)) if lede_m else title
        prev = PAGES[idx - 1] if idx else None
        nxt = PAGES[idx + 1] if idx + 1 < len(PAGES) else None
        pager = '<nav class="pager" aria-label="Previous and next page">'
        pager += (
            f'<a class="prev" href="{prev[0]}.html"><small>Previous</small>{html.escape(prev[1])}</a>'
            if prev
            else '<a class="prev" href="./"><small>Back to</small>Guide overview</a>'
        )
        if nxt:
            pager += f'<a class="next" href="{nxt[0]}.html"><small>Next</small>{html.escape(nxt[1])}</a>'
        pager += "</nav>"
        head = (
            f'<header class="doc-head"><p class="crumb"><a href="./">Guide</a> / {html.escape(label)}</p>'
            f'<h1>{inline(title)}</h1></header>'
        )
        toc = ""
        h2 = [(i, t) for lv, i, t in heads if lv == 2]
        if len(h2) > 1:
            toc = (
                '<aside class="toc"><p>On this page</p>'
                + "".join(f'<a href="#{i}">{html.escape(t)}</a>' for i, t in h2)
                + "</aside>"
            )
        page = shell(title, desc, head + body + pager, f"{name}.html", menu(name), toc)
        (gdir / f"{name}.html").write_text(page)

    # Overview: a showcase of the sections, with the guide's own one-line descriptions.
    readme = (root / "guide" / "README.md").read_text()
    blurbs = {}
    for m in re.finditer(r"^\d+\. \[([^\]]+)\]\(([a-z-]+)\.md\)(?::)?[ \t]*(.*)$", readme, re.M):
        blurbs[m.group(2)] = m.group(3).strip().rstrip(".")
        blurbs[m.group(2)] = blurbs[m.group(2)][:1].upper() + blurbs[m.group(2)][1:]
    cards = []
    for n, (name, label) in enumerate(PAGES, 1):
        text = blurbs.get(name, "")
        cards.append(
            f'<a class="card" href="{name}.html"><span class="badge">{icon(ICONS[name])}</span>'
            f'<h3>{html.escape(label)}</h3><p>{inline(text)}</p></a>'
        )
    hero = f"""<header class="doc-hero">
  <p class="pill">User guide</p>
  <h1>Everything Buddy can do, <em>in plain words.</em></h1>
  <p class="lead">Install it, connect your OpenTodo account, and learn the moves that make your day lighter.</p>
  <div class="actions">
    <a class="button primary" href="getting-started.html">Get started {icon("arrow-right", "i small")}</a>
    <a class="button" href="keyboard.html">See the shortcuts</a>
  </div>
  <img class="hero-shot" src="../images/quickadd.png" alt="Quick Add with a recognised date, project, label, and priority" width="760">
</header>
<h2 class="sect">Pick a topic</h2>
<div class="card-grid">{''.join(cards)}</div>
<p class="more">Can't find something? Ask in <a href="{REPO}/discussions">Discussions</a>, or see the <a href="troubleshooting.html">troubleshooting page</a>.</p>"""
    desc = "The Buddy for OpenTodo user guide: install, connect, capture tasks, plan your day, and learn every shortcut."
    (gdir / "index.html").write_text(shell("User guide", desc, hero, "index.html", menu("index")))


shutil.rmtree(out, ignore_errors=True)
out.mkdir()
for name in ("index.html", "style.css", "docs.css", "opentodo-mark.svg"):
    shutil.copy(root / "site" / name, out / name)
shutil.copytree(root / "guide" / "images", out / "images")
shutil.copy(root / "src-tauri" / "icons" / "buddy-app-icon.svg", out / "icon.svg")
build_guide()
print(out)
