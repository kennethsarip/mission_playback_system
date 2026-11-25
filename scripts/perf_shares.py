"""Share of samples spent in each function, from a py-spy collapsed-stack file (`.folded`).

    python3 scripts/perf_shares.py files/perf/<name>.folded [--top 15] [--within simulator.py:Simulator.simulate]

"incl" counts a sample if the function is anywhere on the stack (time in it and its callees);
"self" only if it is the innermost frame. `--within` keeps only samples with that function on the
stack, so shares are of its time (e.g. the simulation loop without interpreter start-up). These
are the percentages quoted in CLAUDE.md §11.
"""

import argparse
import re
import sys
from collections import Counter
from pathlib import Path

# py-spy frames look like "find (simulator.py:120)"; the line number varies per call site.
FRAME = re.compile(r"^(?P<func>.+?) \((?P<file>[^:()]+)(?::\d+)?\)$")


def function_name(frame: str) -> str:
    match = FRAME.match(frame.strip())
    if not match:
        return frame.strip()
    return f"{Path(match['file']).name}:{match['func']}"


def shares(lines: list[str], within: str | None = None) -> tuple[int, Counter[str], Counter[str]]:
    total, inclusive, own = 0, Counter(), Counter()
    for line in lines:
        stack, _, count = line.rstrip().rpartition(" ")
        if not stack or not count.isdigit():
            continue
        n = int(count)
        frames = [function_name(f) for f in stack.split(";")]
        if within and within not in frames:
            continue
        total += n
        for name in set(frames):
            inclusive[name] += n
        own[frames[-1]] += n
    return total, inclusive, own


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("folded", type=Path)
    parser.add_argument("--top", type=int, default=15)
    parser.add_argument("--within", help="only samples with this function on the stack")
    args = parser.parse_args()
    total, inclusive, own = shares(args.folded.read_text().splitlines(), args.within)
    if not total:
        sys.exit(f"no samples in {args.folded}")
    scope = f" within {args.within}" if args.within else ""
    out = [f"{args.folded.name}: {total} samples{scope}", f"{'incl':>6} {'self':>6}  function"]
    for name, n in inclusive.most_common(args.top):
        out.append(f"{100 * n / total:5.1f}% {100 * own[name] / total:5.1f}%  {name}")
    sys.stdout.write("\n".join(out) + "\n")


if __name__ == "__main__":
    main()
