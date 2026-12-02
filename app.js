"use strict";
const $ = s => document.querySelector(s);

/* ---------- storage (browser only) ---------- */
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
let phr = store.get("phrases", {});   // phrase -> weight (mistake count)
let wrd = store.get("words", {});     // word -> weight
let hist = store.get("history", []);  // {m, wpm, acc}

/* ---------- texts (all original) ---------- */
const GENERAL = [
  "It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness, it was the epoch of belief, it was the epoch of incredulity.",
  "Call me Ishmael. Some years ago, never mind how long precisely, having little or no money in my purse, I thought I would sail about a little and see the watery part of the world.",
  "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.",
  "Accuracy builds the habit and speed follows once the habit is steady. Short sessions every day work better than one long session each week.",
  "The river bent twice before it reached the town, and each bend slowed the water until the whole valley seemed to hold its breath at dusk.",
  "A good plan written down today is worth more than a perfect plan kept in your head, because only the written one can be checked and improved."
];
const MEDICAL = [
  "The sinoatrial node sets the heart rate by generating spontaneous action potentials. The impulse spreads across the atria, pauses at the atrioventricular node, and then travels down the bundle of His to the ventricles.",
  "Necrotizing enterocolitis is a serious intestinal disease of premature infants. It causes inflammation and necrosis of the bowel wall, and management ranges from bowel rest and antibiotics to surgical resection.",
  "Acute appendicitis typically begins with periumbilical pain that migrates to the right iliac fossa. Rebound tenderness, fever, and leukocytosis support the diagnosis, and appendectomy remains the definitive treatment.",
  "Hypovolemic shock results from loss of intravascular volume. Tachycardia, hypotension, cool extremities, and oliguria are common findings, and initial management is rapid fluid resuscitation and control of the source of bleeding.",
  "Glomerulonephritis presents with hematuria, proteinuria, hypertension, and edema. Poststreptococcal disease follows a throat or skin infection by one to three weeks and usually resolves with supportive care.",
  "Insulin binds its receptor on skeletal muscle and adipose tissue, which promotes translocation of GLUT4 to the cell surface. This increases glucose uptake and lowers plasma glucose after a meal.",
  "Bacterial meningitis classically presents with fever, headache, neck stiffness, and altered consciousness. Lumbar puncture shows raised neutrophils, high protein, and low glucose in the cerebrospinal fluid.",
  "A strangulated hernia compromises the blood supply to its contents. The bowel can become ischemic and necrotic, so the patient needs urgent surgical repair.",
  "Gram staining separates bacteria into two groups based on cell wall structure. Gram-positive organisms retain crystal violet and appear purple, while gram-negative organisms take up the safranin counterstain and appear pink."
];

const MODES = {
  general: "Race", medical: "Medical", custom: "Custom text",
  repeat: "Repeat phrases", hard: "Hard words"
};
let mode = "general", R = null, raf = 0, redirectTimer = 0, startToken = 0;

