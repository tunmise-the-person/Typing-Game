"use strict";

// Capture keystrokes before the legacy handler so an incorrect character can
// hold the cursor in place until the player explicitly removes the mistake.
document.addEventListener("keydown", e => {
  if (!R || R.done) return;

  // Clipboard insertion is never a source of race progress. Real key events
  // are required; synthetic events and IME/predictive composition are ignored.
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  if (!e.isTrusted || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.matches("textarea,input,select,button")) return;

  if (e.key === "Backspace") {
    if (!R.error) return; // Keep the existing whole-word Backspace behavior.
    e.preventDefault();
    R.error = false;
    R.spans[R.i].classList.remove("err");
    e.stopImmediatePropagation();
    return;
  }

  if (e.key.length !== 1) return;
  e.preventDefault();
  e.stopImmediatePropagation();

  // Do not accept another key until the visible incorrect character is cleared.
  if (R.error) return;

  if (!R.t0) {
    R.t0 = performance.now();
    tick();
  }
  R.keys++;

  const cur = R.spans[R.i];
  if (e.key !== R.text[R.i]) {
    R.bad++;
    logMiss(R.i);
    R.error = true;
    cur.classList.add("err");
    return;
  }

  cur.classList.remove("err");
  cur.classList.add("ok");
  R.i++;
  if (R.i >= R.text.length) {
    finish();
    return;
  }
  R.spans[R.i].className = "cur" + (R.spans[R.i].classList.contains("gh") ? " gh" : "");
}, true);

// The race has no editable typing field, but also reject clipboard and drop
// events over the race area so pasted text can never be treated as input.
for (const type of ["paste", "drop"]) {
  document.addEventListener(type, e => {
    if (!R || R.done || !$("#race").contains(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
