"""Configurações j = (l, t, θ), visibilidade a_gj e cobertura ā_gj.

V_j = Setor(p_l, θ, φ_t, ρ_t) ∩ Vis(p_l + 1 cm)
O vértice do setor fica na posição ORIGINAL p_l (sobre a parede/quina); só o polígono de
visibilidade usa a posição deslocada 1 cm para dentro de P (para não degenerar). Assim o
deslocamento não cria faixas não cobertas junto às paredes.
a_gj = área(c_g ∩ V_j) / w_g       (visibilidade, ∈ [0, 1])
ā_gj = 1[a_gj >= 1 - 1e-6]         (cobertura: quadrado visto inteiro)
θ percorre os múltiplos de Δθ em [0°, 360°). Cada configuração é calculada SOZINHA
(sem combinatória). Configurações com ā_gj = 0 para todo g são descartadas depois, em
reducoes.py.
"""
from __future__ import annotations

import time
from dataclasses import dataclass

import numpy as np
import scipy.sparse as sp
import shapely
from shapely.strtree import STRtree

from ..instancia import Instancia
from .malha import Malha
from .posicoes import Posicoes, deslocar_para_dentro
from .visibilidade import poligono_visibilidade, segmentos_fronteira, setor

TOL_COBERTURA = 1e-6


@dataclass
class Configuracoes:
    a: sp.csr_matrix          # (G, J0) visibilidade a_gj (fracionária)
    abar: sp.csr_matrix       # (G, J0) cobertura ā_gj
    pos: np.ndarray           # (J0,) l(j)
    tipo: np.ndarray          # (J0,) t(j)
    theta: np.ndarray         # (J0,) θ em graus
    V: list                   # (J0,) polígonos V_j
    vis: list                 # (L,) polígonos Vis(p_l)
    tempo_s: float


def fracoes_vistas(V, arvore: STRtree, malha: Malha) -> tuple[np.ndarray, np.ndarray]:
    """(índices g, a_gj) dos quadrados com a_gj = área(c_g ∩ V)/w_g > 1e-12."""
    if V.is_empty or V.area <= 0:
        return np.array([], dtype=int), np.array([], dtype=float)
    cand = arvore.query(V, predicate="intersects")
    if not len(cand):
        return np.array([], dtype=int), np.array([], dtype=float)
    inter = shapely.area(shapely.intersection(malha.celulas[cand], V))
    frac = np.minimum(inter / malha.w[cand], 1.0)
    m = frac > 1e-12
    return cand[m], frac[m]


@dataclass
class CoberturaFixas:
    """Câmeras fixas: sempre instaladas, fora do modelo."""
    coberto: np.ndarray       # (G,) bool: quadrado visto INTEIRO por alguma câmera fixa
    V: list                   # (F,) polígonos V_f = Setor(p_f, θ_f) ∩ Vis(p_f deslocado)
    pontos_vis: np.ndarray    # (F, 2) ponto usado no Vis (deslocado 1 cm se na fronteira)
    coberto_por_camera: list  # (F,) índices g vistos inteiros por cada câmera


def cobertura_fixas(inst: Instancia, malha: Malha) -> CoberturaFixas:
    """V_f e ā_gf das câmeras fixas, com as mesmas regras de uma configuração:
    vértice do setor no ponto informado; Vis no ponto deslocado 1 cm se ele estiver na fronteira."""
    G = len(malha.w)
    coberto = np.zeros(G, dtype=bool)
    Vs, pts, por_cam = [], [], []
    if not inst.cameras_fixas:
        return CoberturaFixas(coberto, Vs, np.zeros((0, 2)), por_cam)
    P = inst.P
    segs = segmentos_fronteira(P)
    arvore = STRtree(malha.celulas)
    for cf in inst.cameras_fixas:
        p_vis, _ = deslocar_para_dentro(cf.ponto, P)
        tp = inst.tipos[cf.tipo]
        V = setor(np.array(cf.ponto, dtype=float), cf.theta, tp.fov, tp.alcance).intersection(
            poligono_visibilidade(p_vis, P, segs))
        cand, frac = fracoes_vistas(V, arvore, malha)
        g = cand[frac >= 1 - TOL_COBERTURA]
        coberto[g] = True
        Vs.append(V); pts.append(p_vis); por_cam.append(g)
    return CoberturaFixas(coberto, Vs, np.array(pts, dtype=float), por_cam)


def gerar_configuracoes(inst: Instancia, malha: Malha, posicoes: Posicoes) -> Configuracoes:
    t0 = time.perf_counter()
    P = inst.P
    segs = segmentos_fronteira(P)
    arvore = STRtree(malha.celulas)
    thetas = np.arange(0.0, 360.0, inst.delta_theta)
    lin, col, val = [], [], []
    pos, tip, th, Vs, viss = [], [], [], [], []
    j = 0
    for l, (p, p_orig) in enumerate(zip(posicoes.pontos, posicoes.originais)):
        vis = poligono_visibilidade(p, P, segs)
        viss.append(vis)
        for t, tp in enumerate(inst.tipos):
            # FOV >= 360° (ex.: dome de teto): todas as direções dão o mesmo V_j -> só θ = 0
            for theta in (thetas if tp.fov < 360 else thetas[:1]):
                V = setor(p_orig, theta, tp.fov, tp.alcance).intersection(vis)
                cand, frac = fracoes_vistas(V, arvore, malha)
                lin.extend(cand); col.extend([j] * len(cand)); val.extend(frac)
                pos.append(l); tip.append(t); th.append(theta); Vs.append(V)
                j += 1
    G = len(malha.w)
    a = sp.csr_matrix((np.array(val, float), (np.array(lin, int), np.array(col, int))), shape=(G, j))
    abar = (a >= 1 - TOL_COBERTURA).astype(np.int8).tocsr()
    abar.eliminate_zeros()
    return Configuracoes(a=a, abar=abar, pos=np.array(pos, dtype=np.int64), tipo=np.array(tip, dtype=np.int64),
                         theta=np.array(th, dtype=float),
                         V=Vs, vis=viss, tempo_s=time.perf_counter() - t0)
