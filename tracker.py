#!/usr/bin/env python3
"""
Coding Tracker: log every problem you solve, how hard it felt, and what you got wrong.

Commands:
  python tracker.py add                 Log a new problem (interactive)
  python tracker.py log <problem>       Record another attempt at a problem
  python tracker.py list [filters]      List problems (e.g. --flag revisit --difficulty medium)
  python tracker.py review              Problems worth redoing, oldest first
  python tracker.py mistakes            Your mistakes across all problems, grouped by tag
  python tracker.py stats               Summary numbers
  python tracker.py index               Rebuild the table in README.md

Only uses the Python standard library (Python 3.9+).
"""

import argparse
import json
import re
import shutil
import sys
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PROBLEMS = ROOT / "problems"
TEMPLATE = ROOT / "templates" / "problem.md"
README = ROOT / "README.md"
START, END = "<!-- TRACKER:START -->", "<!-- TRACKER:END -->"

DIFFICULTIES = ["easy", "medium", "hard", "none"]
STATUSES = ["solved", "partial", "unsolved"]
FLAGS = {
    "solo": "solved with no help",
    "hint": "needed a hint",
    "solution": "looked at the solution",
    "revisit": "redo this later",
    "timeout": "went over my time limit",
    "debugged": "spent a long time debugging",
    "optimal": "got the optimal solution",
}
EXTENSIONS = {
    "cpp": "cpp", "c++": "cpp", "c": "c", "python": "py", "py": "py",
    "java": "java", "javascript": "js", "js": "js", "typescript": "ts", "ts": "ts",
    "go": "go", "rust": "rs", "sql": "sql", "asm": "s", "assembly": "s",
    "csharp": "cs", "c#": "cs", "kotlin": "kt", "swift": "swift",
}
COMMENT = {"py": "#", "sql": "--", "s": ";"}
LIST_KEYS = {"flags", "topics"}
INT_KEYS = {"rating", "time_minutes", "attempts"}
KEY_ORDER = ["title", "platform", "number", "link", "difficulty", "rating", "flags",
             "status", "topics", "language", "time_minutes", "attempts", "date", "first_date"]


# ---------- front matter ----------

def parse(text):
    """Split a notes.md file into (metadata dict, body string)."""
    m = re.match(r"^---\n(.*?)\n---\n?(.*)$", text, re.S)
    if not m:
        return {}, text
    meta = {}
    for line in m.group(1).splitlines():
        line = line.split(" #")[0].rstrip()  # allow trailing comments
        if ":" not in line:
            continue
        key, val = line.split(":", 1)
        key, val = key.strip(), val.strip()
        if key in LIST_KEYS:
            val = [v.strip().lower() for v in val.strip("[]").split(",") if v.strip()]
        elif key in INT_KEYS:
            val = int(val) if val.lstrip("-").isdigit() else 0
        meta[key] = val
    return meta, m.group(2)


def dump(meta, body):
    lines = ["---"]
    keys = [k for k in KEY_ORDER if k in meta] + [k for k in meta if k not in KEY_ORDER]
    for k in keys:
        v = meta[k]
        if isinstance(v, list):
            v = "[" + ", ".join(v) + "]"
        lines.append(f"{k}: {v}")
    lines.append("---")
    return "\n".join(lines) + "\n" + body


def load_all():
    items = []
    for notes in sorted(PROBLEMS.glob("*/*/notes.md")):
        meta, body = parse(notes.read_text(encoding="utf-8"))
        meta["_path"] = notes.parent
        meta["_body"] = body
        meta["_id"] = f"{notes.parent.parent.name}/{notes.parent.name}"
        items.append(meta)
    return items


def find(query):
    query = query.lower().strip("/")
    items = load_all()
    exact = [p for p in items if query in (p["_id"], p["_path"].name)]
    if exact:
        return exact[0]
    loose = [p for p in items if query in p["_id"] or query in str(p.get("title", "")).lower()]
    if len(loose) == 1:
        return loose[0]
    if not loose:
        sys.exit(f"No problem matches '{query}'. Try: python tracker.py list")
    print("More than one match:")
    for p in loose:
        print("  ", p["_id"])
    sys.exit(1)


