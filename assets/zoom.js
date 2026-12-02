"use strict";

// 記事の写真をクリックすると、大きい版をページの上に重ねて表示する。
// 写真は build.py が大きい版へのリンク（a.photo-zoom）で囲んでいるので、
// このスクリプトが動かない環境でも、クリックすれば大きい版の画像そのものが開く。
// 閉じるのは、どこかをクリックするか Esc キー。

(() => {
  let dialog = null;

  function createDialog() {
    const element = document.createElement("dialog");
    element.className = "photo-viewer";
    element.setAttribute("aria-label", "拡大した写真");
    element.innerHTML = '<figure><img alt=""><figcaption></figcaption></figure>';
    element.addEventListener("click", () => element.close());
    element.addEventListener("close", () => {
      element.querySelector("img").removeAttribute("src");
    });
    document.body.append(element);
    return element;
  }

  function open(link) {
    dialog = dialog || createDialog();
    const image = dialog.querySelector("img");
    const caption = dialog.querySelector("figcaption");
    const original = link.querySelector("img");
    const figcaption = link.closest("figure")?.querySelector("figcaption");
    image.src = link.href;
    image.alt = original?.alt || "";
    caption.textContent = figcaption ? figcaption.textContent : "";
    caption.hidden = !figcaption;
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
