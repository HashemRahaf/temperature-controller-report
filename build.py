#!/usr/bin/env python3
"""Static site builder for the temperature-controller report website.

    python build.py            build src/ -> docs/ and run the content checks
    python build.py --serve    build, then serve docs/ on http://localhost:8765

Source of truth: src/pages/*.html (content fragments with a small header) and src/static/.
Output: docs/ (plain HTML/CSS/JS, no framework, no server code) - upload the contents of docs/
to GitHub Pages (Settings > Pages > /docs), the USN web server or any other static host.

The same fragments feed the retrieval assistant: every <section id="..."> becomes one or more
chunks in docs/js/corpus.js. The assistant therefore can only answer from what the pages say.
"""
import html
import json
import re
import shutil
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).parent
SRC = ROOT / "src"
OUT = ROOT / "docs"

SITE = {
    "name": "Embedded PI Temperature Controller",
    "tagline": "Design, implementation and testing of a standalone controller with cloud monitoring",
    "author": "Rahaf Hashem",            # set your name here; shown in the footer when not empty
    "date": "2026-12-17",
    "video_url": "https://youtu.be/1isFEhPkXk8",         # link to the unlisted video; shown as a link in the footer when not empty
}

MAX_CHUNK_WORDS = 130

# --- content checks (feedback: no course or lab names; secrets must never reach the site) -----------
FORBIDDEN = [
    (r"\blab ?\d", "lab number"),
    (r"internet of things", "course name"),
    (r"cyber security\s+(course|subject)", "course name"),
    (r"\bassignment\b", "assignment wording"),
    (r"\bstudent\b", "student wording"),
]
SECRET_PATTERNS = [
    (r"\b[A-Z0-9]{16}\b", "16-character upper-case token (looks like an API key)"),
    (r"SECRET_[A-Z_]+\s*\"", "secrets header content"),
    (r"(?i)(api[_-]?key|password|passwd)\s*[:=]\s*['\"]?\w{6,}", "key or password assignment"),
]


def video_embed():
    """Embedded player for the project video (YouTube, privacy-enhanced domain). Empty without a link."""
    m = re.search(r"(?:youtu\.be/|[?&]v=|/embed/)([A-Za-z0-9_-]{11})", SITE["video_url"])
    if not m:
        return ""
    return (
        '<section id="video" data-noindex>\n<h2>Project video</h2>\n'
        '<div class="video-wrap"><iframe src="https://www.youtube-nocookie.com/embed/' + m.group(1) + '" '
        'title="Project video: temperature control on an Arduino" loading="lazy" allowfullscreen '
        'allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" '
        'referrerpolicy="strict-origin-when-cross-origin"></iframe></div>\n'
        '<p class="sketch-note">The video is hosted on YouTube. <a href="' + html.escape(SITE["video_url"]) +
        '">Open it on YouTube</a> if the player does not load.</p>\n</section>\n'
    )


class Fragment:
    def __init__(self, path):
        text = path.read_text(encoding="utf-8")
        head, _, body = text.partition("\n---\n")
        meta = {}
        for line in head.splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip()] = v.strip()
        self.slug = path.stem
        self.title = meta["title"]
        self.nav = meta.get("nav", self.title)
        self.order = int(meta.get("order", 99))
        self.desc = meta.get("description", "")
        self.body = body.strip().replace("{{VIDEO}}", video_embed()) + "\n"
        self.script = meta.get("script", "")        # extra page scripts, comma separated
        self.url = "index.html" if self.slug == "index" else f"{self.slug}.html"


# --- chunking ---------------------------------------------------------------------------------------
BLOCK_TAGS = {"p", "li", "tr", "h1", "h2", "h3", "h4", "figcaption", "summary", "dt", "dd", "caption"}
SKIP_TAGS = {"script", "style", "svg", "nav", "header", "footer", "canvas", "button", "input", "output", "label"}


class Chunker(HTMLParser):
    def __init__(self, page):
        super().__init__(convert_charrefs=True)
        self.page = page
        self.sections = []          # [{id, title, blocks}]
        self.cur = None
        self.buf = []
        self.skip = 0
        self.noindex = 0
        self.in_heading = None
        self.heading_text = []
        self.tag_stack = []

    def _flush(self):
        text = re.sub(r"\s+", " ", "".join(self.buf)).strip()
        self.buf = []
        if text and self.cur is not None and not self.noindex:
            if text[-1] not in ".!?:;":
                text += "."
            self.cur["blocks"].append(text)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        self.tag_stack.append((tag, "data-noindex" in a))
        if "data-noindex" in a:
            self.noindex += 1
        if tag in SKIP_TAGS:
            self.skip += 1
            return
        if tag == "section" and a.get("id"):
            self._flush()
            self.cur = {"id": a["id"], "title": "", "blocks": []}
            self.sections.append(self.cur)
        if tag in BLOCK_TAGS:
            self._flush()
        if tag in ("h2", "h3") and self.cur is not None and not self.cur["title"]:
            self.in_heading = tag
            self.heading_text = []
        if tag == "img" and a.get("alt") and self.cur is not None and not self.skip and not self.noindex:
            self.cur["blocks"].append("Figure: " + a["alt"].strip().rstrip(".") + ".")
        if tag in ("td", "th"):
            self.buf.append(" ")

    def handle_endtag(self, tag):
        if self.tag_stack:
            t, ni = self.tag_stack.pop()
            if ni:
                self.noindex -= 1
        if tag in SKIP_TAGS:
            self.skip = max(0, self.skip - 1)
            return
        if tag in BLOCK_TAGS:
            self._flush()
        if self.in_heading == tag:
            if self.cur is not None:
                self.cur["title"] = re.sub(r"\s+", " ", "".join(self.heading_text)).strip()
            self.in_heading = None
        if tag in ("td", "th"):
            self.buf.append(" ; ")

    def handle_data(self, data):
        if self.skip:
            return
        self.buf.append(data)
        if self.in_heading:
            self.heading_text.append(data)

    def close(self):
        self._flush()
        super().close()


