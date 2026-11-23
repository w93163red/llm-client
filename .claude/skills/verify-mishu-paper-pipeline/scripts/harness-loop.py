"""Test harness for Mishu's paper pipeline driver: the whole-pipeline contract over peer-review-drafting.

`init <run> --target <pdf>` writes canned 3.1 to 3.4 outputs (idea, results, ablations, codebase) beside the
run, starts a real peer-review-drafting run on them and keeps the target in <run>/target/. Every other
command is the real peer-review-drafting loop.py. launch.sh copies this file to
<upstream>/skills/paper-pipeline/scripts/loop.py, next to links to the real skills.
"""
import shutil
import subprocess
import sys
from pathlib import Path

REAL = Path(__file__).resolve().parents[2] / "peer-review-drafting" / "scripts" / "loop.py"


def init(run, args):
    target = Path(args[args.index("--target") + 1])
    venue = args[args.index("--venue") + 1] if "--venue" in args else None
    inputs = run.parent / f"{run.name}.inputs"
    (inputs / "codebase").mkdir(parents=True)
    (inputs / "idea.md").write_text("# Idea\n\nA harness idea selected in 3.3.\n")
    (inputs / "results.md").write_text("# Results\n\nThe harness method beats the baseline by 2 points.\n")
    (inputs / "ablations.md").write_text("# Ablations\n\nRemoving the harness component costs 1 point.\n")
    (inputs / "codebase" / "README.md").write_text("Harness codebase.\n")
    command = [sys.executable, str(REAL), "init", str(run), "--idea", str(inputs / "idea.md"), "--results", str(inputs / "results.md"),
               "--ablations", str(inputs / "ablations.md"), "--codebase", str(inputs / "codebase")]
    if venue:
        command += ["--venue", venue]
    done = subprocess.run(command)
    if done.returncode:
        return done.returncode
    (run / "target").mkdir()
    shutil.copy(target, run / "target" / target.name)
    return 0


def main():
    cmd, run = sys.argv[1], Path(sys.argv[2])
    if cmd == "init":
        return init(run, sys.argv[3:])
    return subprocess.run([sys.executable, str(REAL), *sys.argv[1:]]).returncode


if __name__ == "__main__":
    sys.exit(main())
