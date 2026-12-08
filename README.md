# Coding Tracker

Every problem I solve: the problem, my code, how hard it felt, and what I got wrong.

## Problems

<!-- TRACKER:START -->

_No problems logged yet. Run `python tracker.py add` to log your first one._

<!-- TRACKER:END -->

---

## Website

**https://juhwinel.github.io/coding-tracker/**

Add problems, paste code, rate them, flag them and log mistakes from any device. Every save is a commit to this repo.

Setup, once:

1. **Turn on the site:** repo **Settings → Pages → Build and deployment**. Source: *Deploy from a branch*, branch `main`, folder `/ (root)`, Save. The link above works a minute later.
2. **Connect it to GitHub:** open the site → **Settings**, enter your username, repo name and a token, then follow the steps on that page. The token is a fine-grained token with access to only this repo and **Contents: Read and write**.

Without a token the site is view-only. The token is stored only in that browser, so add it on each of your own devices.

## Terminal

Requires Python 3.9+. No packages to install. Run `git pull` first if you've used the website since your last pull.

### Log a new problem

```bash
python tracker.py add
```

It asks for the title, platform, link, difficulty, topics, language, how hard it felt, flags and time. Then it creates:

```
problems/leetcode/0001-two-sum/
├── notes.md        ← problem statement, approach, mistakes, attempt log
└── solution.cpp    ← your code
```

Paste the problem into `notes.md` and your code into `solution.cpp`. To copy in a file you already wrote:

```bash
python tracker.py add --code ~/Desktop/two_sum.cpp
```

### Redo a problem later

```bash
python tracker.py log two-sum
```

Adds a row to the attempt log and updates the rating and flags, so you can see a problem go from 5/5 to 2/5.

### Find what to practise

```bash
python tracker.py review                   # problems worth redoing, oldest first
python tracker.py mistakes                 # every mistake, grouped by tag, most common first
python tracker.py stats                    # totals, solo %, streak, top topics and mistakes
python tracker.py list --flag revisit      # filter by flag
python tracker.py list --difficulty medium --topic arrays
python tracker.py list --min-rating 4      # everything that felt hard
```

### Save it to GitHub

```bash
git add .
git commit -m "Two Sum"
git push
```

The problem table above updates by itself: `add` and `log` rebuild it, and a GitHub Action rebuilds it on every push in case you edit a `notes.md` by hand. You can also run `python tracker.py index` yourself.

## The fields

| Field | Meaning | Values |
| --- | --- | --- |
| `difficulty` | The platform's official difficulty | `easy`, `medium`, `hard`, `none` |
| `rating` | How hard it felt **to me**, shown as ●●●○○ | `1` (trivial) to `5` (couldn't do it) |
| `flags` | What happened | see below |
| `status` | Where I ended up | `solved`, `partial`, `unsolved` |
| `topics` | Patterns used | anything: `arrays`, `hash-map`, `two-pointers`, `linked-list`, `recursion`, `bfs`… |

| Flag | Meaning |
| --- | --- |
| `solo` | Solved with no help |
| `hint` | Needed a hint |
| `solution` | Looked at the solution |
| `revisit` | Redo this later |
| `timeout` | Went over my time limit |
| `debugged` | Spent a long time debugging |
| `optimal` | Got the optimal solution |

`review` shows anything flagged `revisit`, `hint`, `solution` or `timeout`, rated 4 or 5, or not fully solved.

## Mistakes

Write each mistake as a bullet under `## Mistakes` in `notes.md`, starting with a tag in brackets:

```markdown
- [nullptr] didn't check head before head->next
- [off-by-one] loop ran to i <= n instead of i < n
```

Reuse tags, and `python tracker.py mistakes` will show which mistakes keep coming back.

All the metadata lives at the top of each `notes.md`, so you can edit it by hand at any time.