def chunks_for(page):
    p = Chunker(page)
    p.feed(page.body)
    p.close()
    out = []
    for sec in p.sections:
        blocks = [b for b in sec["blocks"] if b != sec["title"] + "." and b.rstrip(".") != sec["title"]]
        if not blocks:
            continue
        group, words, n = [], 0, 1

        def emit():
            nonlocal group, words, n
            if group:
                cid = f"{page.slug}-{sec['id']}" + (f"-{n}" if n > 1 else "")
                out.append({
                    "id": cid, "page": page.slug, "pageTitle": page.title,
                    "url": f"{page.url}#{sec['id']}", "title": sec["title"] or page.title,
                    "text": " ".join(group),
                })
                group, words = [], 0
                n += 1

        for b in blocks:
            w = len(b.split())
            if group and words + w > MAX_CHUNK_WORDS:
                emit()
            group.append(b)
            words += w
        emit()
    return out


# --- layout -----------------------------------------------------------------------------------------
def layout(page, pages):
    current = ' aria-current="page"'
    nav = "\n".join(
        f'<li><a href="{p.url}"{current if p is page else ""}>{html.escape(p.nav)}</a></li>'
        for p in pages
    )
    author = f"Author: {html.escape(SITE['author'])} &middot; " if SITE["author"] else ""
    video = f'<a href="{html.escape(SITE["video_url"])}">Project video</a> &middot; ' if SITE["video_url"] else ""
    scripts = "".join(f'<script src="js/{s.strip()}" defer></script>\n' for s in page.script.split(",") if s.strip())
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(page.title)} &ndash; {html.escape(SITE['name'])}</title>
<meta name="description" content="{html.escape(page.desc)}">
<link rel="icon" href="data:,">
<link rel="stylesheet" href="css/style.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-header"><div class="inner">
<a class="brand" href="index.html">{html.escape(SITE['name'])}</a>
<nav aria-label="Main"><ul>
{nav}
</ul></nav>
</div></header>
<main id="main">
{page.body}</main>
<footer class="site-footer">
<p>{author}Project report, {html.escape(SITE['date'])}. Data shown is from tests on a simulated process unless stated otherwise.</p>
<p>{video}The use of AI in this work is documented on the <a href="ai-use.html">AI use</a> page.</p>
</footer>
{scripts}</body>
</html>
"""


def lint(files):
    problems = 0
    for f in files:
        text = f.read_text(encoding="utf-8", errors="ignore")
        visible = re.sub(r"<(script|style)[\s\S]*?</\1>", " ", text)
        visible = re.sub(r"<[^>]+>", " ", visible)
        for official in ("exams and student assignments", "Internet of Things Top 10"):   # titles of cited documents
            visible = visible.replace(official, "")
        for pat, why in FORBIDDEN:
            for m in re.finditer(pat, visible, re.I):
                ctx = visible[max(0, m.start() - 30): m.end() + 30].replace("\n", " ")
                print(f"  CONTENT  {f.name}: {why}: ...{ctx}...")
                problems += 1
        for pat, why in SECRET_PATTERNS:
            for m in re.finditer(pat, text):
                if re.fullmatch(r"[A-Z]{16}|[0-9]{16}", m.group(0)):
                    continue
                print(f"  SECRET?  {f.name}: {why}: {m.group(0)[:20]}...")
                problems += 1
    return problems


def main():
    pages = sorted((Fragment(p) for p in (SRC / "pages").glob("*.html")), key=lambda p: p.order)
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    for sub in ("css", "js", "img"):
        d = SRC / "static" / sub
        if d.exists():
            shutil.copytree(d, OUT / sub)
    nav_pages = [p for p in pages]
    corpus = []
    for p in pages:
        (OUT / p.url).write_text(layout(p, nav_pages), encoding="utf-8")
        if p.slug != "assistant":                  # the assistant page explains itself but is not a source
            corpus.extend(chunks_for(p))
    data = {"built": SITE["date"], "site": SITE["name"], "chunks": corpus}
    (OUT / "js" / "corpus.js").write_text(
        "/* generated by build.py - do not edit */\nwindow.CORPUS = " + json.dumps(data, ensure_ascii=False, indent=1) + ";\n",
        encoding="utf-8")
    (OUT / ".nojekyll").write_text("", encoding="utf-8")
    words = sum(len(c["text"].split()) for c in corpus)
    print(f"built {len(pages)} pages, {len(corpus)} chunks, {words} words -> {OUT}")
    problems = lint([OUT / p.url for p in pages] + [OUT / "js" / "corpus.js"])
    print("content checks:", "OK" if not problems else f"{problems} problem(s), fix before publishing")
    return 1 if problems else 0


if __name__ == "__main__":
    rc = main()
    if "--serve" in sys.argv:
        import http.server
        import socketserver
        import os
        os.chdir(OUT)
        with socketserver.TCPServer(("127.0.0.1", 8765), http.server.SimpleHTTPRequestHandler) as srv:
            print("serving http://localhost:8765 (Ctrl+C to stop)")
            srv.serve_forever()
    sys.exit(rc)