/* ---------- helpers ---------- */
const norm = w => w.toLowerCase().replace(/[^a-z0-9'-]/g, "");
const clean = t => t.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, " ").trim();
const save = () => { store.set("phrases", phr); store.set("words", wrd); store.set("history", hist.slice(-100)); };

function pickText(list, n) {
  const pool = list.slice(), out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  return out.join(" ");
}
// Weighted draw with replacement: items missed more often come up more often.
function weighted(obj, n) {
  const keys = Object.keys(obj), out = [];
  if (!keys.length) return out;
  for (let i = 0; i < n; i++) {
    let r = Math.random() * keys.reduce((a, k) => a + obj[k], 0);
    for (const k of keys) { r -= obj[k]; if (r <= 0) { out.push(k); break; } }
  }
  return out;
}
// Build a drill text from items, repeating each `reps` times, and map each char to its item.
function drill(items, reps) {
  const tokens = items.flatMap(x => Array(reps).fill(x)), segs = [];
  let pos = 0;
  tokens.forEach(t => { for (let j = 0; j <= t.length; j++) segs[pos + j] = t; pos += t.length + 1; });
  return { text: tokens.join(" "), segs };
}

/* ---------- online texts (Wikipedia, CC BY-SA) ---------- */
const WIKI = "https://en.wikipedia.org/w/api.php";
// [template, max random offset]. Medical mode samples articles that carry these infoboxes.
const MED_SETS = [["Infobox medical condition", 3000], ["Infobox medical condition", 3000], ["Infobox medical intervention", 600]];

function tidy(t, n) {
  t = t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2013\u2014\u2212]/g, "-")
       .replace(/\([^)]*\)/g, "").replace(/\[[^\]]*\]/g, "").replace(/[^\x20-\x7e\n]/g, " ");
  t = clean(t).replace(/\s+([,.;:])/g, "$1").replace(/,\s*,/g, ",");
  const sents = (t.match(/[^.!?]+[.!?]+(?=\s|$)/g) || []).map(x => x.trim());
  let out = "";
  for (const s of sents.slice(0, n * 2)) {
    if ((out + " " + s).length > 650) break;
    out += (out ? " " : "") + s;
  }
  return out;
}

async function wikiText(kind, len) {
  for (let tries = 0; tries < 4; tries++) {
    const q = { action: "query", format: "json", origin: "*", prop: "extracts", exintro: "1", explaintext: "1", redirects: "1" };
    if (kind === "medical") {
      const [tpl, max] = MED_SETS[Math.floor(Math.random() * MED_SETS.length)];
      Object.assign(q, { generator: "search", gsrsearch: `hastemplate:"${tpl}"`, gsrnamespace: "0", gsrlimit: "1", gsroffset: String(Math.floor(Math.random() * max)) });
    } else {
      Object.assign(q, { generator: "random", grnnamespace: "0", grnlimit: "1" });
    }
    const r = await fetch(`${WIKI}?${new URLSearchParams(q)}`);
    if (!r.ok) throw new Error("http " + r.status);
    const j = await r.json(), pages = j.query && j.query.pages;
    if (!pages) continue;
    const pg = Object.values(pages)[0], text = tidy(pg.extract || "", len);
    if (text.length >= 80) return { text, title: pg.title };
  }
  return null;
}

/* ---------- modes UI ---------- */
function buildNav() {
  const nav = $("#modes");
  nav.innerHTML = "";
  for (const k in MODES) {
    const b = document.createElement("button");
    b.textContent = MODES[k];
    b.setAttribute("aria-current", k === mode);
    b.onclick = () => setMode(k);
    nav.appendChild(b);
  }
}
function setMode(k) {
  mode = k;
  clearTimeout(redirectTimer); cancelAnimationFrame(raf); R = null;
  buildNav();
  $("#race").hidden = true; $("#result").hidden = true; $("#msg").textContent = "";
  $("#customWrap").hidden = k !== "custom";
  $("#hardWrap").hidden = k !== "hard";
  startToken++;
  $("#lenWrap").hidden = !(k === "general" || k === "medical");
  $("#netWrap").hidden = !(k === "general" || k === "medical");
  $("#ghost").disabled = k === "hard";
  $("#start").textContent = k === "repeat" || k === "hard" ? "Start drill" : "Start race";
}

