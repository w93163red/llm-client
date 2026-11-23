"""A stand-in for the upstream whole-pipeline loop.py: init copies the target, next prints <run>/next.json."""
import json
import shutil
import sys
from pathlib import Path


def main():
    cmd, run = sys.argv[1], Path(sys.argv[2])
    args = sys.argv[3:]
    if cmd == "init":
        if run.exists():
            raise SystemExit(f"{run} exists")
        run.mkdir(parents=True)
        target = Path(args[args.index("--target") + 1])
        shutil.copy(target, run / "target.pdf")
        venue = args[args.index("--venue") + 1] if "--venue" in args else None
        (run / "run.json").write_text(json.dumps({"venue": venue}))
        return 0
    if cmd == "next":
        scripted = run / "next.json"
        if not scripted.exists():
            print(json.dumps({"step": "done", "reason": "accepted", "scores": []}))
            return 0
        out = json.loads(scripted.read_text())
        print(out.get("stdout", "") if "stdout" in out else json.dumps(out["step"]))
        return out.get("exit", 0)
    (run / f"{cmd}.log").write_text(" ".join(args))
    return 0


if __name__ == "__main__":
    sys.exit(main())
