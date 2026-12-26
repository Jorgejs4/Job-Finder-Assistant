"""Los registros de Actions pueden ser públicos: aquí se evita que muestren datos de la búsqueda."""

from __future__ import annotations

import json
import os
import sys
from contextlib import contextmanager
from typing import Any, Callable, Iterator


def workflow_inputs() -> tuple[str, dict[str, Any]]:
    """Lee usuario y configuración del evento de GitHub, que no se imprime, o del entorno en local."""
    inputs: dict[str, Any] = {}
    path = os.environ.get("GITHUB_EVENT_PATH", "")
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as event:
            inputs = json.load(event).get("inputs") or {}
    user_id = inputs.get("user_id") or os.environ.get("TENANT_USER_ID", "")
    config = inputs.get("config_json") or os.environ.get("TENANT_CONFIG_JSON", "{}")
    return str(user_id).strip(), json.loads(config)


@contextmanager
def _silenced() -> Iterator[None]:
    """Descarta la salida del proceso y la de los programas que lance, como el navegador."""
    sys.stdout.flush()
    sys.stderr.flush()
    saved = os.dup(1), os.dup(2)
    sink = os.open(os.devnull, os.O_WRONLY)
    try:
        os.dup2(sink, 1)
        os.dup2(sink, 2)
        yield
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
        os.dup2(saved[0], 1)
        os.dup2(saved[1], 2)
        for descriptor in (*saved, sink):
            os.close(descriptor)


def run_private(task: Callable[[], dict[str, int]]) -> int:
    """Ejecuta la tarea y publica solo recuentos o el tipo de error. El detalle queda en `job_runs`."""
    if os.environ.get("GITHUB_ACTIONS") != "true":
        print(task())
        return 0
    failure = ""
    stats: dict[str, int] = {}
    with _silenced():
        try:
            stats = task()
        except SystemExit as exc:  # Mensajes fijos escritos por nosotros, sin datos.
            failure = str(exc)
        except BaseException as exc:
            failure = type(exc).__name__
    if failure:
        print(f"La búsqueda ha fallado: {failure}. El detalle está en la web, en Búsquedas.")
        return 1
    print("Búsqueda terminada: " + ", ".join(f"{key}={int(value)}" for key, value in stats.items()))
    return 0
