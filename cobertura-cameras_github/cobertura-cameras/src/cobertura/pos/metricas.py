"""Métricas por solução.

f₁(x)     cobertura oficial: área dos quadrados vistos INTEIROS / W.
f₁^vis(x) visibilidade: área(P ∩ ∪_{j: x_j=1} V_j) / W, por polígonos (sem dupla contagem).
Vale f₁^vis >= f₁. f₁^vis exige a geometria (V_j); sem ela, devolve None.
"""
from __future__ import annotations

from typing import Callable, Iterable

import numpy as np

from ..tipos import DadosCobertura


def f1(dados: DadosCobertura, x_indices: Iterable[int]) -> float:
    x = np.zeros(dados.n_configs)
    x[list(x_indices)] = 1
    return dados.f1_de_x(x)


def f1_vis(x_indices: Iterable[int], poligono_visto: Callable[[int], object] | None,
           P, W: float, poligonos_fixos: list | None = None) -> float | None:
    """`poligono_visto(j)` devolve V_j (shapely). `P` é a região livre (shapely).
    `poligonos_fixos`: V_f das câmeras fixas, sempre incluídos na união."""
    if poligono_visto is None or P is None:
        return None
    from shapely import union_all

    polis = [poligono_visto(j) for j in x_indices] + list(poligonos_fixos or [])
    if not polis:
        return 0.0
    uniao = union_all(polis)
    return float(uniao.intersection(P).area / W)


def cobertura_por_quadrado(dados: DadosCobertura, x_indices: Iterable[int]) -> np.ndarray:
    """Número de câmeras que veem cada quadrado (reduzido) inteiro: Σ_j ā_gj x_j."""
    x = np.zeros(dados.n_configs)
    x[list(x_indices)] = 1
    return np.asarray(dados.abar @ x).ravel()
