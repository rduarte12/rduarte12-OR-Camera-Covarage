"""Registro do ambiente de execução: versões, hardware, git, sementes."""
from __future__ import annotations

import datetime as dt
import os
import platform
import subprocess
import sys
from importlib import metadata
from pathlib import Path

PACOTES = ("numpy", "scipy", "shapely", "swiglpk", "matplotlib", "pyyaml")


def _versao(p: str) -> str | None:
    try:
        return metadata.version(p)
    except metadata.PackageNotFoundError:
        return None


def _versao_glpk() -> str | None:
    """Versão da biblioteca GLPK carregada pelo swiglpk (glp_version)."""
    try:
        import swiglpk
        return swiglpk.glp_version()
    except Exception:
        return None


def _git_hash(raiz: Path) -> str | None:
    try:
        h = subprocess.check_output(["git", "-C", str(raiz), "rev-parse", "HEAD"],
                                    stderr=subprocess.DEVNULL, text=True).strip()
        sujo = subprocess.check_output(["git", "-C", str(raiz), "status", "--porcelain"],
                                       stderr=subprocess.DEVNULL, text=True).strip()
        return h + ("-sujo" if sujo else "")
    except Exception:
        return None


def _cpu() -> str:
    try:
        for linha in open("/proc/cpuinfo"):
            if linha.startswith("model name"):
                return linha.split(":", 1)[1].strip()
    except OSError:
        pass
    return platform.processor() or platform.machine()


def _ram_gb() -> float | None:
    try:
        return round(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2**30, 1)
    except (ValueError, OSError, AttributeError):
        return None


def coletar_ambiente() -> dict:
    raiz = Path(__file__).resolve().parents[2]
    return {
        "data_hora_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "python": sys.version.split()[0],
        "pacotes": {p: _versao(p) for p in PACOTES},
        "glpk": _versao_glpk(),
        "so": platform.platform(),
        "cpu": _cpu(),
        "nucleos_logicos": os.cpu_count(),
        "ram_gb": _ram_gb(),
        "git": _git_hash(raiz),
    }
