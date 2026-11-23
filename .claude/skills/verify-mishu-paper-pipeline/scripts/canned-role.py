"""Plays one research-pipeline role for the fake agent: reads the session key from the key line of the task,
finds that session in `pipeline.py next` for the run directory (the cwd), and writes its canned artifact with
canned_run.canned. The scenario file (MISHU_PAPER_HARNESS) holds canned_run's options plus maps keyed by
session key: skip (write nothing for the first n attempts), broken (write invalid JSON for the first n) and
hold (wait until that file exists)."""
import ast
import importlib.util
import json
import os
import re
import sys
import time
from pathlib import Path

PASS = 10


def load_canned_run(scripts):
    spec = importlib.util.spec_from_file_location("canned_run", Path(scripts) / "canned_run.py")
    module = importlib.util.module_from_spec(spec)
    sys.path.insert(0, scripts)
    spec.loader.exec_module(module)
    return module


def scenario_defaults(canned_run):
    """The `--option` defaults of canned_run.py's parser, read from its source, so an option the upstream adds needs no change here."""
    defaults = {}
    for call in ast.walk(ast.parse(Path(canned_run.__file__).read_text())):
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute) and call.func.attr == "add_argument"):
            continue
        flag = call.args[0].value if call.args and isinstance(call.args[0], ast.Constant) else ""
        default = next((k.value for k in call.keywords if k.arg == "default"), None)
        if flag.startswith("--") and flag != "--budget" and isinstance(default, ast.Constant):
            defaults[flag[2:].replace("-", "_")] = default.value
    if not defaults:
        raise SystemExit(f"no option defaults found in {canned_run.__file__}")
    return defaults


def attempt(state, slot):
    counter = state / (re.sub(r"[^\w-]", "_", slot) + ".attempts")
    state.mkdir(parents=True, exist_ok=True)
    with counter.open("a") as f:
        f.write(".")
    return counter.stat().st_size


def main():
    head = re.search(r"^Paper run step (\S+) \(\w+\)$", sys.stdin.read(), re.M)
    if not head:
        return PASS
    canned_run = load_canned_run(os.environ["MISHU_PAPER_CANNED"])

    slot = head[1].split("~")[0]
    run = Path.cwd()
    path = os.environ.get("MISHU_PAPER_HARNESS")
    scenario = {**scenario_defaults(canned_run), **(json.loads(Path(path).read_text()) if path and Path(path).exists() else {})}
    n = attempt(Path(os.environ.get("MISHU_PAPER_HARNESS_STATE", run.parent / ".harness-state")) / run.name, slot)
    release = scenario.get("hold", {}).get(slot)
    while release and not Path(release).exists():
        if os.getppid() == 1:
            return 1
        time.sleep(0.05)
    if n <= scenario.get("skip", {}).get(slot, 0):
        print(f"attempt {n} of {slot} wrote nothing")
        return 0
    step = canned_run.next_step(run)
    found = [s for s in step.get("sessions", []) + [step.get("session") or {}] if s.get("key") == slot]
    if not found:
        print(f"attempt {n} of {slot}: next has no such session ({step['step']})")
        return 0
    session = found[0]
    if n <= scenario.get("broken", {}).get(slot, 0):
        Path(session["artifact"]).parent.mkdir(parents=True, exist_ok=True)
        Path(session["artifact"]).write_text("{not json")
    else:
        canned_run.canned(session, scenario)
    print(f"attempt {n} of {slot} wrote {Path(session['artifact']).relative_to(run)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
