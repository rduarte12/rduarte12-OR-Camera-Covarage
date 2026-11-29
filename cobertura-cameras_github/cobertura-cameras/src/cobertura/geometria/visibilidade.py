"""Polígono de visibilidade Vis(p) e setor circular.

Vis(p): varredura angular por raios. Para cada vértice v da fronteira de P lançam-se três
raios, nos ângulos de v e ±1e-6 rad, e cada raio para no primeiro segmento de parede que
atinge. Ordenar os pontos de parada por ângulo dá o polígono de visibilidade (exato a menos
das fatias de 1e-6 rad junto aos vértices). O resultado é intersectado com P por segurança.
Como Vis(p) é depois intersectado com o setor de raio ρ_t, raios também são lançados em
ângulos uniformes a cada 1°, para que trechos longos de parede sem vértice sejam representados.

Setor(p, θ, φ, ρ): polígono inscrito no arco, com um vértice a cada ≤ 0,25°. Por ser inscrito,
o setor aproximado está contido no exato (erro radial ≤ ρ·(1 - cos 0,125°) ≈ 2,4e-6·ρ):
a cobertura calculada é, no máximo, levemente conservadora.
"""
from __future__ import annotations

import numpy as np
import shapely
from shapely import Polygon

EPS_ANG = 1e-6
PASSO_ARCO_GRAUS = 0.25


def segmentos_fronteira(P) -> np.ndarray:
    """(n, 4) com x1, y1, x2, y2 de todos os segmentos da fronteira de P (externos e furos)."""
    segs = []
    for poly in getattr(P, "geoms", [P]):
        for anel in [poly.exterior, *poly.interiors]:
            c = np.asarray(anel.coords)
            segs.append(np.c_[c[:-1], c[1:]])
    return np.vstack(segs)


def poligono_visibilidade(p: np.ndarray, P, segs: np.ndarray | None = None):
    if segs is None:
        segs = segmentos_fronteira(P)
    px, py = float(p[0]), float(p[1])
    verts = segs[:, :2]
    ang_v = np.arctan2(verts[:, 1] - py, verts[:, 0] - px)
    angs = np.concatenate([ang_v, ang_v - EPS_ANG, ang_v + EPS_ANG,
                           np.radians(np.arange(-180.0, 180.0, 1.0))])
    angs = np.unique(np.round(angs, 12))
    dx, dy = np.cos(angs)[:, None], np.sin(angs)[:, None]           # (m, 1)
    ax, ay = segs[:, 0][None, :], segs[:, 1][None, :]                # (1, n)
    ex, ey = (segs[:, 2] - segs[:, 0])[None, :], (segs[:, 3] - segs[:, 1])[None, :]
    den = dx * ey - dy * ex                                         # cross(d, e)
    wx, wy = ax - px, ay - py
    with np.errstate(divide="ignore", invalid="ignore"):
        t = (wx * ey - wy * ex) / den                               # distância ao longo do raio
        u = (wx * dy - wy * dx) / den                               # posição no segmento
    valido = (np.abs(den) > 1e-15) & (t > 1e-12) & (u >= -1e-12) & (u <= 1 + 1e-12)
    t = np.where(valido, t, np.inf).min(axis=1)
    ok = np.isfinite(t)
    pts = np.c_[px + t[ok] * dx[ok, 0], py + t[ok] * dy[ok, 0]]
    vis = shapely.make_valid(Polygon(pts))
    vis = vis.intersection(P)
    return vis.buffer(0)


def setor(p: np.ndarray, theta_graus: float, fov_graus: float, raio: float) -> Polygon:
    if fov_graus >= 360:
        return shapely.Point(p).buffer(raio, quad_segs=int(90 / PASSO_ARCO_GRAUS))
    n = max(2, int(np.ceil(fov_graus / PASSO_ARCO_GRAUS)) + 1)
    a = np.radians(np.linspace(theta_graus - fov_graus / 2, theta_graus + fov_graus / 2, n))
    arco = np.c_[p[0] + raio * np.cos(a), p[1] + raio * np.sin(a)]
    return Polygon(np.vstack([p, arco]))
