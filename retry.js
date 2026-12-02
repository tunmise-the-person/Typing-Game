"use strict";

// app.js keeps the active race state in the global lexical binding `R`.
// This listener lets Backspace restart the word containing the current cursor.
document.addEventListener("keydown", e => {
  if (e.key !== "Backspace" || !R || R.done) return;
  if (e.target.matches("textarea,input[type=text],input[type=number],select")) return;

  e.preventDefault();
  const cursor = R.i;
  if (cursor === 0) return;

  // At a word separator, clear the word just completed; otherwise clear the
  // word currently being typed. The cursor itself remains on the first char.
  let start = R.text[cursor] === " " ? cursor - 1 : cursor;
  while (start > 0 && R.text[start - 1] !== " ") start--;
  if (start >= cursor) return;

  for (let i = start; i < cursor; i++) {
    R.spans[i].classList.remove("ok", "err", "cur");
  }
  R.i = start;
  R.spans[start].classList.add("cur");
});
