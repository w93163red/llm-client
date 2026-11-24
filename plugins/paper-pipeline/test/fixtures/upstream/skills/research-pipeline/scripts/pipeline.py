import json
import shutil
import sys
from pathlib import Path

ACCEPTED = {"contract": "research-pipeline/1", "step": "done", "reason": "accepted", "passes": ["start"],
            "export": {"pass": 0, "paper": "pass-0/07-paper/paper/main.pdf", "idea": "idea.md", "results": "results.md", "codebase": "code"}}

STATUS = {"contract": "research-pipeline/1", "venue": "iclr2025", "budgets": {"meta_refinements": 1}, "budget_log": [{"utc": "2026-11-23T00:00:00Z", "reason": "init"}],
          "gates": [], "passes": [{"index": 0, "cause": "start", "stages": [{"stage": "limitations", "section": "3.1", "group": "3.1", "state": "done", "rounds": []}]}],
          "inputs": {"files": 1, "changed": [], "log": []}}


def main():
    if sys.argv[1] == "describe":
        print((Path(__file__).resolve().parents[3] / "describe.json").read_text())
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
        budgets = {name: int(value) for name, _, value in (args[i + 1].partition("=") for i, a in enumerate(args) if a == "--budget")}
        (run / "run.json").write_text(json.dumps({"venue": venue, **({"budgets": budgets} if budgets else {})}))
        return 0
    if cmd == "next":
        scripted = run / "next.json"
        if not scripted.exists():
            print(json.dumps(ACCEPTED))
            return 0
        out = json.loads(scripted.read_text())
        print(out.get("stdout", "") if "stdout" in out else json.dumps(out["step"]))
        return out.get("exit", 0)
    if cmd == "status":
        if (run / "status-fails").exists():
            print("status: run.json is not valid JSON", file=sys.stderr)
            return 2
        print(json.dumps({**STATUS, "run": str(run), "next": {"step": "done", "reason": "accepted"}, "export": ACCEPTED["export"]}))
        return 0
    (run / f"{cmd}.log").write_text(" ".join(args))
    return 0


if __name__ == "__main__":
    sys.exit(main())