/* ---------- race ---------- */
async function start() {
  clearTimeout(redirectTimer); cancelAnimationFrame(raf);
  const token = ++startToken;
  R = null;
  if (document.activeElement) document.activeElement.blur();
  $("#msg").textContent = "";
  const len = +$("#len").value;
  let text, segs = null, items = null, source = "";

  if (mode === "general" || mode === "medical") {
    let got = null;
    if ($("#net").checked) {
      $("#msg").textContent = "Loading text from Wikipedia...";
      try { got = await wikiText(mode, len); } catch {}
      if (token !== startToken) return;
      $("#msg").textContent = got ? "" : "Could not load online text. Using the built-in texts.";
    }
    if (got) { text = got.text; source = got.title; }
    else text = pickText(mode === "general" ? GENERAL : MEDICAL, len);
  } else if (mode === "custom") {
    text = clean($("#custom").value);
    if (text.length < 10) return fail("Paste at least a sentence of text first.");
  } else if (mode === "repeat") {
    items = weighted(phr, 10);
    if (!items.length) return fail("No flagged phrases yet. Finish a race and your mistakes will show up here.");
    ({ text, segs } = drill(items, 1));
  } else {
    items = weighted(wrd, 8);
    if (!items.length) return fail("No hard words yet. Add one above, or make mistakes in a race.");
    ({ text, segs } = drill(items, 3));
  }
  text = clean(text);

  const wi = []; let w = -1, prev = " ";
  for (let i = 0; i < text.length; i++) { if (text[i] !== " " && prev === " ") w++; wi[i] = w; prev = text[i]; }
  const ghostOn = $("#ghost").checked && mode !== "hard";
  const wpm = Math.max(10, +$("#wpm").value || 90);

  R = { text, segs, items, wi, ws: text.split(" ").map(norm), i: 0, t0: 0, keys: 0, bad: 0,
        miss: {}, missW: {}, done: false, ghostOn, wpm, gi: -1, source };

  const box = $("#text"); box.textContent = "";
  for (const c of text) { const s = document.createElement("span"); s.textContent = c; box.appendChild(s); }
  R.spans = box.children;
  R.spans[0].className = "cur";
  $("#ghostRow").hidden = !ghostOn;
  $("#youBar").style.width = "0"; $("#ghostBar").style.width = "0";
  $("#live").textContent = (source ? `Source: Wikipedia, ${source}. ` : "") +
    (ghostOn ? `Pace ${wpm} WPM. Start typing to begin.` : "Start typing to begin.");
  $("#race").hidden = false; $("#result").hidden = true;
}
function fail(m) { $("#msg").textContent = m; $("#race").hidden = true; }

function logMiss(i) {
  const w = R.wi[i], word = R.ws[w];
  if (!word) return;
  const key = R.segs ? R.segs[i] : (w > 0 && R.ws[w - 1] ? R.ws[w - 1] + " " : "") + word;
  R.miss[key] = (R.miss[key] || 0) + 1;
  if (!R.segs) R.missW[word] = (R.missW[word] || 0) + 1;
}

