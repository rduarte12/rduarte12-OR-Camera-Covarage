"""Posições candidatas por região, a partir de U = número de posições.

- Polilinha aberta (parede, face de pilar): U pontos uniformes incluindo as duas pontas,
  espaçamento L/(U-1); U = 1 -> ponto médio (por comprimento).
- Polilinha fechada (primeiro = último vértice): perímetro "aberto", U pontos com espaçamento
  perímetro/U a partir do primeiro vértice (a ponta final coincide com a inicial).
- Círculo (poste): o perímetro aberto, U pontos com espaçamento 2πr/U a partir do ângulo 0.
- Retângulo (teto): grade nx x ny com nx * ny = U. Sem "grade" explícita, escolhe o par de
  fatores cuja razão nx/ny é a mais próxima de Lx/Ly (empate: maior nx). Por eixo: n >= 2 ->
  pontos incluindo as duas bordas (espaçamento lado/(n-1)); n = 1 -> meio do lado. Uma linha
  (1 x U) é um resultado válido. Pontos dentro de obstáculos são descartados com aviso.
- Posições coincidentes de regiões diferentes (quinas compartilhadas) são MANTIDAS, cada uma na
  sua região.
- Deslocamento para dentro de P: posições sobre a fronteira de P andam 1 cm na direção do
  centroide de (disco ∩ P). No poste, a posição original fica sobre o círculo e a deslocada a
  r + 1 cm do centro.
- κ_l = "kappa" da região (padrão 1). "quina" só é registrada para inspeção.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass

import numpy as np
from shapely import Point

from ..instancia import Instancia, Regiao

log = logging.getLogger(__name__)

DESLOC = 0.01      # 1 cm
RAIO_TESTE = 0.05  # raio do disco usado para achar direção interna e quinas


@dataclass
class Posicoes:
    pontos: np.ndarray        # (L, 2) já deslocados
    originais: np.ndarray     # (L, 2) sobre a geometria marcada
    regiao: np.ndarray        # (L,) índice r(l)
    quina: np.ndarray         # (L,) bool
    kappa: np.ndarray         # (L,) κ_l


def pontos_polilinha(linha, U: int) -> list[tuple[float, float]]:
    if U == 0:
        return []
    L = linha.length
    if linha.is_closed:
        ds = [i * L / U for i in range(U)]
    elif U == 1:
        ds = [L / 2]
    else:
        ds = [i * L / (U - 1) for i in range(U)]
    return [tuple(linha.interpolate(d).coords[0]) for d in ds]


def pontos_circulo(cx: float, cy: float, r: float, U: int) -> list[tuple[float, float]]:
    return [(cx + r * np.cos(2 * np.pi * k / U), cy + r * np.sin(2 * np.pi * k / U)) for k in range(U)]


def escolher_grade(U: int, Lx: float, Ly: float) -> tuple[int, int]:
    """Par (nx, ny), nx * ny = U, com nx/ny mais próximo de Lx/Ly (empate: maior nx)."""
    alvo = np.log(Lx / Ly)
    pares = [(nx, U // nx) for nx in range(1, U + 1) if U % nx == 0]
    return min(pares, key=lambda p: (round(abs(np.log(p[0] / p[1]) - alvo), 12), -p[0]))


def _fracoes(n: int) -> np.ndarray:
    return np.array([0.5]) if n == 1 else np.linspace(0.0, 1.0, n)


def pontos_retangulo(reg: Regiao) -> list[tuple[float, float]]:
    if reg.U == 0:
        return []
    v = reg.retangulo
    ex, ey = v[1] - v[0], v[3] - v[0]
    nx, ny = reg.grade or escolher_grade(reg.U, np.linalg.norm(ex), np.linalg.norm(ey))
    return [tuple(map(float, v[0] + sx * ex + sy * ey)) for sy in _fracoes(ny) for sx in _fracoes(nx)]


def deslocar_para_dentro(q, P, fronteira=None) -> tuple[np.ndarray, bool]:
    """Ponto q (no fecho de P) -> (ponto usado no Vis, é quina). Sobre a fronteira de P, anda
    DESLOC na direção do centroide de (disco de raio RAIO_TESTE ∩ P); senão, fica onde está."""
    fronteira = P.boundary if fronteira is None else fronteira
    p = Point(q)
    novo = np.array(q, dtype=float)
    eh_quina = False
    if fronteira.distance(p) < 1e-9:
        disco = p.buffer(RAIO_TESTE, quad_segs=64)
        dentro = disco.intersection(P)
        frac = dentro.area / disco.area
        eh_quina = frac < 0.45 or frac > 0.55
        c = np.array(dentro.centroid.coords[0]) - novo
        novo = novo + DESLOC * c / np.linalg.norm(c)
        if not P.contains(Point(novo)):
            raise ValueError(f"deslocamento de {q} saiu de P")
    return novo, eh_quina


def gerar_posicoes(inst: Instancia) -> Posicoes:
    P = inst.P
    Pb = P.buffer(1e-9)
    fronteira = P.boundary
    pts, orig, reg, quina, kappa = [], [], [], [], []
    for r, regiao in enumerate(inst.regioes):
        if regiao.tipo == "circulo":
            cx, cy, raio = regiao.circulo
            for q in pontos_circulo(cx, cy, raio, regiao.U):
                u = (np.array(q) - [cx, cy]) / raio
                novo = np.array([cx, cy]) + (raio + DESLOC) * u
                if not P.contains(Point(novo)):
                    raise ValueError(f"posição {q} do poste {regiao.id} não tem espaço livre a 1 cm")
                pts.append(novo); orig.append(q); reg.append(r); quina.append(False)
                kappa.append(regiao.kappa)
            continue
        if regiao.tipo == "polilinha":
            candidatos = pontos_polilinha(regiao.polilinha, regiao.U)
        else:
            candidatos = pontos_retangulo(regiao)
            fora = [q for q in candidatos if not Pb.contains(Point(q))]
            if fora:
                log.warning("região %s: %d de %d pontos da grade caem fora da região livre e foram "
                            "descartados: %s", regiao.id, len(fora), len(candidatos), fora)
                candidatos = [q for q in candidatos if Pb.contains(Point(q))]
        for q in candidatos:
            p = Point(q)
            if not Pb.contains(p):
                raise ValueError(f"posição {q} da região {regiao.id} fora da planta")
            novo, eh_quina = deslocar_para_dentro(q, P, fronteira)
            pts.append(novo); orig.append(q); reg.append(r); quina.append(eh_quina)
            kappa.append(regiao.kappa)
    if not pts and not inst.cameras_fixas:
        raise ValueError("nenhuma posição gerada (todas as regiões com U = 0?)")
    # sem posições, mas com câmeras fixas: avalia só a instalação existente
    return Posicoes(np.array(pts, dtype=float).reshape(-1, 2), np.array(orig, dtype=float).reshape(-1, 2),
                    np.array(reg, dtype=np.int64), np.array(quina, dtype=bool),
                    np.array(kappa, dtype=np.int64))
