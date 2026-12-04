---
name: daily-log
description: Document a daily internship log (บันทึกประจำวัน) for MANGO VPN in both Thai and English, driven primarily by the 16-week co-op plan (project-timeline-16w.md) and supported by git commit snippets. Use when asked to write, backfill, or update a daily log.
---

Create two verified daily log files for the target date under `/mnt/nvme/Projects/Trainee/Mango_VPN_Personal/docs/personal/daily logs/` in the matching zero-padded week subdirectory (`week-XX`, e.g., `week-01` for `2026-11-09`–`2026-11-13`):
- **Thai version**: save to `th/week-XX/daily-log-YYYY-MM-DD-Wan.txt` using [`TEMPLATE.txt`](TEMPLATE.txt)
- **English version**: save to `en/week-XX/daily-log-YYYY-MM-DD-Wan.en.txt` using [`TEMPLATE.en.txt`](TEMPLATE.en.txt)

Always keep the Thai log in `th/week-XX/` and the English log in `en/week-XX/` (create `week-XX/` on demand when entering a new week).

## Paths and Constants

- **16-week timeline (primary source)**: `/mnt/nvme/Projects/Trainee/Mango_VPN_Personal/docs/personal/project-timeline-16w.md`
- **Personal docs repo**: `/mnt/nvme/Projects/Trainee/Mango_VPN_Personal`
- **Output directories**: `/mnt/nvme/Projects/Trainee/Mango_VPN_Personal/docs/personal/daily logs/th/week-XX/` (Thai) and `/mnt/nvme/Projects/Trainee/Mango_VPN_Personal/docs/personal/daily logs/en/week-XX/` (English)
- **Codebase repo (supporting snippets)**: `/mnt/nvme/Projects/Trainee/Mango_VPN_Trainee`
- **Internship start**: `2026-11-09` (Week 1, Day 1 — Monday). Calculate `สัปดาห์ที่ X วันที่ Y` from Mon–Fri weeks starting `2026-11-09`.
- **Author filter**: `sobreeh\|SobreeH\|Wansobree` (excludes teammate Rain).

## Step 1: Gather Plan & Commit Snippets

Determine the target date `YYYY-MM-DD` (default: today) and compute `สัปดาห์ที่ X วันที่ Y`. Collect:

1. **16-week timeline (main driver)**: Read the matching week (`สัปดาห์ที่ X`) and monthly table row in `project-timeline-16w.md` to establish the day's core tasks, deliverables, and learning scope.
2. **Previous day's continuity**: Find the most recent file across `daily logs/th/week-*/` (supporting both `daily-log-YYYY-MM-DD-Wan.txt` and the legacy `daily-log-DD-MM-YYYY-wan.txt` naming) and read its `10. พรุ่งนี้จะทำอะไรต่อ` section. When a matching English log `daily logs/en/week-XX/daily-log-YYYY-MM-DD-Wan.en.txt` exists for the same date, read its `10. Plan for Tomorrow` section as well.
3. **Git commit snippets (supporting evidence)**: Run a concise log query for the target date (and optionally nearby commits if backfilling):
   ```bash
   git -C /mnt/nvme/Projects/Trainee/Mango_VPN_Trainee log --all --author="sobreeh\|SobreeH\|Wansobree" --since="YYYY-MM-DD 00:00:00" --until="YYYY-MM-DD 23:59:59" --oneline --no-merges
   ```
   If commits exist, inspect `--stat` or brief commit snippets only as needed to cite real files, modules, and commit hashes.

Completion criterion: Timeline section, previous log continuity, and git commit snippets are inspected before contacting the user.

## Step 2: Confirm Framing (One Check-In, in English)

Communicate with the user **in English**. Present a brief summary of:
- The matching week's focus from `project-timeline-16w.md` (summarized in English) and yesterday's Section 10 plan, and
- Any git commit snippets found for `YYYY-MM-DD` (or note that none were found).

Then ask one concise numbered batch **in English** for details not in the timeline/commits:
1. **Timeline focus**: Which tasks from Week `X` should be emphasized today (plus any extra/shifted items)?
2. **Non-git work**: Meetings, research, reviews, or mentor discussions (`พี่แพท`) today?
3. **Blockers / Questions**: Any doubts (Section 5), blockers (Section 6), or help needed (Section 9)?
4. **AI usage & Hours**: What AI helped with today (Section 7), working hours if different from `08:30 - 17:30`, and `Submission Time`. `Submission Time` **always** defaults to the end of `Working Time` (e.g., `17:30` when `Working Time` is `08:30 - 17:30`, or else the end time of any custom working hours) for **both same-day and backfill logs**.
5. **Self-reflection**: Score `1–5` and a short reason.

Wait for the user's reply before writing the file.

## Step 3: Draft, Verify, and Save (Thai + English)

Create **both** versions anchored to `project-timeline-16w.md` and backed by git commit snippets:
- **Thai version**: Fill [`TEMPLATE.txt`](TEMPLATE.txt) in natural, concrete Thai and save as `daily logs/th/week-XX/daily-log-YYYY-MM-DD-Wan.txt`.
- **English version**: Fill [`TEMPLATE.en.txt`](TEMPLATE.en.txt) in clear, concrete English (matching the same facts, outcomes, and references) and save as `daily logs/en/week-XX/daily-log-YYYY-MM-DD-Wan.en.txt`. Reference recent `daily logs/en/week-*/daily-log-YYYY-MM-DD-Wan.en.txt` files when needed to keep English terminology, project naming, and tone consistent across days.

For both files:
- Structure Sections `1`–`4` and `10` primarily around the week's planned milestones in `project-timeline-16w.md`, weaving in concrete commit snippets (changed files, commit hashes, implemented modules) for Sections `2`, `3`, and `8`.
- Populate every section (`1`–`10`) — write `"ไม่มี"` / `"ยังไม่มี"` (Thai) or `"None"` / `"None yet"` (English) when empty, leaving zero blank sections.
- Distinguish verified commit/file facts from planned or unverified items.
- Always set `Submission Time` to the end of `Working Time` (`17:30` for the default `08:30 - 17:30`, or the end time of any custom working hours), including for backfilled logs.
- Scan both drafts for secrets, tokens, keys, `.env` values, or private credentials.
- Check `[x]` on every item in the checklist (`Checklist ก่อนส่ง` / `Pre-Submission Checklist`) that passes verification.
- Leave both files unstaged in `Mango_VPN_Personal` for the user to review, commit, or push.

Completion criterion: Both files saved at the exact paths, all 10 sections populated in each, zero leaked secrets, and checklists verified.
