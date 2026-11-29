"""Leitura de configs/solver.yaml."""
from __future__ import annotations

from pathlib import Path

import yaml

from .tipos import ConfigSolver

RAIZ = Path(__file__).resolve().parents[2]


def carregar_config_solver(perfil: str = "padrao", caminho: str | Path | None = None,
                           **sobrescrever) -> ConfigSolver:
    cfg = yaml.safe_load(open(caminho or RAIZ / "configs" / "solver.yaml", encoding="utf-8"))
    base = dict(cfg["padrao"])
    base.update(cfg.get(perfil) or {})
    base.update({k: v for k, v in sobrescrever.items() if v is not None})
    return ConfigSolver(**base)
