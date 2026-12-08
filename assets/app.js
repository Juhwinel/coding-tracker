/* Coding Tracker website.
 * Reads problems.json (and each problem's notes.md / solution file).
 * With a GitHub token in Settings, it writes changes straight to the repo as commits,
 * in the same file format the terminal tool (tracker.py) uses.
 */
"use strict";

// ---------------------------------------------------------------- constants

const DIFFICULTIES = ["easy", "medium", "hard", "none"];
const STATUSES = ["solved", "partial", "unsolved"];
const FLAGS = {
  solo: "Solved with no help",
  hint: "Needed a hint",
  solution: "Looked at the solution",
  revisit: "Redo this later",
  timeout: "Went over my time limit",
  debugged: "Spent a long time debugging",
  optimal: "Got the optimal solution",
};
const RATINGS = { 1: "Trivial", 2: "Easy for me", 3: "Had to think", 4: "Struggled", 5: "Couldn't do it" };
const LANGUAGES = [
  ["cpp", "C++"], ["python", "Python"], ["java", "Java"], ["c", "C"], ["javascript", "JavaScript"],
  ["typescript", "TypeScript"], ["sql", "SQL"], ["go", "Go"], ["rust", "Rust"], ["csharp", "C#"],
  ["kotlin", "Kotlin"], ["swift", "Swift"], ["asm", "Assembly"], ["other", "Other"],
];
const EXT = {
  cpp: "cpp", "c++": "cpp", c: "c", python: "py", py: "py", java: "java", javascript: "js", js: "js",
  typescript: "ts", ts: "ts", go: "go", rust: "rs", sql: "sql", asm: "s", assembly: "s",
  csharp: "cs", "c#": "cs", kotlin: "kt", swift: "swift",
};
const HLJS = { cpp: "cpp", c: "c", py: "python", java: "java", js: "javascript", ts: "typescript",
  go: "go", rs: "rust", sql: "sql", cs: "csharp", kt: "kotlin", swift: "swift" };
const LIST_KEYS = new Set(["flags", "topics"]);
const INT_KEYS = new Set(["rating", "time_minutes", "attempts"]);
const KEY_ORDER = ["title", "platform", "number", "link", "difficulty", "rating", "flags",
  "status", "topics", "language", "time_minutes", "attempts", "date", "first_date"];
const LOG_HEADER = "| Date | Time | Felt | Flags | Status | Notes |\n| --- | --- | --- | --- | --- | --- |";

// ---------------------------------------------------------------- pure helpers (shared with tests)

const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local time

function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "problem";
}

function problemId(platform, number, title) {
  const folder = /^\d+$/.test(String(number).trim())
    ? String(parseInt(number, 10)).padStart(4, "0") + "-" + slugify(title)
    : slugify(title);
  return slugify(platform || "other") + "/" + folder;
}

function extFor(language) { return EXT[String(language).toLowerCase()] || "txt"; }

function parseFrontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"));
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (let line of m[1].split("\n")) {
    line = line.split(" #")[0].replace(/\s+$/, "");
    const i = line.indexOf(":");
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if (LIST_KEYS.has(key)) val = val.replace(/^\[|\]$/g, "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
    else if (INT_KEYS.has(key)) val = /^-?\d+$/.test(val) ? parseInt(val, 10) : 0;
    meta[key] = val;
  }
  return { meta, body: m[2] };
}

function dumpFrontMatter(meta) {
  const keys = KEY_ORDER.filter(k => k in meta).concat(Object.keys(meta).filter(k => !KEY_ORDER.includes(k)));
  const lines = keys.map(k => {
    let v = meta[k];
    if (Array.isArray(v)) v = "[" + v.join(", ") + "]";
    return `${k}: ${v ?? ""}`.replace(/\s+$/, "");
  });
  return "---\n" + lines.join("\n") + "\n---\n";
}

const stripComments = s => s.replace(/<!--[\s\S]*?-->/g, "");

function sections(body) {
  const out = {};
  // only the tracker's own headings split sections, so "## ..." inside a pasted statement is kept
  const parts = body.split(/^## (Problem|My approach|Mistakes|What I learned|Attempt log)[ \t]*$/im);
  for (let i = 1; i < parts.length; i += 2) out[parts[i].trim().toLowerCase()] = parts[i + 1] || "";
  return out;
}

function parseMistakes(text) {
  const out = [];
  for (let line of stripComments(text || "").split("\n")) {
    line = line.trim();
    if (!/^[-*]/.test(line)) continue;
    const t = line.slice(1).trim();
    if (!t) continue;
    const m = /^\[([^\]]+)\]\s*(.*)$/.exec(t);
    out.push(m ? { tag: m[1].toLowerCase(), text: m[2] } : { tag: "untagged", text: t });
  }
  return out;
}

const ROW = /^\| (\d{4}-\d{2}-\d{2}) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \|\s*$/gm;

function parseLog(text) {
  const out = [];
  for (const m of (text || "").matchAll(ROW)) {
    out.push({
      date: m[1],
      time_minutes: parseInt(m[2].replace(/\D/g, "") || "0", 10),
      rating: parseInt(m[3], 10) || 0,
      flags: m[4].split(",").map(s => s.trim()).filter(s => s && s !== "-"),
      status: m[5].trim(),
      notes: m[6].trim(),
    });
  }
  return out;
}

