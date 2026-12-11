#!/usr/bin/env python3
"""MANGO VPN — Cross-Platform Semi-Autonomous Frontier & Peer-Check Inspector.

Works on Windows (`python` / `python3`) and Linux (`python3`) using only the
Python standard library + authenticated `gh` CLI.

Outputs:
  1. Partner PRs awaiting async verification (`needs-peer-check`)
  2. Active developer's in-progress assigned issues
  3. Ordered `ready-for-agent` frontier issues (`0` open blockers, unassigned)
  4. Blocked queue on the developer's track
  5. Human checkpoints (`ready-for-human` / `needs-info`) and open Phase Maps
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from typing import Any

DEV_TRACKS: dict[str, dict[str, Any]] = {
    "Muhammadfarid09": {
        "name": "Rain",
        "track_label": "track:a",
        "partner": "SobreeH",
        "allowed_dirs": ["apps/companion/**", "theme/**"],
    },
    "SobreeH": {
        "name": "Sobree",
        "track_label": "track:b",
        "partner": "Muhammadfarid09",
        "allowed_dirs": ["infra/**", "lab/**"],
    },
}

GRAPHQL_QUERY = """
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: 100, orderBy: {field: CREATED_AT, direction: ASC}) {
      nodes {
        number
        title
        url
        labels(first: 20) {
          nodes { name }
        }
        assignees(first: 10) {
          nodes { login }
        }
        parent {
          number
          title
        }
        blockedBy(first: 30) {
          nodes {
            number
            title
            state
          }
        }
        timelineItems(itemTypes: [REOPENED_EVENT], first: 10) {
          totalCount
        }
      }
    }
    pullRequests(labels: ["needs-peer-check"], first: 30, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number
        title
        url
        state
        merged
        author { login }
        labels(first: 15) {
          nodes { name }
        }
      }
    }
  }
}
"""


def run_gh(args: list[str]) -> str:
    proc = subprocess.run(
        ["gh", *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout).strip()
        raise RuntimeError(f"gh {' '.join(args)} failed: {err}")
    return proc.stdout.strip()


def resolve_repo(explicit_repo: str | None) -> tuple[str, str]:
    repo_full = explicit_repo or run_gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"])
    if "/" not in repo_full:
        raise RuntimeError(f"Invalid repository identifier: {repo_full}")
    owner, name = repo_full.split("/", 1)
    return owner.strip(), name.strip()


def resolve_actor(explicit_user: str | None, explicit_track: str | None) -> tuple[str, str, str | None]:
    login = explicit_user or run_gh(["api", "user", "--jq", ".login"])
    if explicit_track in ("a", "track:a"):
        track_label = "track:a"
        partner = "SobreeH" if login == "Muhammadfarid09" else None
    elif explicit_track in ("b", "track:b"):
        track_label = "track:b"
        partner = "Muhammadfarid09" if login == "SobreeH" else None
    elif explicit_track == "all":
        track_label = "all"
        partner = DEV_TRACKS.get(login, {}).get("partner")
    elif login in DEV_TRACKS:
        track_label = DEV_TRACKS[login]["track_label"]
        partner = DEV_TRACKS[login]["partner"]
    else:
        track_label = "all"
        partner = None
    return login, track_label, partner


def matches_track(labels: set[str], track_label: str) -> bool:
    if track_label == "all":
        return True
    if track_label in labels:
        return True
    # Shared tickets without a specific track label belong to both queues
    if "shared-contract" in labels and "track:a" not in labels and "track:b" not in labels:
        return True
    return False


def compute_frontier(owner: str, name: str, login: str, track_label: str, partner: str | None) -> dict[str, Any]:
    raw = run_gh([
        "api",
        "graphql",
        "-f",
        f"query={GRAPHQL_QUERY}",
        "-F",
        f"owner={owner}",
        "-F",
        f"name={name}",
    ])
    payload = json.loads(raw)
    repo_data = payload["data"]["repository"]

    peer_check_prs: list[dict[str, Any]] = []
    for pr in repo_data["pullRequests"]["nodes"]:
        author_login = (pr.get("author") or {}).get("login", "")
        if author_login and author_login != login:
            peer_check_prs.append({
                "number": pr["number"],
                "title": pr["title"],
                "url": pr["url"],
                "state": "MERGED" if pr.get("merged") else pr["state"],
                "author": author_login,
                "labels": [n["name"] for n in (pr.get("labels") or {}).get("nodes", [])],
            })

    maps: list[dict[str, Any]] = []
    in_progress: list[dict[str, Any]] = []
    ready_frontier: list[dict[str, Any]] = []
    blocked_queue: list[dict[str, Any]] = []
    human_checkpoints: list[dict[str, Any]] = []

    for node in repo_data["issues"]["nodes"]:
        labels = {n["name"] for n in (node.get("labels") or {}).get("nodes", [])}
        assignees = [a["login"] for a in (node.get("assignees") or {}).get("nodes", [])]
        open_blockers = [
            {"number": b["number"], "title": b["title"]}
            for b in (node.get("blockedBy") or {}).get("nodes", [])
            if b.get("state") == "OPEN"
        ]
        parent = node.get("parent")
        reopen_count = int((node.get("timelineItems") or {}).get("totalCount", 0))

        item = {
            "number": node["number"],
            "title": node["title"],
            "url": node["url"],
            "labels": sorted(labels),
            "assignees": assignees,
            "parent_map": parent["number"] if parent else None,
            "parent_map_title": parent["title"] if parent else None,
            "open_blockers": open_blockers,
            "reopen_count": reopen_count,
            "requires_shared_review": "shared-contract" in labels,
        }

        if "wayfinder:map" in labels:
            maps.append(item)
            continue

        if not matches_track(labels, track_label):
            continue

        if "ready-for-human" in labels or "needs-info" in labels:
            human_checkpoints.append(item)
            continue

        if login in assignees:
            in_progress.append(item)
            continue

        if assignees:
            # Claimed by partner; skip
            continue

        if open_blockers:
            blocked_queue.append(item)
            continue

        if "ready-for-agent" in labels:
            ready_frontier.append(item)

    next_ticket = in_progress[0] if in_progress else (ready_frontier[0] if ready_frontier else None)

    return {
        "repository": f"{owner}/{name}",
        "active_user": login,
        "track": track_label,
        "partner": partner,
        "allowed_directories": DEV_TRACKS.get(login, {}).get("allowed_dirs", []),
        "open_phase_maps": maps,
        "peer_check_prs": peer_check_prs,
        "in_progress": in_progress,
        "ready_frontier": ready_frontier,
        "blocked_queue": blocked_queue,
        "human_checkpoints": human_checkpoints,
        "next_ticket": next_ticket,
    }


def print_human_report(report: dict[str, Any]) -> None:
    print(f"=== MANGO VPN Semi-Autonomous Frontier ({report['repository']}) ===")
    print(
        f"Developer : @{report['active_user']} | Track: {report['track']} "
        f"| Allowed: {', '.join(report['allowed_directories']) or 'shared'}"
    )
    print()

    print(f"1. Partner PRs Awaiting Async Peer Check (needs-peer-check): {len(report['peer_check_prs'])}")
    for pr in report["peer_check_prs"]:
        print(f"   - PR #{pr['number']} [{pr['state']}] (@{pr['author']}): {pr['title']} ({pr['url']})")

    print(f"\n2. In-Progress Assigned Tickets (@{report['active_user']}): {len(report['in_progress'])}")
    for iss in report["in_progress"]:
        print(f"   - #{iss['number']} (Map #{iss['parent_map']}, reopens={iss['reopen_count']}): {iss['title']}")

    print(f"\n3. Unblocked Ready-for-Agent Frontier: {len(report['ready_frontier'])}")
    for iss in report["ready_frontier"]:
        shared_tag = " [SHARED-CONTRACT]" if iss["requires_shared_review"] else ""
        print(f"   - #{iss['number']}{shared_tag} (Map #{iss['parent_map']}): {iss['title']}")

    print(f"\n4. Blocked Track Queue: {len(report['blocked_queue'])}")
    for iss in report["blocked_queue"]:
        blockers_str = ", ".join(f"#{b['number']}" for b in iss["open_blockers"])
        print(f"   - #{iss['number']} (blocked by {blockers_str}): {iss['title']}")

    print(f"\n5. Human Checkpoints (ready-for-human / needs-info): {len(report['human_checkpoints'])}")
    for iss in report["human_checkpoints"]:
        state_str = "UNBLOCKED - ACTION NEEDED" if not iss["open_blockers"] else (
            "waiting on " + ", ".join(f"#{b['number']}" for b in iss["open_blockers"])
        )
        print(f"   - #{iss['number']} [{state_str}]: {iss['title']}")

    print("\n==> Recommended Next Action:")
    if report["peer_check_prs"]:
        pr = report["peer_check_prs"][0]
        print(f"    Verify partner PR #{pr['number']} ({pr['title']}) first and clear 'needs-peer-check'.")
    elif report["next_ticket"]:
        nxt = report["next_ticket"]
        print(f"    Work issue #{nxt['number']}: {nxt['title']}")
    else:
        unblocked_hitl = [h for h in report["human_checkpoints"] if not h["open_blockers"]]
        if unblocked_hitl:
            hitl = unblocked_hitl[0]
            print(f"    PAUSE FOR HUMAN CHECKPOINT #{hitl['number']}: {hitl['title']}")
        else:
            print("    Track frontier is clear. Waiting on upstream blockers or final sign-off.")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Inspect the MANGO VPN semi-autonomous issue frontier and async peer-check queue."
    )
    parser.add_argument("--repo", help="Override owner/repo (default: inferred via gh repo view)")
    parser.add_argument("--user", help="Override GitHub login (default: inferred via gh api user)")
    parser.add_argument("--track", choices=["a", "b", "track:a", "track:b", "all"], help="Override track filter")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON output")
    args = parser.parse_args()

    try:
        owner, name = resolve_repo(args.repo)
        login, track_label, partner = resolve_actor(args.user, args.track)
        report = compute_frontier(owner, name, login, track_label, partner)
    except RuntimeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print_human_report(report)
    return 0


if __name__ == "__main__":
    sys.exit(main())
