// src/content/clickShot.ts
// While a flow video is being recorded with "screenshot every click" on, this
// tells the background each time the tester presses the mouse on the page. The
// background takes the picture (only it may: chrome.tabs.captureVisibleTab), so
// all this sends is where and what: no page content beyond the clicked
// element's name (shared/clickLabel.ts), and never what was typed.
//
// It is put on pages by background/clickShots.ts, only for the length of a
// recording, and stops itself when the background says nothing is recording.
// Top frame only: a click inside an iframe is not seen from here.
import { describeClick } from "../shared/clickLabel";
import type { ClickShotInput } from "../shared/messages";

type Marked = typeof window & { __sd4uClickShot?: () => void };

(() => {
  const page = window as Marked;
  // Once per page: a script that was registered and also injected runs twice.
  if (page.__sd4uClickShot) return;

  // A second press this soon is a double-click: one step, not two.
  const DOUBLE_CLICK_MS = 350;
  let last = 0;

  const stop = () => {
    document.removeEventListener("mousedown", onMouseDown, true);
    delete page.__sd4uClickShot;
  };

  function onMouseDown(ev: MouseEvent): void {
    // The primary button, pressed by a person: not a script's click().
    if (ev.button !== 0 || !ev.isTrusted) return;
    const now = Date.now();
    if (now - last < DOUBLE_CLICK_MS) return;
    last = now;

    const click: ClickShotInput = {
      t: now,
      x: ev.clientX,
      y: ev.clientY,
      vw: window.innerWidth,
      vh: window.innerHeight,
      label: describeClick(ev.target instanceof Element ? ev.target : null),
      url: location.href,
      title: document.title.slice(0, 200),
    };
    try {
      chrome.runtime.sendMessage({ type: "clickshot:click", click }).then(
        (reply: { active?: boolean } | undefined) => {
          if (reply && reply.active === false) stop();
        },
        stop // the extension was reloaded or updated: this copy is orphaned
      );
    } catch {
      stop();
    }
  }

  page.__sd4uClickShot = stop;
  // Capture phase, on the press: before the page reacts to the click, so the
  // picture shows what the tester saw when they pressed.
  document.addEventListener("mousedown", onMouseDown, true);
})();
