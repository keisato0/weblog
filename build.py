#!/usr/bin/env python3
"""原稿/*.md からブログの静的HTMLを生成する。

- 記事タイトル: ファイル名（frontmatter に title: があればそちらを優先）
- 日付: git の最初のコミット日時で、編集しても変わらない（未コミットのファイルはファイル更新時刻）
- 出力先: _site/
    _site/index.html                ホーム（記事一覧）
    _site/posts/<記事タイトル>/index.html   各記事
    _site/assets/style.css, zoom.js（写真の拡大表示）
"""

import html
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
from datetime import datetime, timezone, timedelta
from pathlib import Path

import markdown
import xml.etree.ElementTree as etree
from markdown.extensions import Extension
from markdown.treeprocessors import Treeprocessor

BLOG_TITLE = "ウェブログ"
ROOT = Path(__file__).resolve().parent
SRC_DIR = ROOT / "原稿"
OUT_DIR = ROOT / "_site"
ASSETS_DIR = ROOT / "assets"
PRIVATE_DIR_NAME = "非公開"
JST = timezone(timedelta(hours=9))
DATE_FORMAT = "%Y年%-m月%-d日"


def split_frontmatter(text):
    """先頭の --- で囲まれた frontmatter を辞書として取り出す（単純な key: value のみ）。"""
    meta = {}
    if not text.startswith("---"):
        return meta, text
    lines = text.split("\n")
    end = None
    for i, line in enumerate(lines[1:], start=1):
        if line.strip() in ("---", "..."):
            end = i
            break
    if end is None:
        return meta, text
    for line in lines[1:end]:
        if ":" in line:
            key, _, value = line.partition(":")
            meta[key.strip()] = value.strip().strip("\"'")
    return meta, "\n".join(lines[end + 1:]).lstrip("\n")


class LinePerParagraph(Treeprocessor):
    """段落内の改行（<br>）で <p> を分け、1行ずつ別の段落にする。

    原稿は1行の改行で段落を区切っているので、段落間の余白を CSS で付けられるようにする。
    """

    def run(self, root):
        for parent in list(root.iter()):
            for i in reversed(range(len(parent))):
                p = parent[i]
                if p.tag != "p" or p.find("br") is None:
                    continue
                paragraphs = [etree.Element("p")]
                paragraphs[0].text = p.text
                for child in list(p):
                    if child.tag == "br":
                        q = etree.Element("p")
                        q.text = (child.tail or "").lstrip("\n")
                        paragraphs.append(q)
                    else:
                        paragraphs[-1].append(child)
                parent.remove(p)
                for q in reversed(paragraphs):
                    if (q.text or "").strip() or len(q):
                        parent.insert(i, q)


class LinePerParagraphExtension(Extension):
    def extendMarkdown(self, md):
        # インライン処理（nl2br による <br> の生成）の後に実行する
        md.treeprocessors.register(LinePerParagraph(md), "line_per_paragraph", 15)


class SiteRelativeImages(Treeprocessor):
    """vault のルートからの画像パス（assets/...）を、記事ページからの相対パスに直す。

    記事のURLは常に /posts/<タイトル>/ なので、assets へは2階層上がる。
    """

    def run(self, root):
        for image in root.iter("img"):
            src = image.get("src", "")
            if src.startswith("assets/"):
                image.set("src", "../../" + src)


class SiteRelativeImagesExtension(Extension):
    def extendMarkdown(self, md):
        # インライン処理（<img> の生成）の後に実行する
        md.treeprocessors.register(SiteRelativeImages(md), "site_relative_images", 15)


IMAGE_SIZE = re.compile(r"\d+(x\d+)?")


def caption_of(alt):
    """![キャプション](...) の [] の文字。Obsidian の大きさ指定（|300 など）は除く。"""
    text, bar, size = alt.rpartition("|")
    if bar and IMAGE_SIZE.fullmatch(size.strip()):
        alt = text
    alt = alt.strip()
    return "" if IMAGE_SIZE.fullmatch(alt) else alt


class PhotoCaptions(Treeprocessor):
    """段落の中の写真を段落の外に出し、[] に文字があればキャプションを付ける。

    写真の前後の文章はそれぞれ別の段落になる。
    """

    def run(self, root):
        for parent in list(root.iter()):
            for i in reversed(range(len(parent))):
                p = parent[i]
                if p.tag != "p" or p.find("img") is None:
                    continue
                blocks = [etree.Element("p")]
                blocks[0].text = p.text
                for child in list(p):
                    if child.tag != "img":
                        blocks[-1].append(child)
                        continue
                    rest = etree.Element("p")
                    rest.text = child.tail
                    child.tail = None
                    blocks += [self.photo(child), rest]
                parent.remove(p)
                for block in reversed(blocks):
                    if block.tag != "p" or (block.text or "").strip() or len(block):
                        parent.insert(i, block)

    @staticmethod
    def photo(img):
        caption = caption_of(img.get("alt", ""))
        if not caption:
            return img
        figure = etree.Element("figure")
        img.set("alt", "")   # 同じ文字を読み上げソフトが2回読まないよう、説明はキャプションに任せる
        figure.append(img)
        etree.SubElement(figure, "figcaption").text = caption
        return figure


class PhotoCaptionsExtension(Extension):
    def extendMarkdown(self, md):
        # 1行ずつの段落に分けた後に実行する
        md.treeprocessors.register(PhotoCaptions(md), "photo_captions", 14)


