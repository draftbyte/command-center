#!/usr/bin/env python3
"""Tests for generate.py — stdlib unittest, data-driven (no hardcoded counts)."""

import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import generate  # noqa: E402

STATE_SCHEMA = "command-center.state/v1"
AGENTS_SCHEMA = "command-center.agents/v1"


def make_fixture(n_repos=4, with_releases=2, with_ci=3):
    repos = []
    for i in range(n_repos):
        r = {
            "name": f"repo-{i}",
            "description": f"fixture repo {i}" if i % 2 else None,
            "language": ["Python", "Go", "JavaScript", None][i % 4],
            "topics": ["cli"] if i < 2 else [],
            "stars": i * 3,
            "forks": i,
            "pushed_at": "2026-12-01T00:00:00Z",
            "open_issues": i,
            "releases": {"count": 0, "latest": None},
            "ci": {"last_run": None},
        }
        if i < with_releases:
            r["releases"] = {
                "count": i + 1,
                "latest": {"tag": f"v0.{i}.0", "published_at": "2026-11-30T00:00:00Z"},
            }
        if i < with_ci:
            r["ci"] = {"last_run": {"status": "completed", "conclusion": "success", "created_at": "2026-12-01T01:00:00Z"}}
        repos.append(r)
    return repos


class StateSchemaTests(unittest.TestCase):
    def run_generate_snapshot(self, repos, extra=None):
        with tempfile.TemporaryDirectory() as tmp:
            fixture = {"account": {"login": "draftbyte", "name": "DraftByte"}, "repos": repos}
            if extra:
                fixture.update(extra)
            fx_path = os.path.join(tmp, "fixture.json")
            with open(fx_path, "w") as f:
                json.dump(fixture, f)
            out = os.path.join(tmp, "out")
            rc = generate.main(["--snapshot", fx_path, "--output-dir", out, "--skip-static"])
            self.assertEqual(rc, 0)
            with open(os.path.join(out, "data", "state.json")) as f:
                return json.load(f), out

    def test_schema_version(self):
        state, _ = self.run_generate_snapshot(make_fixture())
        self.assertEqual(state["schema"], STATE_SCHEMA)

    def test_top_level_keys(self):
        state, _ = self.run_generate_snapshot(make_fixture())
        for key in ("schema", "generated_at", "account", "repos", "totals"):
            self.assertIn(key, state)

    def test_repo_entry_shape(self):
        state, _ = self.run_generate_snapshot(make_fixture())
        for repo in state["repos"]:
            for key in ("name", "description", "language", "topics", "stars",
                        "forks", "pushed_at", "open_issues", "releases", "ci"):
                self.assertIn(key, repo)

    def test_totals_match_repos(self):
        n = 7
        state, _ = self.run_generate_snapshot(make_fixture(n_repos=n))
        self.assertEqual(state["totals"]["repos"], len(state["repos"]))
        self.assertEqual(state["totals"]["repos"], n)

    def test_totals_releases_sum(self):
        state, _ = self.run_generate_snapshot(make_fixture(with_releases=3))
        expected = sum(r["releases"]["count"] for r in state["repos"])
        self.assertEqual(state["totals"]["releases"], expected)

    def test_empty_repos_ok(self):
        state, _ = self.run_generate_snapshot([])
        self.assertEqual(state["repos"], [])
        self.assertEqual(state["totals"]["repos"], 0)

    def test_missing_fields_defaulted(self):
        state, _ = self.run_generate_snapshot([{"name": "bare"}])
        r = state["repos"][0]
        self.assertEqual(r["description"], "")
        self.assertEqual(r["topics"], [])
        self.assertEqual(r["stars"], 0)
        self.assertIsNone(r["releases"]["latest"])