document.addEventListener("keydown", e => {
  if (e.key === "Enter" && !$("#result").hidden && !e.target.matches("button,input,textarea,select")) { start(); return; }
  if (!R || R.done || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
  if (e.target.matches("textarea,input[type=text],input[type=number],select")) return;
  e.preventDefault();
  if (!R.t0) { R.t0 = performance.now(); tick(); }
  R.keys++;
  const cur = R.spans[R.i];
  if (e.key === R.text[R.i]) {
    cur.className = "ok"; R.i++;
    if (R.i >= R.text.length) return finish();
    R.spans[R.i].className = "cur" + (R.spans[R.i].className.includes("gh") ? " gh" : "");
  } else {
    R.bad++; logMiss(R.i);
    cur.classList.add("err");
    setTimeout(() => cur.classList.remove("err"), 150);
  }
});

function tick() {
  if (!R || R.done) return;
  const sec = (performance.now() - R.t0) / 1000, n = R.text.length;
  const you = sec > 0.5 ? (R.i / 5) / (sec / 60) : 0;
  let line = `You ${Math.round(you)} WPM`;
  if (R.ghostOn) {
    const g = Math.min(n - 1, Math.floor(sec * R.wpm * 5 / 60));
    if (g !== R.gi) {
      if (R.gi >= 0) R.spans[R.gi].classList.remove("gh");
      R.spans[g].classList.add("gh"); R.gi = g;
    }
    $("#ghostBar").style.width = (Math.min(1, sec * R.wpm * 5 / 60 / n) * 100) + "%";
    line += `. Pace ${R.wpm} WPM`;
  }
  $("#youBar").style.width = (R.i / n * 100) + "%";
  $("#live").textContent = line;
  raf = requestAnimationFrame(tick);
}

function finish() {
  R.done = true; cancelAnimationFrame(raf);
  const n = R.text.length, sec = (performance.now() - R.t0) / 1000;
  const wpm = (n / 5) / (sec / 60), acc = (R.keys - R.bad) / R.keys * 100;
  const ghostSec = (n / 5) / R.wpm * 60, totalMiss = Object.values(R.miss).reduce((a, b) => a + b, 0);
  $("#youBar").style.width = "100%";
  hist.push({ m: mode, wpm: Math.round(wpm), acc: Math.round(acc) });

  let title, body = `${wpm.toFixed(1)} WPM, ${acc.toFixed(1)}% accuracy, ${sec.toFixed(1)} s. `;
  if (R.ghostOn) {
    const d = Math.abs(ghostSec - sec).toFixed(1);
    title = sec <= ghostSec ? "You beat the pace" : "The pace finished first";
    body += sec <= ghostSec ? `You finished ${d} s ahead of ${R.wpm} WPM.` : `You finished ${d} s behind ${R.wpm} WPM.`;
  } else title = "Finished";
  if (R.source) body += ` Source: Wikipedia, ${R.source}.`;

  if (mode === "repeat" || mode === "hard") {
    const store = mode === "repeat" ? phr : wrd;
    let cleared = 0, kept = 0;
    for (const it of new Set(R.items)) {
      const n2 = R.miss[it] || 0;
      if (n2 <= 2) { delete store[it]; cleared++; }
      else { store[it] = (store[it] || 0) + n2; kept++; }
    }
    body += ` Cleared ${cleared}. Still to practise: ${kept}.`;
    $("#again").textContent = "Next drill";
  } else {
    for (const k in R.miss) phr[k] = (phr[k] || 0) + R.miss[k];
    for (const k in R.missW) wrd[k] = (wrd[k] || 0) + R.missW[k];
    $("#again").textContent = "Next race";
  }
  save(); renderStats();

  $("#resTitle").textContent = title; $("#resBody").textContent = body;
  $("#result").hidden = false;
  const rd = $("#redirect");
  rd.hidden = true;
  if (totalMiss && mode !== "repeat" && mode !== "hard") {
    rd.hidden = false;
    $("#redirectText").textContent = `${totalMiss} mistake${totalMiss > 1 ? "s" : ""} saved. Moving to Repeat phrases in 5 seconds.`;
    redirectTimer = setTimeout(() => { setMode("repeat"); start(); }, 5000);
  }
}

/* ---------- stats ---------- */
function renderStats() {
  const h = hist.slice(-10), avg = h.length ? Math.round(h.reduce((a, r) => a + r.wpm, 0) / h.length) : 0;
  const best = hist.reduce((a, r) => Math.max(a, r.wpm), 0);
  $("#summary").textContent = hist.length ? `${hist.length} races. Best ${best} WPM. Average of last ${h.length}: ${avg} WPM.` : "No races yet.";
  const list = (id, obj) => {
    const ul = $(id); ul.innerHTML = "";
    const rows = Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, 10);
    if (!rows.length) { ul.innerHTML = "<li>None yet</li>"; return; }
    rows.forEach(([k, v]) => { const li = document.createElement("li"); li.append(k); const s = document.createElement("span"); s.textContent = v; li.append(s); ul.appendChild(li); });
  };
  list("#phraseList", phr); list("#wordList", wrd);
}

/* ---------- wiring ---------- */
$("#start").onclick = start;
$("#again").onclick = start;
$("#stay").onclick = () => { clearTimeout(redirectTimer); $("#redirect").hidden = true; };
$("#addWord").onclick = () => {
  const w = norm($("#newWord").value);
  if (!w) return;
  wrd[w] = (wrd[w] || 0) + 1; save(); renderStats(); $("#newWord").value = "";
};
$("#newWord").addEventListener("keydown", e => { if (e.key === "Enter") $("#addWord").click(); });
buildNav(); setMode("general"); renderStats();
