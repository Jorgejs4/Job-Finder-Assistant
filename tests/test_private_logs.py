import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from worker.private_logs import workflow_inputs

SECRET = "Analista en Madrid"
ROOT = Path(__file__).parents[1]


def _run(ending: str):
    """Ejecuta una tarea ruidosa en un proceso aparte, como en Actions."""
    code = f"""
import subprocess, sys
from worker.private_logs import run_private
def task():
    print({SECRET!r}); print({SECRET!r}, file=sys.stderr)
    subprocess.run([sys.executable, '-c', {f'print({SECRET!r})'!r}], check=True)
    {ending}
raise SystemExit(run_private(task))
"""
    env = {**os.environ, "GITHUB_ACTIONS": "true", "PYTHONIOENCODING": "utf-8"}
    done = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, capture_output=True, encoding="utf-8")
    return done.returncode, done.stdout + done.stderr


def test_actions_solo_publica_recuentos():
    code, output = _run("return {'found': 3, 'analyzed': 1}")
    assert code == 0
    assert SECRET not in output
    assert "found=3, analyzed=1" in output


@pytest.mark.parametrize("ending,visible", [(f"raise ValueError({SECRET!r})", "ValueError"), ("raise SystemExit('Falta el CV.')", "Falta el CV.")])
def test_un_fallo_no_muestra_datos_y_marca_error(ending, visible):
    code, output = _run(ending)
    assert code == 1
    assert SECRET not in output
    assert visible in output


def test_lee_los_datos_del_evento(monkeypatch, tmp_path):
    event = tmp_path / "event.json"
    event.write_text(json.dumps({"inputs": {"user_id": "u1", "config_json": '{"locations":["Madrid"]}'}}), encoding="utf-8")
    monkeypatch.setenv("GITHUB_EVENT_PATH", str(event))
    assert workflow_inputs() == ("u1", {"locations": ["Madrid"]})


@pytest.mark.parametrize("name", ["tenant-scrape.yml", "tenant-reanalyze.yml"])
def test_los_workflows_no_ponen_los_datos_en_el_entorno(name):
    # GitHub imprime el entorno de cada paso en el registro.
    text = (ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8")
    assert "inputs." not in text