class ZoomablePhotos(Treeprocessor):
    """拡大用の大きい版（assets/images/large/ の同じ名前のファイル）がある写真を、
    大きい版へのリンクで囲む。クリックすると assets/zoom.js がページの上に拡大表示する。
    """

    def run(self, root):
        for parent in list(root.iter()):
            for i, image in enumerate(parent):
                if image.tag != "img" or parent.tag == "a":
                    continue
                large = self.large_version(image.get("src", ""))
                if large is None:
                    continue
                link = etree.Element("a", {"class": "photo-zoom", "href": large})
                link.tail, image.tail = image.tail, None
                link.append(image)
                parent[i] = link

    @staticmethod
    def large_version(src):
        prefix = "../../assets/images/"
        if not src.startswith(prefix):
            return None
        name = urllib.parse.unquote(src[len(prefix):])
        if "/" in name or not (ASSETS_DIR / "images" / "large" / name).is_file():
            return None
        return prefix + "large/" + src[len(prefix):]


class ZoomablePhotosExtension(Extension):
    def extendMarkdown(self, md):
        # 写真を段落の外に出し、キャプションを付けた後に実行する
        md.treeprocessors.register(ZoomablePhotos(md), "zoomable_photos", 13)


def git_first_committed_at(path):
    """そのファイルの最初のコミット日時（改名も追跡する）。git 管理外・未コミットなら None。"""
    try:
        commits = subprocess.run(
            ["git", "log", "--follow", "--format=%cI", "--", str(path)],
            cwd=ROOT, capture_output=True, text=True, check=True,
        ).stdout.split()
    except (subprocess.CalledProcessError, FileNotFoundError):
        return None
    if not commits:
        return None
    return datetime.fromisoformat(commits[-1]).astimezone(JST)


def published_at(path, meta):
    """日付: frontmatter の updated: > git の最初のコミット日時 > ファイル更新時刻。"""
    raw = meta.get("updated") or meta.get("date")
    if raw:
        try:
            return datetime.fromisoformat(raw).replace(tzinfo=JST)
        except ValueError:
            print(f"  警告: updated の日付を解釈できません: {raw}", file=sys.stderr)
    return git_first_committed_at(path) or datetime.fromtimestamp(path.stat().st_mtime, JST)


def page(title, body, depth):
    """共通のHTMLの骨格。depth はサイトルートまでの階層数（相対リンク用）。"""
    up = "../" * depth
    return f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<link rel="icon" href="{up}assets/favicon.svg" type="image/svg+xml">
<link rel="icon" href="{up}assets/favicon.png" type="image/png" sizes="64x64">
<link rel="stylesheet" href="{up}assets/style.css">
<script src="{up}assets/zoom.js" defer></script>
</head>
<body>
<header class="site-header">
  <a class="site-title" href="{up}">{html.escape(BLOG_TITLE)}</a>
</header>
<main>
{body}
</main>
</body>
</html>
"""


def build():
    if not SRC_DIR.is_dir():
        sys.exit(f"原稿ディレクトリが見つかりません: {SRC_DIR}")

    posts = []
    for path in sorted(SRC_DIR.rglob("*.md")):
        if PRIVATE_DIR_NAME in path.relative_to(SRC_DIR).parts[:-1]:
            continue
        text = path.read_text(encoding="utf-8")
        meta, body_md = split_frontmatter(text)
        title = meta.get("title") or path.stem
        posts.append({
            "title": title,
            "published": published_at(path, meta),
            # Obsidian と同じく1行の改行で行を分け、各行を1つの段落として出力する
            "body": markdown.markdown(
                body_md,
                extensions=[
                    "extra", "sane_lists", "nl2br",
                    LinePerParagraphExtension(), SiteRelativeImagesExtension(),
                    PhotoCaptionsExtension(), ZoomablePhotosExtension(),
                ],
            ),
        })

    posts.sort(key=lambda p: p["published"], reverse=True)

    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True)
    shutil.copytree(ASSETS_DIR, OUT_DIR / "assets")

    rows = []
    for post in posts:
        href = "posts/" + urllib.parse.quote(post["title"]) + "/"
        date = post["published"].strftime(DATE_FORMAT)
        rows.append(
            f'  <li class="post-row">\n'
            f'    <a class="post-link" href="{href}">{html.escape(post["title"])}</a>\n'
            f'    <time class="post-date" datetime="{post["published"].isoformat()}">{date}</time>\n'
            f'  </li>'
        )
    index_body = '<ul class="post-list">\n' + "\n".join(rows) + "\n</ul>"
    (OUT_DIR / "index.html").write_text(page(BLOG_TITLE, index_body, 0), encoding="utf-8")

    for post in posts:
        date = post["published"].strftime(DATE_FORMAT)
        body = (
            f'<article class="post">\n'
            f'  <h1 class="post-title">{html.escape(post["title"])}</h1>\n'
            f'  <time class="post-date" datetime="{post["published"].isoformat()}">{date}</time>\n'
            f'  <div class="post-body">\n{post["body"]}\n  </div>\n'
            f'</article>'
        )
        out = OUT_DIR / "posts" / post["title"] / "index.html"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(page(f'{post["title"]} - {BLOG_TITLE}', body, 2), encoding="utf-8")

    print(f"{len(posts)} 件の記事を {OUT_DIR} に生成しました")
    for post in posts:
        print(f"  - {post['title']} ({post['published'].strftime('%Y-%m-%d')})")


if __name__ == "__main__":
    build()
