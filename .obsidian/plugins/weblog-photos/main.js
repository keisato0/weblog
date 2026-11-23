"use strict";

// Google フォトで選んだ写真を取り込み、編集中の原稿のカーソル位置に挿入する。
// 写真の取り込みそのものは vault のルートにある import_photos.py が行う。

const { MarkdownView, Notice, Plugin } = require("obsidian");
const { spawn } = require("child_process");
const { clipboard } = require("electron");
const fs = require("fs");
const path = require("path");

const LABEL = "Google フォトから写真を挿入";
// Obsidian から起動すると PATH に Homebrew が含まれないので、場所を直接探す
const PYTHON_CANDIDATES = [
  "/opt/homebrew/bin/python3",
  "/usr/local/bin/python3",
  "/usr/bin/python3",
];

// ![キャプション](...) の [] の文字。公開サイトの build.py の caption_of と同じ規則にする。
// Obsidian は [] が空のとき代わりにファイル名を入れるので、それはキャプションとみなさない。
const IMAGE_SIZE = /^\d+(x\d+)?$/;

function captionOf(alt, src) {
  let text = (alt || "").trim();
  const bar = text.lastIndexOf("|");
  if (bar !== -1 && IMAGE_SIZE.test(text.slice(bar + 1).trim())) text = text.slice(0, bar).trim();
  if (IMAGE_SIZE.test(text)) return "";
  let name = (src || "").split(/[?#]/)[0].split("/").pop();
  try {
    name = decodeURIComponent(name);
  } catch (e) {
    // そのままの名前で比べる
  }
  if (text === name || text === name.replace(/\.[^.]*$/, "")) return "";
  return text;
}

// 選択範囲（またはカーソル）のある行で、その位置の写真の記法を探し、
// キャプションの末尾にカーソルを置く。大きさ指定（|300 など）があればその手前に置く。
function placeCursorInCaption(editor) {
  const from = editor.getCursor("from");
  const line = editor.getLine(from.line);
  const pattern = /!\[([^\]]*)\]\([^)]*\)/g;
  let match;
  while ((match = pattern.exec(line))) {
    if (match.index + match[0].length < from.ch) continue;
    let caption = match[1];
    const bar = caption.lastIndexOf("|");
    if (bar !== -1 && IMAGE_SIZE.test(caption.slice(bar + 1).trim())) caption = caption.slice(0, bar);
    editor.setCursor({ line: from.line, ch: match.index + 2 + caption.length });
    editor.focus();
    return;
  }
}

function errorMessage(stderr) {
  const marker = stderr.lastIndexOf("エラー:");
  if (marker !== -1) return stderr.slice(marker).trim();
  const lines = stderr.trim().split("\n");
  return lines[lines.length - 1] || "写真を取り込めませんでした。";
}

