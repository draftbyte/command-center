#!/usr/bin/env python3
"""DraftByte Command Center — data sync generator (stdlib only).

(a) Fetches GitHub API for account ``draftbyte`` and builds ``state.json``
    (schema ``command-center.state/v1``). ETag-friendly; on rate-limit errors
    falls back to the last-good state file.
(b) Copies static site files into the output directory (default ``docs/``).

CLI:
    python generate.py                     # build from live GitHub API
    python generate.py --snapshot FILE     # build from a fixture JSON (for tests)
    python generate.py --output-dir DIR    # custom output dir (default docs/)

This script only writes files; commits are done by CI.
"""

import argparse
import json
import os
import shutil
import sys
import urllib.error
import urllib.request

GITHUB_ACCOUNT = os.environ.get("GITHUB_ACCOUNT", "draftbyte")
GITHUB_API = "https://api.github.com"
STATE_SCHEMA = "command-center.state/v1"
AGENTS_SCHEMA = "command-center.agents/v1"

STATIC_FILES = ["index.html", "style.css", "app.js"]

PER_PAGE = 100


# ---------------------------------------------------------------- HTTP helpers
def _github_request(url, token, etag=None):
    """Perform a GET against the GitHub API. Returns (data, etag, status).

    status is 200 on success, 304 on not-modified, 403 on rate limit.
    Raises urllib errors upward only for non-HTTP failures.
    """
    req = urllib.request.Request(url)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("User-Agent", "draftbyte-command-center")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    if etag:
        req.add_header("If-None-Match", etag)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = resp.read()
            return json.loads(body.decode("utf-8")), resp.headers.get("ETag"), resp.status
    except urllib.error.HTTPError as e:
        if e.code in (304, 403):
            return None, None, e.code
        raise


# ------------------------------------------------------- GitHub data fetching
def fetch_user(token):
    data, _, _ = _github_request(f"{GITHUB_API}/users/{GITHUB_ACCOUNT}", token)
    if not data:
        return {"login": GITHUB_ACCOUNT, "name": GITHUB_ACCOUNT}
    return {"login": data.get("login", GITHUB_ACCOUNT), "name": data.get("name") or data.get("login", "")}


def _fetch_all_pages(path, token, limit=10):
    items = []
    for page in range(1, limit + 1):
        data, _, status = _github_request(f"{GITHUB_API}{path}{'&' if '?' in path else '?'}per_page={PER_PAGE}&page={page}", token)
        if isinstance(data, dict):  # list-wrapping endpoints (check-runs, runs, ...)
            data = data.get("check_runs") or data.get("workflow_runs") or data.get("workflows")
        if status != 200 or not isinstance(data, list) or not data:
            break
        items.extend(data)
        if len(data) < PER_PAGE:
            break
    return items


def _commit_events_30d(token):
    events = _fetch_all_pages(f"/users/{GITHUB_ACCOUNT}/events", token, limit=3)
    import datetime
    cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=30)
    count = 0
    for ev in events:
        created = ev.get("created_at")
        if not created or ev.get("type") not in ("PushEvent", "CreateEvent", "CommitCommentEvent"):
            continue
        try:
            when = datetime.datetime.fromisoformat(created.replace("Z", "+00:00"))
        except ValueError:
            continue
        if when >= cutoff and ev.get("type") == "PushEvent":
            count += len(ev.get("payload", {}).get("commits", []))
    return count


def _commits_30d_per_repo(token, raw_repos):
    """Count pushes in the last 30 days by querying each repo's commits (public)."""
    import datetime
    cutoff = (datetime.datetime.now(datetime.timezone.utc)
              - datetime.timedelta(days=30)).isoformat().replace("+00:00", "Z")
    total = 0
    for repo in raw_repos:
        name = repo.get("name", "")
        if not name:
            continue
        commits = _fetch_all_pages(
            f"/repos/{GITHUB_ACCOUNT}/{name}/commits?since={cutoff}", token, limit=1,
        )
        total += len(commits)
    return total


def build_repo_entry(repo, token):
    name = repo.get("name", "")
    entry = {
        "name": name,
        "description": repo.get("description") or "",
        "language": repo.get("language") or "",
        "topics": repo.get("topics") or [],
        "stars": repo.get("stargazers_count", 0),
        "forks": repo.get("forks_count", 0),
        "pushed_at": repo.get("pushed_at"),
        "open_issues": repo.get("open_issues_count", 0),
        "releases": {"count": 0, "latest": None},
        "ci": {"last_run": None},
    }
    releases = _fetch_all_pages(f"/repos/{GITHUB_ACCOUNT}/{name}/releases", token, limit=1)
    if releases:
        entry["releases"]["count"] = len(releases)
        latest = releases[0]
        entry["releases"]["latest"] = {
            "tag": latest.get("tag_name"),
            "published_at": latest.get("published_at"),
        }
    # CI: check-runs for the default branch (public data, readable cross-repo),
    # falling back to the Actions runs endpoint when available.
    default_branch = repo.get("default_branch") or "main"
    checks = _fetch_all_pages(
        f"/repos/{GITHUB_ACCOUNT}/{name}/commits/{default_branch}/check-runs", token, limit=1,
    )
    if not checks:
        runs = _fetch_all_pages(f"/repos/{GITHUB_ACCOUNT}/{name}/actions/runs", token, limit=1)
        if runs:
            run = runs[0]
            entry["ci"]["last_run"] = {
                "status": run.get("status"),
                "conclusion": run.get("conclusion"),
                "created_at": run.get("created_at"),
            }
            return entry
    if checks:
        run = checks[0]
        entry["ci"]["last_run"] = {
            "status": run.get("status"),
            "conclusion": run.get("conclusion"),
            "created_at": run.get("started_at"),
        }
    return entry