function logRow(a) {
  const clean = s => String(s || "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
  return `| ${a.date} | ${a.time_minutes} min | ${a.rating}/5 | ${(a.flags || []).join(", ") || "-"} | ${a.status} | ${clean(a.notes)} |`;
}

/** notes.md text → everything the form needs */
function parseNotes(text) {
  const { meta, body } = parseFrontMatter(text);
  const s = sections(body);
  const pick = k => stripComments(s[k] || "").trim();
  return {
    meta,
    problem: pick("problem"),
    approach: pick("my approach"),
    learned: pick("what i learned"),
    mistakes: parseMistakes(s["mistakes"]),
    log: parseLog(s["attempt log"]),
  };
}

/** form data → notes.md text (the same layout tracker.py creates) */
function buildNotes(meta, d) {
  const mistakes = (d.mistakes || []).filter(m => m.text && m.text.trim())
    .map(m => (m.tag && m.tag !== "untagged" ? `- [${slugify(m.tag)}] ` : "- ") + m.text.trim().replace(/\n+/g, " "))
    .join("\n");
  return dumpFrontMatter(meta) +
    `\n# ${meta.title}\n\n${meta.link || "_no link_"}\n\n` +
    `## Problem\n\n${(d.problem || "").trim()}\n\n` +
    `## My approach\n\n${(d.approach || "").trim()}\n\n` +
    `## Mistakes\n\n${mistakes}\n\n` +
    `## What I learned\n\n${(d.learned || "").trim()}\n\n` +
    `## Attempt log\n\n${LOG_HEADER}\n` + (d.log || []).map(logRow).join("\n") + "\n";
}

/** a problem in the problems.json shape (matches tracker.py's to_json) */
function toEntry(meta, id, solution, mistakes, log) {
  const e = {};
  for (const k of KEY_ORDER) if (k in meta) e[k] = meta[k];
  for (const k of Object.keys(meta)) if (!(k in e)) e[k] = meta[k];
  Object.assign(e, { id, path: "problems/" + id, solution, mistakes, log });
  return e;
}

function sortProblems(list) {
  return list.slice().sort((a, b) => {
    const ka = (a.date || "") + "\u0000" + a.id, kb = (b.date || "") + "\u0000" + b.id;
    return ka < kb ? 1 : ka > kb ? -1 : 0;
  });
}

const problemsJson = list => JSON.stringify({ problems: sortProblems(list) }, null, 1) + "\n";

function needsReview(p) {
  const f = new Set(p.flags || []);
  return ["revisit", "solution", "hint", "timeout"].some(x => f.has(x)) || (p.rating || 0) >= 4 || p.status !== "solved";
}

function stats(list) {
  const n = list.length;
  const diff = { easy: 0, medium: 0, hard: 0, none: 0 };
  const topics = {}, tags = {}, days = new Set();
  let solo = 0, rating = 0, review = 0;
  for (const p of list) {
    diff[p.difficulty in diff ? p.difficulty : "none"]++;
    if ((p.flags || []).includes("solo")) solo++;
    rating += p.rating || 0;
    if (needsReview(p)) review++;
    for (const t of p.topics || []) topics[t] = (topics[t] || 0) + 1;
    for (const m of p.mistakes || []) tags[m.tag] = (tags[m.tag] || 0) + 1;
    for (const a of p.log || []) days.add(a.date);
    if (!(p.log || []).length && p.date) days.add(p.date);
  }
  let streak = 0;
  const d = new Date();
  const iso = x => x.toLocaleDateString("en-CA");
  if (!days.has(iso(d))) d.setDate(d.getDate() - 1);
  while (days.has(iso(d))) { streak++; d.setDate(d.getDate() - 1); }
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]);
  return { n, diff, solo, avg: n ? rating / n : 0, review, topics: top(topics), tags: top(tags), streak, active: days.size };
}

if (typeof module !== "undefined") {
  module.exports = { slugify, problemId, extFor, parseFrontMatter, dumpFrontMatter, parseNotes, buildNotes,
    parseLog, logRow, toEntry, problemsJson, needsReview, stats, sortProblems };
}

// ---------------------------------------------------------------- browser app