module.exports = class WeblogPhotosPlugin extends Plugin {
  onload() {
    this.job = null;
    this.addRibbonIcon("image-plus", LABEL, () => this.toggle());
    this.addCommand({
      id: "insert-photos",
      name: LABEL,
      callback: () => this.toggle(),
    });
    this.showCaptionsWhileEditing();
    this.showCaptionsInReadingView();
    this.moveCursorToCaptionOnEdit();
  }

  onunload() {
    this.cancel();
    if (this.captionObserver) this.captionObserver.disconnect();
    document.querySelectorAll(".image-embed[data-caption]").forEach((el) => el.removeAttribute("data-caption"));
    document.querySelectorAll(".weblog-caption").forEach((el) => el.remove());
  }

  // 編集画面の写真は Obsidian が描き直すたびに作り直されるので、変化を見張って
  // 写真の枠に data-caption を付ける。文字そのものは CSS スニペット（spacing.css）が表示する。
  showCaptionsWhileEditing() {
    let scheduled = false;
    const mark = () => {
      scheduled = false;
      // 本文の中の写真だけ。「コード」ボタンで浮かぶプレビューには付けない
      document.querySelectorAll(".markdown-source-view .cm-content .image-embed").forEach((embed) => {
        const img = embed.querySelector("img");
        const caption = img ? captionOf(img.getAttribute("alt"), img.getAttribute("src")) : "";
        if (caption) {
          if (embed.getAttribute("data-caption") !== caption) embed.setAttribute("data-caption", caption);
        } else if (embed.hasAttribute("data-caption")) {
          embed.removeAttribute("data-caption");
        }
      });
    };
    this.captionObserver = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(mark);
    });
    this.captionObserver.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["alt", "src"],
    });
    this.app.workspace.onLayoutReady(mark);
  }

  // 写真の「コード」ボタンを押したら、Obsidian が選択する記法全体ではなく、
  // キャプションの末尾（] の直前）にカーソルを置く。
  // ボタンを押すと Obsidian はすぐに写真を記法の文字に置き換えてボタンも消すので、
  // 押されたことは Obsidian より先に（capture で）検知し、Obsidian の処理の後で動かす。
  moveCursorToCaptionOnEdit() {
    this.registerDomEvent(
      document,
      "click",
      (event) => {
        const target = event.target;
        const button = target instanceof Element ? target.closest(".edit-block-button") : null;
        if (!button || !button.closest(".markdown-source-view .cm-content .image-embed")) return;
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || !view.containerEl.contains(button)) return;
        window.setTimeout(() => placeCursorInCaption(view.editor), 0);
      },
      { capture: true }
    );
  }

  // 閲覧モードでは、写真の直後にキャプションの文字を置く
  showCaptionsInReadingView() {
    this.registerMarkdownPostProcessor((el) => {
      el.querySelectorAll("img").forEach((img) => {
        const caption = captionOf(img.getAttribute("alt"), img.getAttribute("src"));
        const next = img.nextElementSibling;
        if (!caption || (next && next.classList.contains("weblog-caption"))) return;
        const label = document.createElement("span");
        label.className = "weblog-caption";
        label.textContent = caption;
        img.insertAdjacentElement("afterend", label);
      });
    });
  }

  toggle() {
    if (this.job) {
      this.cancel();
      new Notice("写真の取り込みを中止しました。");
    } else {
      this.start();
    }
  }

  cancel() {
    if (!this.job) return;
    this.job.cancelled = true;
    // SIGINT なら import_photos.py が Google 側のセッションを片付けてから終わる
    this.job.child.kill("SIGINT");
  }

  editingView() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    return view && view.getMode() === "source" ? view : null;
  }

  start() {
    const view = this.editingView();
    if (!view) {
      new Notice("原稿を編集モードで開いてから押してください。");
      return;
    }
    const python = PYTHON_CANDIDATES.find((candidate) => fs.existsSync(candidate));
    if (!python) {
      new Notice("Python 3 が見つかりません。", 10000);
      return;
    }

    const root = this.app.vault.adapter.getBasePath();
    const child = spawn(python, [path.join(root, "import_photos.py"), "--stdout"], {
      cwd: root,
      env: { ...process.env, PYTHONUTF8: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const notice = new Notice("ブラウザで写真を選んでください。もう一度ボタンを押すと中止します。", 0);
    const job = { child, file: view.file, cancelled: false };
    this.job = job;

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));

    let finished = false;
    const finish = (code, spawnError) => {
      if (finished) return;
      finished = true;
      this.job = null;
      notice.hide();
      if (job.cancelled) return;
      if (spawnError) {
        new Notice(`取り込みを開始できませんでした: ${spawnError.message}`, 10000);
        return;
      }
      const markdown = stdout.trim();
      if (markdown) this.insert(job.file, markdown);
      if (code !== 0) {
        new Notice(markdown ? "一部の写真を取り込めませんでした。" : errorMessage(stderr), 10000);
      } else if (!markdown) {
        new Notice("取り込める写真はありませんでした。");
      }
    };
    child.on("error", (error) => finish(null, error));
    child.on("close", (code) => finish(code, null));
  }

  insert(file, markdown) {
    const view = this.editingView();
    if (!view || view.file !== file) {
      clipboard.writeText(markdown);
      new Notice("別の画面に移動していたため、クリップボードに入れました。原稿に貼り付けてください。", 10000);
      return;
    }
    const editor = view.editor;
    const cursor = editor.getCursor("to");
    const line = editor.getLine(cursor.line);
    const before = cursor.ch > 0 ? "\n" : "";
    const after = cursor.ch < line.length ? "\n" : "";
    editor.setCursor(cursor);
    const start = editor.posToOffset(cursor);
    const text = before + markdown + after;
    editor.replaceSelection(text);
    // すぐキャプションを書けるよう、最初の写真の [] の中にカーソルを置く
    const bracket = text.indexOf("![](");
    if (bracket !== -1) editor.setCursor(editor.offsetToPos(start + bracket + 2));
  }
};
