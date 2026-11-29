"""Dados sintéticos para testar modelo, ε-restrito e pós-processamento sem a geometria real.

- `dados_brinquedo()`: exemplo de brinquedo (resultado conhecido, calculado à mão).
- `gerar_dados_sinteticos()`: planta retangular sem paredes, quadrados de lado 1, câmeras no
  perímetro; ā_gj = 1 se o centro E os 4 vértices do quadrado estão no setor (aproxima "vê inteiro").
  Não substitui a geometria (sem visibilidade/paredes); serve só para gerar instâncias com
  estrutura espacial plausível e coordenadas para os mapas. Determinístico dado `seed`.
"""
from __future__ import annotations

import numpy as np
import scipy.sparse as sp

from .geometria.reducoes import reduzir
from .tipos import DadosCobertura


def dados_brinquedo() -> DadosCobertura:
    """Brinquedo: 6 quadrados (área 1); A(3)={1,2,3,4}, B(2)={4,5}, C(2)={5,6}; sem limite por posição."""
    cobre = {0: [0, 1, 2, 3], 1: [3, 4], 2: [4, 5]}  # índices 0-based
    lin, col = zip(*[(g, j) for j, gs in cobre.items() for g in gs])
    abar = sp.csr_matrix((np.ones(len(lin)), (lin, col)), shape=(6, 3))
    return DadosCobertura(
        abar=abar, w=np.ones(6), W=6.0, custo=np.array([3, 2, 2]),
        pos_de_j=np.array([0, 1, 2]), regiao_de_j=np.array([0, 0, 0]),
        tipo_de_j=np.array([0, 1, 1]), kappa=np.array([1, 1, 1]),
        meta={"origem": "brinquedo_secao5", "nomes_configs": ["A", "B", "C"]},
    )


TIPOS_PADRAO = (  # (FOV graus, alcance em unidades de h, custo inteiro)
    (60.0, 9.0, 250),
    (90.0, 6.0, 150),
    (120.0, 4.0, 100),
)


def _no_setor(px, py, cx, cy, theta, fov, raio):
    dx, dy = px - cx, py - cy
    d = np.hypot(dx, dy)
    ang = np.degrees(np.arctan2(dy, dx))
    dif = (ang - theta + 180.0) % 360.0 - 180.0
    return (d <= raio) & (np.abs(dif) <= fov / 2.0)


def gerar_dados_sinteticos(nx: int = 12, ny: int = 10, passo_posicoes: int = 3,
                           delta_theta: float = 30.0, tipos=TIPOS_PADRAO,
                           frac_obstaculo: float = 0.05,
                           seed: int = 0) -> DadosCobertura:
    """Planta nx × ny (h = 1), posições no perímetro a cada `passo_posicoes`.

    Uma fração `frac_obstaculo` dos quadrados (sorteada com `seed`) é marcada como
    não cobrível, para exercitar a redução "quadrados não cobríveis" e W > Σ w.
    Regiões: uma por lado do retângulo (4). κ_l = 2 nas quinas e 1 nas demais.
    """
    rng = np.random.default_rng(seed)
    xs, ys = np.meshgrid(np.arange(nx) + 0.5, np.arange(ny) + 0.5)
    centros = np.c_[xs.ravel(), ys.ravel()]
    G0 = len(centros)
    w0 = np.ones(G0)
    bloqueado = rng.random(G0) < frac_obstaculo

    # posições no perímetro (quinas deslocadas 1e-2 para dentro)
    pos, regiao, quina = [], [], []
    eps = 1e-2
    for lado, (p0, p1) in enumerate([((0, 0), (nx, 0)), ((nx, 0), (nx, ny)),
                                     ((nx, ny), (0, ny)), ((0, ny), (0, 0))]):
        comp = max(abs(p1[0] - p0[0]), abs(p1[1] - p0[1]))
        for s in range(0, comp, passo_posicoes):
            t = s / comp
            px, py = p0[0] + t * (p1[0] - p0[0]), p0[1] + t * (p1[1] - p0[1])
            eh_quina = s == 0
            px = min(max(px, eps), nx - eps)
            py = min(max(py, eps), ny - eps)
            pos.append((px, py)); regiao.append(lado); quina.append(eh_quina)
    pos = np.array(pos)
    kappa = np.where(quina, 2, 1)

    # vértices de cada quadrado (para "vê inteiro")
    off = np.array([[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5], [0, 0]])
    pts = centros[:, None, :] + off[None, :, :]  # G0 x 5 x 2

    lin, col, custo, pj, rj, tj, thj = [], [], [], [], [], [], []
    thetas = np.arange(0.0, 360.0, delta_theta)
    j = 0
    for l, (cx, cy) in enumerate(pos):
        for t, (fov, raio, K) in enumerate(tipos):
            for th in thetas:
                dentro = _no_setor(pts[..., 0], pts[..., 1], cx, cy, th, fov, raio).all(axis=1)
                dentro &= ~bloqueado
                gs = np.flatnonzero(dentro)
                lin.extend(gs); col.extend([j] * len(gs))
                custo.append(K); pj.append(l); rj.append(regiao[l]); tj.append(t); thj.append(th)
                j += 1
    abar0 = sp.csr_matrix((np.ones(len(lin)), (lin, col)), shape=(G0, j))

    red = reduzir(abar0, w0)
    m = red.configs_mantidas
    return DadosCobertura(
        abar=red.abar, w=red.w, W=float(w0.sum()), custo=np.array(custo)[m],
        pos_de_j=np.array(pj)[m], regiao_de_j=np.array(rj)[m], tipo_de_j=np.array(tj)[m],
        kappa=kappa, theta_de_j=np.array(thj)[m],
        meta={"origem": "sintetico", "seed": seed, "nx": nx, "ny": ny, "h": 1.0,
              "passo_posicoes": passo_posicoes, "delta_theta": delta_theta,
              "tipos": [dict(fov=f, alcance=r, custo=k) for f, r, k in tipos],
              "frac_obstaculo": frac_obstaculo,
              "centros_quadrados": centros, "grupo_de_quadrado": red.grupo_de_quadrado,
              "posicoes": pos, "reducoes": red.estatisticas},
    )
