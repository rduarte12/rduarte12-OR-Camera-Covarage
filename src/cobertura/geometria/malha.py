"""Malha de quadrados: G = {c_g : área(c_g ∩ P) > 0}, w_g = área(c_g ∩ P), W = Σ w_g."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import shapely

TOL_AREA = 1e-12


@dataclass
class Malha:
    celulas: np.ndarray      # shapely: c_g ∩ P (parte livre de cada quadrado)
    centros: np.ndarray      # (G, 2) centro do quadrado completo
    w: np.ndarray            # (G,) área livre
    h: float

    @property
    def W(self) -> float:
        return float(self.w.sum())


def gerar_malha(P, h: float) -> Malha:
    minx, miny, maxx, maxy = P.bounds
    nx, ny = int(np.ceil((maxx - minx) / h - 1e-9)), int(np.ceil((maxy - miny) / h - 1e-9))
    ix, iy = np.meshgrid(np.arange(nx), np.arange(ny))
    x0 = minx + ix.ravel() * h
    y0 = miny + iy.ravel() * h
    quadrados = shapely.box(x0, y0, x0 + h, y0 + h)
    shapely.prepare(P)
    celulas = shapely.intersection(quadrados, P)
    area = shapely.area(celulas)
    ok = area > TOL_AREA * h * h
    return Malha(celulas=celulas[ok], centros=np.c_[x0 + h / 2, y0 + h / 2][ok], w=area[ok], h=h)
