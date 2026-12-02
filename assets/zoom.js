"use strict";

// 記事の写真をクリックすると、大きい版をページの上に重ねて表示する。
// 写真は build.py が大きい版へのリンク（a.photo-zoom）で囲んでいるので、
// このスクリプトが動かない環境でも、クリックすれば大きい版の画像そのものが開く。
// 拡大できる写真が記事に複数あれば、左右の矢印ボタン・矢印キー・スワイプで前後の写真に移れる。
// 閉じるのは、矢印ボタン以外のどこかをクリックするか Esc キー。

(() => {
  const SWIPE_DISTANCE = 50;   // これ以上（px）横に動かしたらスワイプとみなす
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
    // スマートフォンでは、左右にスワイプして前後の写真に移る（指を左へ動かすと次の写真）
    let swipeStart = null;
    let swiped = false;
    element.addEventListener("touchstart", (event) => {
      // 2本指（拡大縮小）のときと、ピンチで拡大して写真を見回しているときはスワイプとみなさない
      const pinched = window.visualViewport && window.visualViewport.scale > 1.01;
      swipeStart = event.touches.length === 1 && !pinched
        ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
        : null;
    }, { passive: true });
    element.addEventListener("touchend", (event) => {
      if (!swipeStart || event.touches.length) return;
      const dx = event.changedTouches[0].clientX - swipeStart.x;
      const dy = event.changedTouches[0].clientY - swipeStart.y;
      swipeStart = null;
      if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy) * 1.5) return;   // 短い・縦向きの動きは無視
      swiped = true;   // スワイプの後にブラウザが送るクリックで閉じないようにする
      setTimeout(() => { swiped = false; }, 400);
      move(dx < 0 ? 1 : -1);
    });
    element.addEventListener("click", (event) => {
      if (swiped) return;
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
    // 次に開いたとき前の写真が一瞬見えないよう、閉じたら画像を外す。
    // close イベントは閉じた少し後に届くので、その間に開き直していたら外さない。
    element.addEventListener("close", () => {
      if (!element.open) element.querySelector("img").removeAttribute("src");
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
