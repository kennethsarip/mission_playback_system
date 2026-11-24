#!/usr/bin/env python3
"""Mutation check: prove each test catches the break it claims to (CLAUDE.md §13).

Breaks one thing at a time, runs the test that should catch it, then restores the file. Every mutation
must be CAUGHT; a MISSED one means the test doesn't protect what it claims to.

    python3 scripts/mutate.py mutations.json        # run from the repo root

mutations.json is a list of:
    {"name": "gravity sign flipped",
     "file": "app/modsim.py",                        # relative to the repo root
     "old": "return -m_other * r", "new": "return m_other * r",   # `old` must occur exactly once
     "cmd": ["make", "test-py"],                     # or a narrower test command
     "cwd": ".",                                     # optional, relative to the repo root
     "timeout": 120}                                 # optional seconds; a timeout counts as CAUGHT (a hang)

Mutation lists are throwaway: keep each one in its PR description, not in the repo, since the `old`
strings stop matching as the code changes.
"""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def clear_bytecode_caches() -> None:
    # Python's .pyc cache is keyed on mtime (1 s resolution) + size. Two same-length mutations within one
    # second would otherwise silently run the previous mutation's code and report a false MISSED.
    for cache in ROOT.rglob("__pycache__"):
        if not {"node_modules", ".venv", "target"} & set(cache.parts):
            shutil.rmtree(cache, ignore_errors=True)


def first_failure_line(output: str) -> str:
    markers = ("FAILED", "FAIL ", "panicked at", "AssertionError", "Error:")
    lines = output.strip().splitlines()
    return next((ln for ln in lines if any(m in ln for m in markers)), lines[-1] if lines else "")


def run(mutation: dict) -> tuple[bool, str]:
    path = ROOT / mutation["file"]
    original = path.read_text()
    if original.count(mutation["old"]) != 1:
        raise SystemExit(f"{mutation['name']}: `old` text must occur exactly once in {mutation['file']}")
    path.write_text(original.replace(mutation["old"], mutation["new"]))
    clear_bytecode_caches()
    timeout = mutation.get("timeout", 120)
    try:
        proc = subprocess.run(
            mutation["cmd"],
            cwd=ROOT / mutation.get("cwd", "."),
            capture_output=True,
            text=True,
            timeout=timeout,
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        )
        return proc.returncode != 0, first_failure_line(proc.stdout + proc.stderr)
    except subprocess.TimeoutExpired:
        return True, f"timed out after {timeout}s (hang)"
    finally:
        path.write_text(original)


def main() -> int:
    mutations = json.loads(Path(sys.argv[1]).read_text())
    caught = 0
    for mutation in mutations:
        was_caught, line = run(mutation)
        caught += was_caught
        print(f"{'CAUGHT ' if was_caught else 'MISSED!'} | {mutation['name']} | {line.strip()[:140]}")
    print(f"\n{caught}/{len(mutations)} mutations caught")
    return 0 if caught == len(mutations) else 1


if __name__ == "__main__":
    sys.exit(main())