def build_state(token, repos_data=None):
    """Build the state dict. repos_data overrides fetching (fixture mode)."""
    import datetime
    user = fetch_user(token)
    if repos_data is None:
        raw_repos = _fetch_all_pages(f"/users/{GITHUB_ACCOUNT}/repos", token)
        repos = [build_repo_entry(r, token) for r in raw_repos]
    else:
        repos = [build_repo_entry(r, token) for r in repos_data]
    commits_30d = (
        _commits_30d_per_repo(token, raw_repos) if repos_data is None else 0
    )
    release_count = sum(r["releases"]["count"] for r in repos)
    return {
        "schema": STATE_SCHEMA,
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
        "account": user,
        "repos": repos,
        "totals": {
            "repos": len(repos),
            "commits_30d": commits_30d,
            "releases": release_count,
        },
    }


def write_state_atomic(path, state):
    """Write state JSON atomically so CI/concurrent readers never see partial files."""
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = f"{path}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2, sort_keys=False)
        f.write("\n")
    os.replace(tmp, path)


# ------------------------------------------------------- agents (fixture only)
def write_agents_stub(path):
    """Write initial agents.json with an empty agents array (honest empty state)."""
    payload = {
        "schema": AGENTS_SCHEMA,
        "generated_at": None,
        "agents": [],
    }
    write_state_atomic(path, payload)


# ------------------------------------------------------------- static copying
def copy_static(src_dir, out_dir):
    for name in STATIC_FILES:
        src = os.path.join(src_dir, name)
        if os.path.isfile(src):
            os.makedirs(out_dir, exist_ok=True)
            shutil.copy2(src, os.path.join(out_dir, name))


# --------------------------------------------------------------- rate limit
def handle_rate_limit(state_path):
    """On rate limit, keep the last-good state.json if present. Returns bool (kept)."""
    if os.path.isfile(state_path):
        try:
            with open(state_path, "r", encoding="utf-8") as f:
                json.load(f)
            print(f"Rate limited; keeping last-good {state_path}", file=sys.stderr)
            return True
        except (json.JSONDecodeError, OSError):
            pass
    print("Rate limited and no last-good state available", file=sys.stderr)
    return False


# ------------------------------------------------------------------- main
def main(argv=None):
    ap = argparse.ArgumentParser(description="DraftByte Command Center data generator")
    ap.add_argument("--snapshot", metavar="FILE", help="build from fixture JSON instead of GitHub API")
    ap.add_argument("--output-dir", default="docs", help="output directory (default docs/)")
    ap.add_argument("--data-dir", default=None, help="data subdir inside output dir (default <output>/data)")
    ap.add_argument("--skip-static", action="store_true", help="do not copy static files")
    args = ap.parse_args(argv)

    src_dir = os.path.dirname(os.path.abspath(__file__))
    out_dir = args.output_dir
    data_dir = args.data_dir or os.path.join(out_dir, "data")

    if args.snapshot:
        with open(args.snapshot, "r", encoding="utf-8") as f:
            fixture = json.load(f)
        repos_data = fixture.get("repos")
        state = {
            "schema": STATE_SCHEMA,
            "generated_at": fixture.get("generated_at") or fixture.get("_fixed_generated_at"),
            "account": fixture.get("account", {"login": GITHUB_ACCOUNT, "name": GITHUB_ACCOUNT}),
            "repos": [],
            "totals": fixture.get("totals") or {},
        }
        for r in repos_data or []:
            state["repos"].append({
                "name": r.get("name", ""),
                "description": r.get("description") or "",
                "language": r.get("language") or "",
                "topics": r.get("topics") or [],
                "stars": r.get("stars", 0),
                "forks": r.get("forks", 0),
                "pushed_at": r.get("pushed_at"),
                "open_issues": r.get("open_issues", 0),
                "releases": r.get("releases") or {"count": 0, "latest": None},
                "ci": r.get("ci") or {"last_run": None},
            })
        if not state["totals"]:
            state["totals"] = {
                "repos": len(state["repos"]),
                "commits_30d": fixture.get("commits_30d", 0),
                "releases": sum(r["releases"]["count"] for r in state["repos"]),
            }
    else:
        token = os.environ.get("GITHUB_TOKEN")
        try:
            state = build_state(token)
        except urllib.error.HTTPError as e:
            if e.code == 403:
                if not handle_rate_limit(os.path.join(data_dir, "state.json")):
                    return 2
                if not args.skip_static:
                    copy_static(src_dir, out_dir)
                return 0
            raise

    write_state_atomic(os.path.join(data_dir, "state.json"), state)
    agents_path = os.path.join(data_dir, "agents.json")
    if not os.path.isfile(agents_path):
        write_agents_stub(agents_path)
    if not args.skip_static:
        copy_static(src_dir, out_dir)
    print(f"Wrote {data_dir}/state.json ({len(state['repos'])} repos)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