# ---------- prompts ----------

def ask(label, default="", choices=None, required=False):
    hint = f" [{'/'.join(choices)}]" if choices else ""
    shown = f" ({default})" if default != "" else ""
    while True:
        val = input(f"{label}{hint}{shown}: ").strip() or str(default)
        if required and not val:
            print("  This one is required.")
            continue
        if choices and val and val.lower() not in choices:
            print(f"  Pick one of: {', '.join(choices)}")
            continue
        return val.lower() if choices else val


def ask_int(label, default, lo, hi):
    while True:
        val = input(f"{label} ({lo}-{hi}) ({default}): ").strip() or str(default)
        if val.isdigit() and lo <= int(val) <= hi:
            return int(val)
        print(f"  Enter a number from {lo} to {hi}.")


def ask_flags(default=""):
    print("Flags (comma-separated):")
    for k, v in FLAGS.items():
        print(f"  {k:<9} {v}")
    while True:
        raw = input(f"Flags ({default}): ").strip() or default
        flags = [f.strip().lower() for f in raw.split(",") if f.strip()]
        bad = [f for f in flags if f not in FLAGS]
        if not bad:
            return flags
        print(f"  Unknown flag(s): {', '.join(bad)}")


def slugify(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "problem"


# ---------- commands ----------

def cmd_add(args):
    print("Log a new problem. Press Enter to accept the value in brackets.\n")
    title = ask("Title", required=True)
    platform = slugify(ask("Platform (leetcode, hackerrank, codewars, school, other)", "leetcode"))
    number = ask("Problem number (blank if none)")
    link = ask("Link (blank if none)")
    difficulty = ask("Official difficulty", "none" if platform != "leetcode" else "medium", DIFFICULTIES)
    topics = [t.strip().lower() for t in ask("Topics, comma-separated (e.g. arrays, hash-map)").split(",") if t.strip()]
    language = ask("Language", "cpp").lower()
    print()
    rating = ask_int("How hard was it for YOU", 3, 1, 5)
    flags = ask_flags("solo")
    status = ask("Status", "solved", STATUSES)
    minutes = ask_int("Minutes spent", 30, 0, 1000)

    folder_name = f"{int(number):04d}-{slugify(title)}" if number.isdigit() else slugify(title)
    folder = PROBLEMS / platform / folder_name
    if folder.exists():
        sys.exit(f"{folder.relative_to(ROOT)} already exists. Use: python tracker.py log {folder_name}")
    folder.mkdir(parents=True)

    today = date.today().isoformat()
    meta = {
        "title": title, "platform": platform, "number": number, "link": link,
        "difficulty": difficulty, "rating": rating, "flags": flags, "status": status,
        "topics": topics, "language": language, "time_minutes": minutes,
        "attempts": 1, "date": today, "first_date": today,
    }
    _, body = parse(TEMPLATE.read_text(encoding="utf-8"))
    body = body.replace("{{title}}", title).replace("{{link}}", link or "_no link_")
    body = body.rstrip() + "\n" + attempt_row(today, minutes, rating, flags, status) + "\n"
    (folder / "notes.md").write_text(dump(meta, body), encoding="utf-8")

    ext = EXTENSIONS.get(language, "txt")
    solution = folder / f"solution.{ext}"
    if args.code:
        src = Path(args.code).expanduser()
        if not src.is_file():
            sys.exit(f"Can't find {src}")
        shutil.copy(src, folder / f"solution{src.suffix or '.' + ext}")
    else:
        c = COMMENT.get(ext, "//")
        solution.write_text(f"{c} {title}\n{c} {link}\n\n", encoding="utf-8")

    rebuild_index(quiet=True)
    rel = folder.relative_to(ROOT)
    print(f"\nCreated {rel}/")
    print(f"  1. Paste the problem statement into {rel}/notes.md")
    print(f"  2. Paste your code into {rel}/solution.{ext}" if not args.code else "  2. Your code was copied in.")
    print("  3. Fill in Mistakes and What I learned while it's fresh.")


def attempt_row(day, minutes, rating, flags, status):
    return f"| {day} | {minutes} min | {rating}/5 | {', '.join(flags) or '-'} | {status} |  |"


def cmd_log(args):
    p = find(args.problem)
    print(f"New attempt at: {p.get('title')}  (attempt #{p.get('attempts', 1) + 1})\n")
    rating = ask_int("How hard was it for YOU this time", p.get("rating", 3), 1, 5)
    flags = ask_flags("solo")
    status = ask("Status", "solved", STATUSES)
    minutes = ask_int("Minutes spent", p.get("time_minutes", 30), 0, 1000)
    today = date.today().isoformat()

    body = p["_body"].rstrip() + "\n" + attempt_row(today, minutes, rating, flags, status) + "\n"
    meta = {k: v for k, v in p.items() if not k.startswith("_")}
    meta.update(rating=rating, flags=flags, status=status, time_minutes=minutes,
                attempts=p.get("attempts", 1) + 1, date=today)
    (p["_path"] / "notes.md").write_text(dump(meta, body), encoding="utf-8")
    rebuild_index(quiet=True)
    print(f"\nLogged. Add any new mistakes to {p['_path'].relative_to(ROOT)}/notes.md")


def filtered(args):
    items = load_all()
    if getattr(args, "flag", None):
        items = [p for p in items if args.flag in p.get("flags", [])]
    if getattr(args, "difficulty", None):
        items = [p for p in items if p.get("difficulty") == args.difficulty]
    if getattr(args, "topic", None):
        items = [p for p in items if args.topic.lower() in p.get("topics", [])]
    if getattr(args, "platform", None):
        items = [p for p in items if p.get("platform") == args.platform]
    if getattr(args, "min_rating", None):
        items = [p for p in items if p.get("rating", 0) >= args.min_rating]
    return items


def cmd_list(args):
    items = sorted(filtered(args), key=lambda p: p.get("date", ""), reverse=True)
    if not items:
        print("Nothing matches.")
        return
    for p in items:
        print(f"{p.get('date', ''):<11} {p.get('difficulty', ''):<7} {dots(p.get('rating', 0))}  "
              f"{p['_id']:<45} {', '.join(p.get('flags', []))}")


def needs_review(p):
    flags = set(p.get("flags", []))
    return (bool(flags & {"revisit", "solution", "hint", "timeout"})
            or p.get("rating", 0) >= 4 or p.get("status") != "solved")


def cmd_review(args):
    items = sorted((p for p in load_all() if needs_review(p)), key=lambda p: p.get("date", ""))
    if not items:
        print("Nothing to review. Nice.")
        return
    print("Redo these from a blank file, oldest first:\n")
    for p in items[: args.n]:
        reasons = [f for f in p.get("flags", []) if f in ("revisit", "solution", "hint", "timeout")]
        if p.get("rating", 0) >= 4:
            reasons.append(f"felt {p['rating']}/5")
        if p.get("status") != "solved":
            reasons.append(p.get("status", ""))
        print(f"  {p.get('date', ''):<11} {p['_id']:<45} {', '.join(reasons)}")
    print("\nAfter redoing one: python tracker.py log <problem>")


def mistakes_of(p):
    """Bullets under '## Mistakes'. A bullet can start with a [tag]."""
    m = re.search(r"^## Mistakes\s*\n(.*?)(?=^## |\Z)", p["_body"], re.S | re.M)
    if not m:
        return []
    out = []
    section = re.sub(r"<!--.*?-->", "", m.group(1), flags=re.S)  # ignore the template's examples
    for line in section.splitlines():
        line = line.strip()
        if not line.startswith(("-", "*")):
            continue
        text = line[1:].strip()
        if not text or text.startswith("<!--"):
            continue
        tag = re.match(r"\[([^\]]+)\]\s*(.*)", text)
        out.append((tag.group(1).lower(), tag.group(2)) if tag else ("untagged", text))
    return out


def cmd_mistakes(args):
    groups = {}
    for p in load_all():
        for tag, text in mistakes_of(p):
            groups.setdefault(tag, []).append((p, text))
    if not groups:
        print("No mistakes logged yet. Add bullets under '## Mistakes' in a notes.md, like:")
        print("  - [nullptr] didn't check head before head->next")
        return
    for tag, rows in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        if args.tag and tag != args.tag.lower():
            continue
        print(f"\n[{tag}]  x{len(rows)}")
        for p, text in rows:
            print(f"  - {text}   ({p['_id']})")


def streak(items):
    days = set()
    for p in items:
        days.update(re.findall(r"^\| (\d{4}-\d{2}-\d{2}) \|", p["_body"], re.M))
    cur, d = 0, date.today()
    if d.isoformat() not in days:
        d -= timedelta(days=1)  # today not logged yet doesn't break the streak
    while d.isoformat() in days:
        cur += 1
        d -= timedelta(days=1)
    return cur, len(days)


def summary(items):
    n = len(items)
    if not n:
        return None
    diff = Counter(p.get("difficulty", "none") for p in items)
    solo = sum("solo" in p.get("flags", []) for p in items)
    avg = sum(p.get("rating", 0) for p in items) / n
    topics = Counter(t for p in items for t in p.get("topics", []))
    tags = Counter(tag for p in items for tag, _ in mistakes_of(p))
    cur, active = streak(items)
    return dict(n=n, diff=diff, solo=solo, avg=avg, topics=topics, tags=tags,
                streak=cur, active=active, review=sum(needs_review(p) for p in items))


def cmd_stats(args):
    s = summary(load_all())
    if not s:
        print("No problems yet. Start with: python tracker.py add")
        return
    print(f"Problems:        {s['n']}  (easy {s['diff']['easy']}, medium {s['diff']['medium']}, "
          f"hard {s['diff']['hard']}, other {s['diff']['none']})")
    print(f"Solved solo:     {s['solo']} ({s['solo'] * 100 // s['n']}%)")
    print(f"Avg felt rating: {s['avg']:.1f}/5")
    print(f"Streak:          {s['streak']} day(s), {s['active']} active day(s) total")
    print(f"To review:       {s['review']}")
    if s["topics"]:
        print("Top topics:      " + ", ".join(f"{t} ({c})" for t, c in s["topics"].most_common(6)))
    if s["tags"]:
        print("Top mistakes:    " + ", ".join(f"{t} ({c})" for t, c in s["tags"].most_common(5)))


def dots(r):
    r = max(0, min(5, int(r or 0)))
    return "●" * r + "○" * (5 - r)


ROW = re.compile(r"^\| (\d{4}-\d{2}-\d{2}) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \|\s*$", re.M)


def attempts_of(p):
    out = []
    for d, t, r, f, s, n in ROW.findall(p["_body"]):
        out.append({
            "date": d,
            "time_minutes": int(re.sub(r"\D", "", t) or 0),
            "rating": int(r.split("/")[0]) if r.split("/")[0].isdigit() else 0,
            "flags": [x.strip() for x in f.split(",") if x.strip() and x.strip() != "-"],
            "status": s.strip(),
            "notes": n.strip(),
        })
    return out


def to_json(p):
    """The shape the website reads (problems.json)."""
    d = {k: v for k, v in p.items() if not k.startswith("_")}
    code = next((f.name for f in sorted(p["_path"].glob("solution.*"))), None)
    d.update(id=p["_id"], path=p["_path"].relative_to(ROOT).as_posix(), solution=code,
             mistakes=[{"tag": t, "text": x} for t, x in mistakes_of(p)], log=attempts_of(p))
    return d


def rebuild_index(quiet=False):
    items = sorted(load_all(), key=lambda p: (p.get("date", ""), p["_id"]), reverse=True)
    (ROOT / "problems.json").write_text(
        json.dumps({"problems": [to_json(p) for p in items]}, indent=1, ensure_ascii=False) + "\n",
        encoding="utf-8")
    s = summary(items)
    out = [START, ""]
    if not s:
        out.append("_No problems logged yet. Run `python tracker.py add` to log your first one._")
    else:
        out += [
            f"**{s['n']} problems** · easy {s['diff']['easy']} · medium {s['diff']['medium']} · "
            f"hard {s['diff']['hard']} · other {s['diff']['none']}  ",
            f"Solved solo: **{s['solo'] * 100 // s['n']}%** · Avg felt rating: **{s['avg']:.1f}/5** · "
            f"Streak: **{s['streak']} day(s)** · To review: **{s['review']}**",
            "",
        ]
        if s["tags"]:
            out += ["Most common mistakes: " + ", ".join(f"`{t}` ×{c}" for t, c in s["tags"].most_common(5)), ""]
        out += ["| Date | Problem | Difficulty | Felt | Flags | Topics | Tries | Code |",
                "| --- | --- | --- | --- | --- | --- | --- | --- |"]
        for p in items:
            rel = p["_path"].relative_to(ROOT).as_posix()
            code = next((f.name for f in sorted(p["_path"].glob("solution.*"))), None)
            title = p.get("title", p["_id"])
            if p.get("number"):
                title = f"{p['number']}. {title}"
            out.append(
                f"| {p.get('date', '')} | [{title}]({rel}/notes.md) | {p.get('difficulty', '')} | "
                f"{dots(p.get('rating', 0))} | {', '.join(p.get('flags', []))} | "
                f"{', '.join(p.get('topics', []))} | {p.get('attempts', 1)} | "
                + (f"[{code}]({rel}/{code})" if code else "") + " |")
    out += ["", END]
    block = "\n".join(out)

    text = README.read_text(encoding="utf-8") if README.exists() else f"# Coding Tracker\n\n{START}\n{END}\n"
    if START in text and END in text:
        text = text[: text.index(START)] + block + text[text.index(END) + len(END):]
    else:
        text = text.rstrip() + "\n\n" + block + "\n"
    README.write_text(text, encoding="utf-8")
    if not quiet:
        print(f"README.md updated ({len(items)} problems).")


def main():
    ap = argparse.ArgumentParser(description="Track the coding problems you solve.")
    sub = ap.add_subparsers(dest="cmd", required=True)

    a = sub.add_parser("add", help="log a new problem")
    a.add_argument("--code", help="path to a solution file to copy in")
    a.set_defaults(func=cmd_add)

    l = sub.add_parser("log", help="record another attempt at a problem")
    l.add_argument("problem", help="folder name, id, or part of the title")
    l.set_defaults(func=cmd_log)

    ls = sub.add_parser("list", help="list problems")
    ls.add_argument("--flag", choices=list(FLAGS))
    ls.add_argument("--difficulty", choices=DIFFICULTIES)
    ls.add_argument("--topic")
    ls.add_argument("--platform")
    ls.add_argument("--min-rating", type=int, dest="min_rating")
    ls.set_defaults(func=cmd_list)

    r = sub.add_parser("review", help="problems worth redoing")
    r.add_argument("-n", type=int, default=10, help="how many to show")
    r.set_defaults(func=cmd_review)

    m = sub.add_parser("mistakes", help="mistakes grouped by tag")
    m.add_argument("--tag")
    m.set_defaults(func=cmd_mistakes)

    sub.add_parser("stats", help="summary numbers").set_defaults(func=cmd_stats)
    sub.add_parser("index", help="rebuild README table").set_defaults(func=lambda a: rebuild_index())

    args = ap.parse_args()
    try:
        sys.stdout.reconfigure(encoding="utf-8")  # so ●○ print on Windows terminals
    except (AttributeError, ValueError):
        pass
    try:
        args.func(args)
    except (KeyboardInterrupt, EOFError):
        print("\nCancelled.")


if __name__ == "__main__":
    main()