class AgentsFileTests(unittest.TestCase):
    def test_agents_stub_written_with_empty_array(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "out")
            generate.write_agents_stub(os.path.join(out, "agents.json"))
            with open(os.path.join(out, "agents.json")) as f:
                data = json.load(f)
            self.assertEqual(data["schema"], AGENTS_SCHEMA)
            self.assertEqual(data["agents"], [])

    def test_fixture_agents_file_is_kept(self):
        # If agents.json already exists, generate must not overwrite it.
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "out")
            agents_path = os.path.join(out, "agents.json")
            generate.write_agents_stub(agents_path)
            with open(agents_path, "w") as f:
                json.dump({"schema": AGENTS_SCHEMA, "agents": [{"agent_id": "a1", "state": "writing",
                            "fidelity": "verified", "task_title": "t", "detail": {}, "since": "2026-12-01T00:00:00Z"}]}, f)
            fixture = os.path.join(tmp, "fixture.json")
            with open(fixture, "w") as f:
                json.dump({"repos": make_fixture(1)}, f)
            generate.main(["--snapshot", fixture, "--output-dir", out, "--skip-static"])
            with open(agents_path) as f:
                data = json.load(f)
            self.assertEqual(len(data["agents"]), 1)
            self.assertEqual(data["agents"][0]["agent_id"], "a1")

    def test_agents_state_values_are_known(self):
        valid_states = {"thinking", "writing", "testing", "reviewing", "debugging", "idle", "done", "error"}
        valid_fidelity = {"verified", "inferred", "simulated"}
        with tempfile.TemporaryDirectory() as tmp:
            agents = [
                {"agent_id": f"a{i}", "state": s, "fidelity": f, "task_title": "t", "detail": {}, "since": "2026-12-01T00:00:00Z"}
                for i, (s, f) in enumerate(zip(sorted(valid_states), ["verified"] * 4 + ["inferred"] * 2 + ["simulated"] * 2))
            ]
            path = os.path.join(tmp, "agents.json")
            with open(path, "w") as fh:
                json.dump({"schema": AGENTS_SCHEMA, "agents": agents}, fh)
            with open(path) as fh:
                data = json.load(fh)
            self.assertEqual(len(data["agents"]), len(valid_states))
            for a in data["agents"]:
                self.assertIn(a["state"], valid_states)
                self.assertIn(a["fidelity"], valid_fidelity)


class GenerateFunctionTests(unittest.TestCase):
    def test_build_repo_entry_from_fixture_repo(self):
        repo = make_fixture(1)[0]
        repo["name"] = "demo"
        with mock.patch.object(generate, "_fetch_all_pages", return_value=[]):
            entry = generate.build_repo_entry(repo, token=None)
        self.assertEqual(entry["name"], "demo")
        self.assertEqual(entry["stars"], repo["stars"])
        self.assertEqual(entry["releases"], {"count": 0, "latest": None})
        self.assertIsNone(entry["ci"]["last_run"])

    def test_build_repo_entry_with_release_and_ci(self):
        repo = make_fixture(1)[0]
        repo["name"] = "demo"
        repo["releases"] = {"count": 2, "latest": {"tag": "v1.0", "published_at": "2026-12-01T00:00:00Z"}}
        repo["ci"] = {"last_run": {"status": "completed", "conclusion": "failure", "created_at": "2026-12-01T02:00:00Z"}}

        def fake_fetch(path, token, limit=10):
            if "/releases" in path:
                return [{"tag_name": "v1.0", "published_at": "2026-12-01T00:00:00Z"},
                        {"tag_name": "v0.9", "published_at": "2026-11-01T00:00:00Z"}]
            if "/actions/runs" in path:
                return [{"status": "completed", "conclusion": "failure", "created_at": "2026-12-01T02:00:00Z"}]
            return []

        with mock.patch.object(generate, "_fetch_all_pages", side_effect=fake_fetch):
            entry = generate.build_repo_entry(repo, token=None)
        self.assertEqual(entry["releases"]["count"], 2)
        self.assertEqual(entry["releases"]["latest"]["tag"], "v1.0")
        self.assertEqual(entry["ci"]["last_run"]["conclusion"], "failure")

    def test_write_state_atomic_no_tmp_left(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "state.json")
            generate.write_state_atomic(path, {"schema": STATE_SCHEMA, "x": 1})
            self.assertTrue(os.path.isfile(path))
            self.assertFalse(os.path.exists(path + ".tmp"))
            with open(path) as f:
                self.assertEqual(json.load(f)["x"], 1)

    def test_copy_static(self):
        src = os.path.dirname(os.path.abspath(generate.__file__))
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "out")
            generate.copy_static(src, out)
            for name in generate.STATIC_FILES:
                self.assertTrue(os.path.isfile(os.path.join(out, name)), name)

    def test_handle_rate_limit_keeps_last_good(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "state.json")
            generate.write_state_atomic(path, {"schema": STATE_SCHEMA, "generated_at": "2026-01-01T00:00:00Z"})
            self.assertTrue(generate.handle_rate_limit(path))
            with open(path) as f:
                self.assertEqual(json.load(f)["generated_at"], "2026-01-01T00:00:00Z")

    def test_handle_rate_limit_no_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertFalse(generate.handle_rate_limit(os.path.join(tmp, "missing.json")))


class SnapshotCLITests(unittest.TestCase):
    def test_snapshot_produces_docs_layout(self):
        with tempfile.TemporaryDirectory() as tmp:
            fixture = os.path.join(tmp, "fixture.json")
            with open(fixture, "w") as f:
                json.dump({"repos": make_fixture(2)}, f)
            out = os.path.join(tmp, "docs")
            rc = generate.main(["--snapshot", fixture, "--output-dir", out])
            self.assertEqual(rc, 0)
            for p in ["data/state.json", "data/agents.json", "index.html", "style.css", "app.js"]:
                self.assertTrue(os.path.isfile(os.path.join(out, p)), p)


if __name__ == "__main__":
    unittest.main()
