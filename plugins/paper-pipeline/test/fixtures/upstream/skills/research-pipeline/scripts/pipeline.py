"""A stand-in for the upstream research-pipeline pipeline.py: describe prints the captured role table, init copies
the target, next prints <run>/next.json."""
import json
import shutil
import sys
from pathlib import Path

ACCEPTED = {"contract": "research-pipeline/1", "step": "done", "reason": "accepted", "passes": ["start"],
            "export": {"pass": 0, "paper": "pass-0/07-paper/paper/main.pdf", "idea": "idea.md", "results": "results.md", "codebase": "code"}}


def main():
    if sys.argv[1] == "describe":
        print((Path(__file__).resolve().parents[4] / "describe.json").read_text())
        return 0
    cmd, run = sys.argv[1], Path(sys.argv[2])
    args = sys.argv[3:]
    if cmd == "init":
        if (run / "run.json").exists():
            raise SystemExit(f"{run}/run.json exists")
        target = Path(args[args.index("--target") + 1])
        (run / "target").mkdir(parents=True)
        shutil.copy(target, run / "target" / target.name)
        venue = args[args.index("--venue") + 1] if "--venue" in args else None
        (run / "run.json").write_text(json.dumps({"venue": venue}))
        return 0
    if cmd == "next":
        scripted = run / "next.json"
        if not scripted.exists():
            print(json.dumps(ACCEPTED))
            return 0
        out = json.loads(scripted.read_text())
        print(out.get("stdout", "") if "stdout" in out else json.dumps(out["step"]))
        return out.get("exit", 0)
    (run / f"{cmd}.log").write_text(" ".join(args))
    return 0


if __name__ == "__main__":
    sys.exit(main())
