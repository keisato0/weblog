"use strict";

// 記事の写真をクリックすると、大きい版をページの上に重ねて表示する。
// 写真は build.py が大きい版へのリンク（a.photo-zoom）で囲んでいるので、
// このスクリプトが動かない環境でも、クリックすれば大きい版の画像そのものが開く。
// 拡大できる写真が記事に複数あれば、左右の矢印ボタンか矢印キーで前後の写真に移れる。
// 閉じるのは、矢印ボタン以外のどこかをクリックするか Esc キー。

(() => {
  let dialog = null;
  let links = [];
  let current = 0;

  function createDialog() {
    const element = document.createElement("dialog");
    element.className = "photo-viewer";
    element.setAttribute("aria-label", "拡大した写真");
    element.innerHTML =
      '<figure><img alt=""><figcaption></figcaption></figure>' +
      '<button type="button" class="photo-viewer-nav photo-viewer-prev" aria-label="前の写真">‹</button>' +
      '<button type="button" class="photo-viewer-nav photo-viewer-next" aria-label="次の写真">›</button>';
    element.addEventListener("click", (event) => {
      const button = event.target.closest(".photo-viewer-nav");
      if (!button) {
        element.close();
        return;
      }
      move(button.classList.contains("photo-viewer-prev") ? -1 : 1);
    });
    // 端で隠したボタンにフォーカスがあると、キーがダイアログに届かないので、ページ全体で受け取る
    document.addEventListener("keydown", (event) => {
      if (!element.open) return;
      if (event.key === "ArrowLeft") move(-1);
      else if (event.key === "ArrowRight") move(1);
      else return;
      event.preventDefault();
    });
    element.addEventListener("close", () => {
      element.querySelector("img").removeAttribute("src");
    });
    document.body.append(element);
    return element;
  }

  function show(index) {
    current = index;
    const link = links[index];
    const image = dialog.querySelector("img");
    const caption = dialog.querySelector("figcaption");
    const original = link.querySelector("img");
    const figcaption = link.closest("figure")?.querySelector("figcaption");
    image.src = link.href;
    image.alt = original?.alt || "";
    caption.textContent = figcaption ? figcaption.textContent : "";
    caption.hidden = !figcaption;
    // 最初の写真では「前」、最後の写真では「次」のボタンを隠す（端で折り返さない）
    dialog.querySelector(".photo-viewer-prev").hidden = index === 0;
    dialog.querySelector(".photo-viewer-next").hidden = index === links.length - 1;
  }

  function move(step) {
    const index = current + step;
    if (index >= 0 && index < links.length) show(index);
  }

  function open(link) {
    dialog = dialog || createDialog();
    links = Array.from(document.querySelectorAll("a.photo-zoom"));
    show(links.indexOf(link));
    dialog.showModal();
  }

  document.addEventListener("click", (event) => {
    const link = event.target.closest("a.photo-zoom");
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (typeof HTMLDialogElement !== "function") return;   // 古いブラウザでは画像そのものを開く
    event.preventDefault();
    open(link);
  });
})();
