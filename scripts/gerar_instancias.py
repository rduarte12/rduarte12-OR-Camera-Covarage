"""Gera instancias/*.json de forma determinística (seed fixa).

Catálogo de câmeras: valores hipotéticos de FOV, alcance e custo (não são câmeras reais).
Custos múltiplos de 50 -> Δc = 50. Para mudar, ajustar aqui e regenerar.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

RAIZ = Path(__file__).resolve().parents[1]
SEED = 0

TIPOS_INTERNOS = [  # sala e corredor
    {"nome": "grande_angular", "fov": 110, "alcance": 5.0, "custo": 250},
    {"nome": "padrao", "fov": 90, "alcance": 8.0, "custo": 350},
    {"nome": "tele", "fov": 60, "alcance": 12.0, "custo": 450},
]
TIPOS_RUA = [  # sem o tipo de 25 m (longo_alcance, FOV 30°, R$ 600),
    # que tornava o P(B) da rua intratável (gap de 460% em 120 s com h = 0,5 m)
    {"nome": "padrao", "fov": 90, "alcance": 10.0, "custo": 350},
    {"nome": "tele", "fov": 60, "alcance": 15.0, "custo": 450},
]


KAPPA = 3   # câmeras por posição em todas as regiões


def _paredes(c, Us, prefixo="parede"):
    """Uma região independente por lado do polígono c (lado i: c[i] -> c[i+1]), com U = Us[i]."""
    assert len(Us) == len(c)
    return [{"id": f"{prefixo}_{i}", "polilinha": [c[i], c[(i + 1) % len(c)]], "U": u, "kappa": KAPPA}
            for i, u in enumerate(Us)]


def sala():
    c = [[0, 0], [10, 0], [10, 8], [0, 8]]
    return {"nome": "sala", "perfil_solver": "sala", "unidade": "m", "seed": SEED, "contorno": c,
            "obstaculos": [],
            # lados 10, 8, 10, 8 m -> U 5, 4, 5, 4 (espaçamento 2,5 e 2,67 m; quinas em duas regiões)
            "regioes": _paredes(c, [5, 4, 5, 4]),
            "tipos": TIPOS_INTERNOS,
            "discretizacao": {"h": 0.25, "delta_theta": 15}}


def corredor():
    # L: braço horizontal 20 x 4 e braço vertical 4 x 11; pilar 0,6 x 0,6 no braço vertical
    c = [[0, 0], [20, 0], [20, 4], [4, 4], [4, 15], [0, 15]]
    pilar = [[1.7, 9.2], [2.3, 9.2], [2.3, 9.8], [1.7, 9.8]]
    return {"nome": "corredor", "perfil_solver": "corredor", "unidade": "m", "seed": SEED,
            "contorno": c, "obstaculos": [pilar],
            # lados 20, 4, 16, 11, 4, 15 m -> U 8, 2, 6, 4, 2, 6; cada face do pilar (0,6 m) U = 2
            "regioes": _paredes(c, [8, 2, 6, 4, 2, 6]) + _paredes(pilar, [2, 2, 2, 2], "pilar"),
            "tipos": TIPOS_INTERNOS,
            "discretizacao": {"h": 0.25, "delta_theta": 15}}


def rua():
    rng = np.random.default_rng(SEED)
    c = [[0, 0], [100, 0], [100, 20], [0, 20]]
    # 8 obstáculos 1 x 1 m (árvores, bancas) nas faixas de calçada (y em [0,5,2,5] e [17,5,19,5])
    obst, xs = [], np.sort(rng.choice(np.arange(5, 95, 3), size=8, replace=False))
    for i, x in enumerate(xs):
        y0 = 1.5 if i % 2 == 0 else 17.5
        obst.append([[float(x), y0], [float(x) + 1, y0], [float(x) + 1, y0 + 1], [float(x), y0 + 1]])
    return {"nome": "rua", "perfil_solver": "rua", "unidade": "m", "seed": SEED, "contorno": c,
            "obstaculos": obst,
            # 11 posições por calçada (espaçamento 10 m, pontas incluídas)
            "regioes": [{"id": "calcada_sul", "polilinha": [[0, 0], [100, 0]], "U": 11, "kappa": KAPPA},
                        {"id": "calcada_norte", "polilinha": [[0, 20], [100, 20]], "U": 11, "kappa": KAPPA}],
            "tipos": TIPOS_RUA,
            "discretizacao": {"h": 1.0, "delta_theta": 15}}  # h = 1 m (com 0,5 m o P(B) da rua ficava intratável)


def main():
    pasta = RAIZ / "instancias"
    pasta.mkdir(exist_ok=True)
    for f in (sala, corredor, rua):
        d = f()
        (pasta / f"{d['nome']}.json").write_text(json.dumps(d, indent=1), encoding="utf-8")
        print("gerada", d["nome"])


if __name__ == "__main__":
    main()
