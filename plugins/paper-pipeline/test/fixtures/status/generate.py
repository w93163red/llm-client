"""Regenerate the status fixtures from the real upstream: python3 generate.py <upstream checkout> <scratch dir>.

finished.json is a whole canned run (ablation refinement wins, meta-review accepts). running.json stops
before the ablation critic's session writes its artifact, so that session is pending. fresh.json is a run
right after init.
"""
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

upstream, scratch = Path(sys.argv[1]), Path(sys.argv[2])
scripts = upstream / "skills" / "research-pipeline" / "scripts"
os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
spec = importlib.util.spec_from_file_location("canned_run", scripts / "canned_run.py")
canned_run = importlib.util.module_from_spec(spec)
spec.loader.exec_module(canned_run)

here = Path(__file__).parent


def status(run):
    out = subprocess.run([sys.executable, str(scripts / "pipeline.py"), "status", str(run)], capture_output=True, text=True, check=True).stdout
    return json.loads(out.replace(str(scratch), "/runs"))


def save(name, run):
    (here / f"{name}.json").write_text(json.dumps(status(run), indent=2) + "\n")


scenario = {"ideas": "good", "spec": "clean", "ablation": "refine-wins", "review": "accept", "meta": "accept", "method": "aligned", "scores": "match"}
fresh = scratch / "fresh"
canned_run.init(fresh)
save("fresh", fresh)

whole = scratch / "finished"
canned_run.init(whole)
canned_run.run_to_end(whole, scenario)
save("finished", whole)

partway = scratch / "running"
canned_run.init(partway)
for _ in range(500):
    step = canned_run.next_step(partway)
    if step["step"] != "run" or any(s["role"] == "ablation-critic" for s in step["sessions"]):
        break
    for session in step["sessions"]:
        canned_run.canned(session, scenario)
save("running", partway)