if (typeof document !== "undefined") (function () {

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const app = $("#app");

  // ---------- settings (kept in this browser only)

  function guessRepo() {
    const m = /^([^.]+)\.github\.io$/i.exec(location.hostname);
    const repo = location.pathname.split("/").filter(Boolean)[0];
    return m ? { owner: m[1], repo: repo || `${m[1]}.github.io` } : { owner: "", repo: "coding-tracker" };
  }
  function loadSettings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem("ct-settings") || "{}"); } catch (e) { /* storage blocked */ }
    const g = guessRepo();
    return { owner: s.owner || g.owner, repo: s.repo || g.repo, branch: s.branch || "main", token: s.token || "" };
  }
  function saveSettings(s) {
    try { localStorage.setItem("ct-settings", JSON.stringify(s)); return true; } catch (e) { return false; }
  }
  let settings = loadSettings();
  const canWrite = () => !!(settings.token && settings.owner && settings.repo);

  // ---------- GitHub API

  async function gh(method, path, body, raw) {
    const res = await fetch(`https://api.github.com/repos/${settings.owner}/${settings.repo}${path}`, {
      method,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${settings.token}`,
        Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let msg = `${res.status}`;
      try { msg += " " + (await res.json()).message; } catch (e) { /* not json */ }
      const err = new Error(msg); err.status = res.status; throw err;
    }
    return raw ? res.text() : res.json();
  }

  const encPath = p => p.split("/").map(encodeURIComponent).join("/");

  /** Read a repo file. Fresh from the API when signed in, otherwise from the published site. */
  async function readFile(path) {
    if (canWrite()) {
      try { return await gh("GET", `/contents/${encPath(path)}?ref=${encodeURIComponent(settings.branch)}`, null, true); }
      catch (e) { if (e.status === 404) return null; throw e; }
    }
    const res = await fetch(path + "?v=" + Date.now(), { cache: "no-store" });
    return res.ok ? res.text() : null;
  }

  /** One commit that writes (string) or deletes (null) each path. */
  async function commit(files, message, retry = true) {
    const b = encodeURIComponent(settings.branch);
    try {
      const ref = await gh("GET", `/git/ref/heads/${b}`);
      const head = await gh("GET", `/git/commits/${ref.object.sha}`);
      const tree = await gh("POST", "/git/trees", {
        base_tree: head.tree.sha,
        tree: Object.entries(files).map(([path, content]) =>
          content === null ? { path, mode: "100644", type: "blob", sha: null }
                           : { path, mode: "100644", type: "blob", content }),
      });
      const c = await gh("POST", "/git/commits", { message, tree: tree.sha, parents: [ref.object.sha] });
      await gh("PATCH", `/git/refs/heads/${b}`, { sha: c.sha });
    } catch (e) {
      if (retry && (e.status === 409 || e.status === 422)) return commit(files, message, false); // branch moved; try once more
      throw e;
    }
  }

  // ---------- data

  let problems = [];
  let loadError = "";

  async function loadProblems() {
    try {
      const text = await readFile("problems.json");
      problems = text ? (JSON.parse(text).problems || []) : [];
      loadError = "";
    } catch (e) {
      problems = [];
      loadError = e.status === 401 ? "GitHub rejected your token. Check it in Settings."
        : e.status === 404 ? "Couldn't find that repo. Check the owner and repo name in Settings."
        : "Couldn't load your problems: " + e.message;
    }
  }

  const byId = id => problems.find(p => p.id === id);

  // ---------- UI helpers

  function toast(msg, bad) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast" + (bad ? " bad" : "");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.add("hidden"), bad ? 6000 : 3000);
  }
  const dots = r => `<span class="dots" title="${esc(RATINGS[r] || "")}">` +
    [1, 2, 3, 4, 5].map(i => `<i class="${i <= r ? "on r" + r : ""}"></i>`).join("") + "</span>";
  const diffPill = d => `<span class="pill d-${esc(d || "none")}">${esc(d === "none" || !d ? "—" : d)}</span>`;
  const flagChips = fs => (fs || []).map(f => `<span class="chip f-${esc(f)}">${esc(f)}</span>`).join("");
  const topicChips = ts => (ts || []).map(t => `<a class="topic" href="#/?topic=${encodeURIComponent(t)}">${esc(t)}</a>`).join("");
  const titleOf = p => (p.number ? p.number + ". " : "") + (p.title || p.id);
  const md = text => {
    if (!text) return '<p class="muted">Nothing here yet.</p>';
    if (window.marked && window.DOMPurify) return DOMPurify.sanitize(marked.parse(text));
    return `<pre class="plain">${esc(text)}</pre>`;
  };

  function banner() {
    const b = $("#banner");
    if (loadError) b.innerHTML = `<div class="banner bad">${esc(loadError)}</div>`;
    else if (!canWrite()) b.innerHTML = `<div class="banner">View only. <a href="#/settings">Connect GitHub</a> to add and edit problems.</div>`;
    else b.innerHTML = "";
    $("#nav-settings").classList.toggle("dot", !canWrite());
  }

  function setNav(name) {
    $$("nav a").forEach(a => a.classList.toggle("active", a.dataset.nav === name));
  }

  // ---------- views

  function viewHome(params) {
    setNav("home");
    const s = stats(problems);
    const f = {
      q: params.get("q") || "", difficulty: params.get("difficulty") || "", flag: params.get("flag") || "",
      topic: params.get("topic") || "", platform: params.get("platform") || "", sort: params.get("sort") || "newest",
    };
    const allTopics = [...new Set(problems.flatMap(p => p.topics || []))].sort();
    const allPlatforms = [...new Set(problems.map(p => p.platform).filter(Boolean))].sort();
    const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(label)}</option>`;

    app.innerHTML = `
      <section class="stats">
        <div class="stat"><b>${s.n}</b><span>problems</span></div>
        <div class="stat"><b>${s.n ? Math.floor(s.solo * 100 / s.n) : 0}%</b><span>solved solo</span></div>
        <div class="stat"><b>${s.avg.toFixed(1)}</b><span>avg felt /5</span></div>
        <div class="stat"><b>${s.streak}</b><span>day streak</span></div>
        <a class="stat link" href="#/review"><b>${s.review}</b><span>to review</span></a>
        <div class="stat split">
          <span class="d-easy">${s.diff.easy} easy</span><span class="d-medium">${s.diff.medium} medium</span>
          <span class="d-hard">${s.diff.hard} hard</span><span class="d-none">${s.diff.none} other</span>
        </div>
      </section>
      ${s.tags.length ? `<p class="toptags">Most common mistakes: ${s.tags.slice(0, 5).map(([t, c]) =>
        `<a class="chip tag" href="#/mistakes?tag=${encodeURIComponent(t)}">${esc(t)} ×${c}</a>`).join(" ")}</p>` : ""}
      <section class="filters">
        <input id="f-q" type="search" placeholder="Search title or topic" value="${esc(f.q)}">
        <select id="f-difficulty">${opt("", "Any difficulty", f.difficulty)}${DIFFICULTIES.map(d => opt(d, d === "none" ? "other" : d, f.difficulty)).join("")}</select>
        <select id="f-flag">${opt("", "Any flag", f.flag)}${Object.keys(FLAGS).map(k => opt(k, k, f.flag)).join("")}</select>
        <select id="f-topic">${opt("", "Any topic", f.topic)}${allTopics.map(t => opt(t, t, f.topic)).join("")}</select>
        ${allPlatforms.length > 1 ? `<select id="f-platform">${opt("", "Any platform", f.platform)}${allPlatforms.map(t => opt(t, t, f.platform)).join("")}</select>` : ""}
        <select id="f-sort">${opt("newest", "Newest", f.sort)}${opt("oldest", "Oldest", f.sort)}${opt("hardest", "Felt hardest", f.sort)}${opt("easiest", "Felt easiest", f.sort)}${opt("tries", "Most tries", f.sort)}</select>
      </section>
      <section id="list"></section>`;

    const render = () => {
      const q = $("#f-q").value.trim().toLowerCase();
      const cur = {
        difficulty: $("#f-difficulty").value, flag: $("#f-flag").value, topic: $("#f-topic").value,
        platform: $("#f-platform") ? $("#f-platform").value : "", sort: $("#f-sort").value,
      };
      let list = problems.filter(p =>
        (!q || [p.title, p.number, ...(p.topics || [])].join(" ").toLowerCase().includes(q)) &&
        (!cur.difficulty || p.difficulty === cur.difficulty) &&
        (!cur.flag || (p.flags || []).includes(cur.flag)) &&
        (!cur.topic || (p.topics || []).includes(cur.topic)) &&
        (!cur.platform || p.platform === cur.platform));
      list = sortProblems(list);
      if (cur.sort === "oldest") list.reverse();
      if (cur.sort === "hardest") list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
      if (cur.sort === "easiest") list.sort((a, b) => (a.rating || 0) - (b.rating || 0));
      if (cur.sort === "tries") list.sort((a, b) => (b.attempts || 1) - (a.attempts || 1));

      const el = $("#list");
      if (!problems.length) {
        el.innerHTML = `<div class="empty"><h2>No problems yet</h2><p>Log the first one you solve.</p>
          <a class="btn primary" href="#/add">+ Add problem</a></div>`;
        return;
      }
      if (!list.length) { el.innerHTML = `<p class="muted center">Nothing matches those filters.</p>`; return; }
      el.innerHTML = `<div class="table">
        <div class="tr th"><span>Date</span><span>Problem</span><span>Difficulty</span><span>Felt</span><span>Flags</span><span>Topics</span><span>Tries</span></div>
        ${list.map(p => `<a class="tr" href="#/p/${encodeURIComponent(p.id)}">
          <span class="muted">${esc(p.date)}</span>
          <span class="title">${esc(titleOf(p))}${p.platform && p.platform !== "leetcode" ? ` <small class="muted">${esc(p.platform)}</small>` : ""}</span>
          <span>${diffPill(p.difficulty)}</span>
          <span>${dots(p.rating)}</span>
          <span class="chips">${flagChips(p.flags)}</span>
          <span class="chips muted">${esc((p.topics || []).join(", "))}</span>
          <span class="muted">${p.attempts || 1}</span>
        </a>`).join("")}
      </div>`;
    };
    $$(".filters input, .filters select").forEach(el => el.addEventListener("input", render));
    render();
  }

  async function viewProblem(id) {
    setNav("");
    const p = byId(id);
    if (!p) { app.innerHTML = `<p class="muted center">Problem not found. <a href="#/">Back to the list</a></p>`; return; }
    app.innerHTML = `<p class="muted center">Loading ${esc(p.title)}…</p>`;
    let notes = { problem: "", approach: "", learned: "", mistakes: p.mistakes || [], log: p.log || [] };
    let code = null;
    try {
      const text = await readFile(`${p.path}/notes.md`);
      if (text) notes = parseNotes(text);
      if (p.solution) code = await readFile(`${p.path}/${p.solution}`);
    } catch (e) { toast("Couldn't load the notes: " + e.message, true); }
    if (location.hash !== `#/p/${encodeURIComponent(id)}`) return; // navigated away meanwhile

    const ext = (p.solution || "").split(".").pop();
    let codeHtml = esc(code || "");
    if (code && window.hljs) {
      try { codeHtml = HLJS[ext] ? hljs.highlight(code, { language: HLJS[ext] }).value : hljs.highlightAuto(code).value; }
      catch (e) { /* keep plain */ }
    }

    app.innerHTML = `
      <a class="back" href="#/">← All problems</a>
      <section class="detail-head">
        <div>
          <h1>${esc(titleOf(p))}</h1>
          <p class="meta">
            ${diffPill(p.difficulty)} ${dots(p.rating)} <span class="muted">${esc(RATINGS[p.rating] || "")}</span>
            <span class="sep">·</span> <span class="status s-${esc(p.status)}">${esc(p.status)}</span>
            <span class="sep">·</span> ${esc(p.time_minutes)} min
            <span class="sep">·</span> ${p.attempts || 1} ${(p.attempts || 1) === 1 ? "try" : "tries"}
            <span class="sep">·</span> <span class="muted">${esc(p.platform)}${p.first_date && p.first_date !== p.date ? `, first ${esc(p.first_date)}, last ${esc(p.date)}` : `, ${esc(p.date)}`}</span>
          </p>
          <p class="chips">${flagChips(p.flags)} ${topicChips(p.topics)}</p>
          ${p.link ? `<p><a href="${esc(p.link)}" target="_blank" rel="noopener">Open the problem ↗</a></p>` : ""}
        </div>
        ${canWrite() ? `<div class="actions">
          <button class="btn primary" id="log-btn">Log a new attempt</button>
          <a class="btn" href="#/edit/${encodeURIComponent(p.id)}">Edit</a>
        </div>` : ""}
      </section>
      <section class="card"><h2>Problem</h2><div class="md">${md(notes.problem)}</div></section>
      <section class="card"><h2>My approach</h2><div class="md">${md(notes.approach)}</div></section>
      <section class="card">
        <h2>Code ${p.solution ? `<small class="muted">${esc(p.solution)}</small>` : ""}
          ${code ? `<button class="btn small" id="copy-btn">Copy</button>` : ""}</h2>
        ${code ? `<pre class="code"><code class="hljs">${codeHtml}</code></pre>` : `<p class="muted">No code saved.</p>`}
      </section>
      <section class="card"><h2>Mistakes</h2>
        ${notes.mistakes.length ? `<ul class="mistakes">${notes.mistakes.map(m =>
          `<li>${m.tag !== "untagged" ? `<a class="chip tag" href="#/mistakes?tag=${encodeURIComponent(m.tag)}">${esc(m.tag)}</a>` : ""} ${esc(m.text)}</li>`).join("")}</ul>`
          : `<p class="muted">No mistakes logged.</p>`}
      </section>
      <section class="card"><h2>What I learned</h2><div class="md">${md(notes.learned)}</div></section>
      <section class="card"><h2>Attempt log</h2>
        ${notes.log.length ? `<table class="log"><thead><tr><th>Date</th><th>Time</th><th>Felt</th><th>Flags</th><th>Status</th><th>Notes</th></tr></thead>
        <tbody>${notes.log.map(a => `<tr><td>${esc(a.date)}</td><td>${a.time_minutes} min</td><td>${dots(a.rating)}</td>
          <td class="chips">${flagChips(a.flags)}</td><td>${esc(a.status)}</td><td>${esc(a.notes)}</td></tr>`).join("")}</tbody></table>`
          : `<p class="muted">No attempts logged.</p>`}
      </section>`;

    if ($("#copy-btn")) $("#copy-btn").onclick = async () => {
      try { await navigator.clipboard.writeText(code); toast("Code copied"); } catch (e) { toast("Couldn't copy", true); }
    };
    if ($("#log-btn")) $("#log-btn").onclick = () => openLogModal(p);
  }

  // ---------- shared form widgets

  function ratingPicker(name, value) {
    return `<div class="rating" data-name="${name}">${[1, 2, 3, 4, 5].map(i =>
      `<button type="button" class="r${i}${i === value ? " sel" : ""}" data-v="${i}"><b>${i}</b><span>${RATINGS[i]}</span></button>`).join("")}</div>`;
  }
  function flagPicker(selected) {
    return `<div class="flagpick">${Object.entries(FLAGS).map(([k, label]) =>
      `<button type="button" class="chip f-${k}${selected.includes(k) ? " sel" : ""}" data-flag="${k}" title="${esc(label)}">${k}</button>`).join("")}</div>`;
  }
  function wirePickers(root) {
    $$(".rating", root).forEach(r => r.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      $$("button", r).forEach(x => x.classList.toggle("sel", x === b));
    }));
    $$(".flagpick", root).forEach(r => r.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      b.classList.toggle("sel");
      if (b.dataset.flag === "solo" && b.classList.contains("sel"))
        ["hint", "solution"].forEach(f => { const x = $(`[data-flag="${f}"]`, r); if (x) x.classList.remove("sel"); });
      if ((b.dataset.flag === "hint" || b.dataset.flag === "solution") && b.classList.contains("sel")) {
        const x = $('[data-flag="solo"]', r); if (x) x.classList.remove("sel");
      }
    }));
  }
  const readRating = root => { const b = $(".rating .sel", root); return b ? parseInt(b.dataset.v, 10) : 0; };
  const readFlags = root => $$(".flagpick .sel", root).map(b => b.dataset.flag);

  function tabIndent(ta) {
    ta.addEventListener("keydown", e => {
      if (e.key !== "Tab" || e.shiftKey) return;
      e.preventDefault();
      const s = ta.selectionStart, en = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + "    " + ta.value.slice(en);
      ta.selectionStart = ta.selectionEnd = s + 4;
    });
  }

  function mistakeRow(m = { tag: "", text: "" }) {
    return `<div class="mrow">
      <input class="m-tag" placeholder="tag, e.g. nullptr" value="${esc(m.tag === "untagged" ? "" : m.tag)}" list="tag-list">
      <input class="m-text" placeholder="What went wrong" value="${esc(m.text)}">
      <button type="button" class="btn small ghost m-del" title="Remove">✕</button></div>`;
  }

  // ---------- add / edit

  async function viewForm(editId) {
    setNav("");
    if (!canWrite()) {
      app.innerHTML = `<div class="empty"><h2>Connect GitHub first</h2>
        <p>The site saves problems to your GitHub repo, so it needs your token.</p>
        <a class="btn primary" href="#/settings">Go to Settings</a></div>`;
      return;
    }
    const old = editId ? byId(editId) : null;
    if (editId && !old) { app.innerHTML = `<p class="muted center">Problem not found.</p>`; return; }

    let notes = { problem: "", approach: "", learned: "", mistakes: [], log: [] }, code = "";
    if (old) {
      app.innerHTML = `<p class="muted center">Loading…</p>`;
      try {
        const text = await readFile(`${old.path}/notes.md`);
        if (text) notes = parseNotes(text);
        if (old.solution) code = (await readFile(`${old.path}/${old.solution}`)) || "";
      } catch (e) { toast("Couldn't load: " + e.message, true); return; }
    }
    const v = old || { platform: "leetcode", difficulty: "medium", rating: 3, flags: [], status: "solved", topics: [], language: "cpp", time_minutes: 30 };
    const knownLangs = LANGUAGES.map(l => l[0]);
    const allTags = [...new Set(problems.flatMap(p => (p.mistakes || []).map(m => m.tag)).filter(t => t !== "untagged"))];
    const allTopics = [...new Set(problems.flatMap(p => p.topics || []))];
    const opt = (val, label, cur) => `<option value="${esc(val)}"${val === cur ? " selected" : ""}>${esc(label)}</option>`;

    app.innerHTML = `
      <a class="back" href="${old ? "#/p/" + encodeURIComponent(old.id) : "#/"}">← Cancel</a>
      <h1>${old ? "Edit " + esc(old.title) : "Add a problem"}</h1>
      <form id="pform" class="form" autocomplete="off">
        <div class="card">
          <h2>The problem</h2>
          <div class="grid">
            <label class="wide">Title<input name="title" required value="${esc(v.title || "")}" placeholder="Two Sum"></label>
            <label>Platform<input name="platform" value="${esc(v.platform || "")}" list="plat-list" placeholder="leetcode"></label>
            <label>Number<input name="number" value="${esc(v.number || "")}" placeholder="1" inputmode="numeric"></label>
            <label class="wide">Link<input name="link" type="url" value="${esc(v.link || "")}" placeholder="https://leetcode.com/problems/two-sum/"></label>
            <label>Official difficulty<select name="difficulty">${DIFFICULTIES.map(d => opt(d, d === "none" ? "none / not rated" : d, v.difficulty)).join("")}</select></label>
            <label>Topics<input name="topics" value="${esc((v.topics || []).join(", "))}" placeholder="arrays, hash-map" list="topic-list"></label>
          </div>
          <label>Problem statement <small class="muted">(paste it; Markdown works)</small>
            <textarea name="problem" rows="7" placeholder="Given an array of integers nums and an integer target…">${esc(notes.problem)}</textarea></label>
        </div>

        <div class="card">
          <h2>How it went</h2>
          <label>How hard was it for you?</label>${ratingPicker("rating", v.rating)}
          <label>Flags</label>${flagPicker(v.flags || [])}
          <div class="grid">
            <label>Status<select name="status">${STATUSES.map(s => opt(s, s, v.status)).join("")}</select></label>
            <label>Minutes spent<input name="time_minutes" type="number" min="0" max="1000" value="${esc(v.time_minutes ?? 30)}"></label>
          </div>
          ${old ? `<p class="muted small">This changes the current rating and flags. To record a redo, use "Log a new attempt" instead.</p>` : ""}
        </div>

        <div class="card">
          <h2>Code</h2>
          <div class="grid">
            <label>Language<select name="language">${LANGUAGES.map(([k, l]) => opt(k, l, knownLangs.includes(v.language) ? v.language : "other")).join("")}</select></label>
          </div>
          <textarea name="code" class="codebox" rows="14" spellcheck="false" placeholder="Paste your solution">${esc(code)}</textarea>
          <label>My approach <small class="muted">(the idea in plain words, plus time and space complexity)</small>
            <textarea name="approach" rows="4">${esc(notes.approach)}</textarea></label>
        </div>

        <div class="card">
          <h2>Mistakes</h2>
          <p class="muted small">One per row. Reuse tags (like <code>nullptr</code>, <code>off-by-one</code>, <code>edge-case</code>) so patterns show up.</p>
          <div id="mrows">${(notes.mistakes.length ? notes.mistakes : [undefined]).map(m => mistakeRow(m)).join("")}</div>
          <button type="button" class="btn small" id="add-m">+ Add mistake</button>
          <label>What I learned<textarea name="learned" rows="3">${esc(notes.learned)}</textarea></label>
        </div>

        <datalist id="tag-list">${allTags.map(t => `<option value="${esc(t)}">`).join("")}</datalist>
        <datalist id="topic-list">${allTopics.map(t => `<option value="${esc(t)}">`).join("")}</datalist>
        <datalist id="plat-list">${["leetcode", "hackerrank", "codewars", "neetcode", "exercism", "school", "other"].map(t => `<option value="${t}">`).join("")}</datalist>

        <div class="savebar"><button class="btn primary" type="submit" id="save-btn">${old ? "Save changes" : "Save problem"}</button>
          <span class="muted small">Saves to GitHub as a commit.</span></div>
      </form>`;

    const form = $("#pform");
    wirePickers(form);
    tabIndent($(".codebox", form));
    $("#add-m").onclick = () => { $("#mrows").insertAdjacentHTML("beforeend", mistakeRow()); $("#mrows .mrow:last-child .m-tag").focus(); };
    $("#mrows").addEventListener("click", e => { if (e.target.classList.contains("m-del")) e.target.closest(".mrow").remove(); });

    form.onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(form);
      const get = k => String(fd.get(k) || "").trim();
      const title = get("title");
      if (!title) { toast("Give it a title", true); return; }
      const rating = readRating(form);
      if (!rating) { toast("Pick how hard it felt (1-5)", true); return; }
      const platform = slugify(get("platform") || "other");
      const number = get("number").replace(/^#/, "");
      const id = problemId(platform, number, title);
      if (byId(id) && (!old || old.id !== id)) { toast(`${id} already exists. Open it and log a new attempt instead.`, true); return; }

      const language = get("language");
      const ext = extFor(language);
      const flags = readFlags(form);
      const status = get("status");
      const minutes = Math.max(0, parseInt(get("time_minutes") || "0", 10) || 0);
      const day = today();
      const mistakes = $$(".mrow", form).map(r => ({
        tag: (t => (t ? slugify(t) : "untagged"))($(".m-tag", r).value.trim()),
        text: $(".m-text", r).value.trim(),
      })).filter(m => m.text);

      const meta = {
        title, platform, number, link: get("link"), difficulty: get("difficulty"), rating, flags, status,
        topics: get("topics").split(",").map(t => t.trim().toLowerCase()).filter(Boolean),
        language, time_minutes: minutes,
        attempts: old ? (old.attempts || 1) : 1,
        date: old ? old.date : day,
        first_date: old ? (old.first_date || old.date) : day,
      };
      const log = old ? notes.log : [{ date: day, time_minutes: minutes, rating, flags, status, notes: "" }];
      const notesText = buildNotes(meta, { problem: get("problem"), approach: get("approach"), learned: get("learned"), mistakes, log });
      const codeText = String(fd.get("code") || "");
      const solution = codeText.trim() ? `solution.${ext}` : null;

      const files = {};
      files[`problems/${id}/notes.md`] = notesText;
      if (solution) files[`problems/${id}/${solution}`] = codeText.endsWith("\n") ? codeText : codeText + "\n";
      if (old) {
        if (old.id !== id) files[`${old.path}/notes.md`] = null;
        if (old.solution && (old.id !== id || old.solution !== solution)) files[`${old.path}/${old.solution}`] = null;
      }
      const entry = toEntry(meta, id, solution, mistakes, log);
      const next = problems.filter(p => p.id !== (old ? old.id : id)).concat(entry);
      files["problems.json"] = problemsJson(next);

      const btn = $("#save-btn");
      btn.disabled = true; btn.textContent = "Saving…";
      try {
        await commit(files, old ? `Edit ${title}` : `Add ${title}`);
        problems = sortProblems(next);
        toast(old ? "Saved" : "Problem added");
        location.hash = "#/p/" + encodeURIComponent(id);
      } catch (err) {
        toast("Couldn't save: " + err.message, true);
        btn.disabled = false; btn.textContent = old ? "Save changes" : "Save problem";
      }
    };
  }

  // ---------- log attempt

  function openLogModal(p) {
    const m = $("#modal");
    m.innerHTML = `<div class="sheet">
      <h2>New attempt: ${esc(p.title)}</h2>
      <p class="muted small">Attempt #${(p.attempts || 1) + 1}. Do it from a blank file first.</p>
      <label>How hard was it this time?</label>${ratingPicker("rating", 0)}
      <label>Flags</label>${flagPicker([])}
      <div class="grid">
        <label>Status<select id="l-status">${STATUSES.map(s => `<option>${s}</option>`).join("")}</select></label>
        <label>Minutes<input id="l-min" type="number" min="0" value="${esc(p.time_minutes || 30)}"></label>
      </div>
      <label>Note <small class="muted">(optional)</small><input id="l-note" placeholder="e.g. remembered the hash map trick right away"></label>
      <label>New mistake <small class="muted">(optional)</small></label>
      <div class="mrow"><input id="l-tag" class="m-tag" placeholder="tag" list="tag-list2"><input id="l-mtext" class="m-text" placeholder="What went wrong"></div>
      <datalist id="tag-list2">${[...new Set(problems.flatMap(x => (x.mistakes || []).map(y => y.tag)).filter(t => t !== "untagged"))].map(t => `<option value="${esc(t)}">`).join("")}</datalist>
      <div class="savebar"><button class="btn primary" id="l-save">Save attempt</button><button class="btn" id="l-cancel">Cancel</button></div>
    </div>`;
    m.classList.remove("hidden");
    wirePickers(m);
    const close = () => m.classList.add("hidden");
    $("#l-cancel").onclick = close;
    m.onclick = e => { if (e.target === m) close(); };
    $("#l-save").onclick = async () => {
      const rating = readRating(m);
      if (!rating) { toast("Pick how hard it felt", true); return; }
      const btn = $("#l-save"); btn.disabled = true; btn.textContent = "Saving…";
      try {
        const text = await readFile(`${p.path}/notes.md`);
        if (!text) throw new Error("notes.md not found");
        const n = parseNotes(text);
        const a = { date: today(), time_minutes: Math.max(0, parseInt($("#l-min").value, 10) || 0), rating,
          flags: readFlags(m), status: $("#l-status").value, notes: $("#l-note").value };
        const mt = $("#l-mtext").value.trim();
        if (mt) n.mistakes.push({ tag: $("#l-tag").value.trim() ? slugify($("#l-tag").value.trim()) : "untagged", text: mt });
        const meta = Object.assign({}, n.meta, { rating, flags: a.flags, status: a.status, time_minutes: a.time_minutes,
          attempts: (n.meta.attempts || 1) + 1, date: a.date });
        if (!meta.first_date) meta.first_date = p.first_date || p.date;
        const log = n.log.concat(a);
        const entry = toEntry(meta, p.id, p.solution, n.mistakes, log);
        const next = problems.filter(x => x.id !== p.id).concat(entry);
        await commit({
          [`${p.path}/notes.md`]: buildNotes(meta, { ...n, log }),
          "problems.json": problemsJson(next),
        }, `Log attempt: ${p.title}`);
        problems = sortProblems(next);
        close();
        toast("Attempt logged");
        route();
      } catch (err) {
        toast("Couldn't save: " + err.message, true);
        btn.disabled = false; btn.textContent = "Save attempt";
      }
    };
  }

  // ---------- review / mistakes / settings

  function viewReview() {
    setNav("review");
    const list = problems.filter(needsReview).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    app.innerHTML = `<h1>Review</h1>
      <p class="muted">Redo these from a blank file, oldest first. Anything you needed help with, rated 4-5, or didn't finish.</p>
      ${list.length ? `<div class="cards">${list.map(p => {
        const why = (p.flags || []).filter(f => ["revisit", "solution", "hint", "timeout"].includes(f));
        if ((p.rating || 0) >= 4) why.push(`felt ${p.rating}/5`);
        if (p.status !== "solved") why.push(p.status);
        return `<a class="rcard" href="#/p/${encodeURIComponent(p.id)}">
          <b>${esc(titleOf(p))}</b> ${diffPill(p.difficulty)}
          <span class="muted small">last tried ${esc(p.date)}</span>
          <span class="chips">${why.map(w => `<span class="chip warn">${esc(w)}</span>`).join("")}</span></a>`;
      }).join("")}</div>` : `<div class="empty"><h2>Nothing to review</h2><p>Every problem was solved solo and felt manageable.</p></div>`}`;
  }

  function viewMistakes(params) {
    setNav("mistakes");
    const only = params.get("tag");
    const groups = {};
    for (const p of problems) for (const m of p.mistakes || []) (groups[m.tag] = groups[m.tag] || []).push({ p, text: m.text });
    const entries = Object.entries(groups).sort((a, b) => b[1].length - a[1].length).filter(([t]) => !only || t === only);
    const max = Math.max(1, ...Object.values(groups).map(g => g.length));
    app.innerHTML = `<h1>Mistakes</h1>
      <p class="muted">Grouped by tag, most common first. The top of this list is what to drill.</p>
      ${only ? `<p><a href="#/mistakes">← All tags</a></p>` : ""}
      ${entries.length ? entries.map(([tag, rows]) => `<section class="card">
        <h2><span class="chip tag">${esc(tag)}</span> <span class="muted">×${rows.length}</span></h2>
        <div class="bar"><i style="width:${(rows.length / max) * 100}%"></i></div>
        <ul class="mistakes">${rows.map(r => `<li>${esc(r.text)} <a class="muted small" href="#/p/${encodeURIComponent(r.p.id)}">${esc(titleOf(r.p))}</a></li>`).join("")}</ul>
      </section>`).join("") : `<div class="empty"><h2>No mistakes logged yet</h2><p>Add them when you save a problem. Future you will thank you.</p></div>`}`;
  }

  function viewSettings() {
    setNav("settings");
    app.innerHTML = `<h1>Settings</h1>
      <form id="sform" class="form card" autocomplete="off">
        <h2>GitHub connection</h2>
        <p class="muted small">Saved only in this browser. Do this once on each device you use (laptop, phone).</p>
        <div class="grid">
          <label>GitHub username<input name="owner" value="${esc(settings.owner)}" placeholder="Juhwinel" required></label>
          <label>Repository<input name="repo" value="${esc(settings.repo)}" placeholder="coding-tracker" required></label>
          <label>Branch<input name="branch" value="${esc(settings.branch)}" placeholder="main"></label>
        </div>
        <label>Access token<input name="token" type="password" value="${esc(settings.token)}" placeholder="github_pat_…"></label>
        <div class="savebar">
          <button class="btn primary" type="submit">Save and test</button>
          ${settings.token ? `<button class="btn" type="button" id="forget">Forget token</button>` : ""}
          <span id="conn" class="small"></span>
        </div>
      </form>
      <section class="card help">
        <h2>How to get a token (2 minutes)</h2>
        <ol>
          <li>Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub → Fine-grained token</a>.</li>
          <li>Name it <code>coding-tracker site</code> and pick an expiration (a year is fine).</li>
          <li>Under <b>Repository access</b>, choose <b>Only select repositories</b> and pick <code>coding-tracker</code>.</li>
          <li>Under <b>Permissions → Repository permissions</b>, set <b>Contents</b> to <b>Read and write</b>. Leave everything else alone.</li>
          <li>Click <b>Generate token</b>, copy it, and paste it above.</li>
        </ol>
        <p class="muted small">This token can only touch this one repo. Only add it on your own devices, never on a shared computer.</p>
      </section>`;
    if ($("#forget")) $("#forget").onclick = async () => {
      settings.token = ""; saveSettings(settings); await loadProblems(); banner(); viewSettings(); toast("Token removed from this browser");
    };
    $("#sform").onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      settings = {
        owner: String(fd.get("owner")).trim(), repo: String(fd.get("repo")).trim(),
        branch: String(fd.get("branch")).trim() || "main", token: String(fd.get("token")).trim(),
      };
      if (!saveSettings(settings)) toast("This browser blocked saving settings; they'll last until you close the tab.", true);
      const conn = $("#conn");
      conn.textContent = "Testing…"; conn.className = "small muted";
      if (!settings.token) { await loadProblems(); banner(); conn.textContent = "Saved. View only without a token."; return; }
      try {
        const r = await gh("GET", "");
        await gh("GET", `/git/ref/heads/${encodeURIComponent(settings.branch)}`);
        conn.textContent = `Connected to ${r.full_name}` + (r.private ? " (private)" : "");
        conn.className = "small good";
        await loadProblems(); banner();
      } catch (err) {
        conn.className = "small bad";
        conn.textContent = err.status === 401 ? "GitHub rejected the token. Copy it again."
          : err.status === 404 ? "Can't see that repo or branch. Check the names, and that the token has access to this repo."
          : "Couldn't connect: " + err.message;
      }
    };
  }

  // ---------- router

  async function route() {
    const [path, query = ""] = location.hash.replace(/^#/, "").split("?");
    const params = new URLSearchParams(query);
    const parts = path.split("/").filter(Boolean);
    window.scrollTo(0, 0);
    if (parts[0] === "p" && parts[1]) return viewProblem(decodeURIComponent(parts.slice(1).join("/")));
    if (parts[0] === "edit" && parts[1]) return viewForm(decodeURIComponent(parts.slice(1).join("/")));
    if (parts[0] === "add") return viewForm(null);
    if (parts[0] === "review") return viewReview();
    if (parts[0] === "mistakes") return viewMistakes(params);
    if (parts[0] === "settings") return viewSettings();
    return viewHome(params);
  }

  window.addEventListener("hashchange", route);
  document.addEventListener("keydown", e => { if (e.key === "Escape") $("#modal").classList.add("hidden"); });

  (async () => {
    await loadProblems();
    banner();
    route();
  })();
})();
