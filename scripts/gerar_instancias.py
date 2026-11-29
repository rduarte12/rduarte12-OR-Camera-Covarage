"""Gera instancias/*.json de forma determinística (seed fixa).

Catálogo de câmeras: valores hipotéticos de FOV, alcance e custo (não são câmeras reais).
Custos múltiplos de 50 -> Δc = 50. Para mudar, ajustar aqui e regenerar.
"""
from __future__ import annotations

import json
from pathlib import Path


RAIZ = Path(__file__).resolve().parents[1]
SEED = 0

TIPOS_INTERNOS = [  # sala e corredor
    {"nome": "grande_angular", "fov": 110, "alcance": 5.0, "custo": 250},
    {"nome": "padrao", "fov": 90, "alcance": 8.0, "custo": 350},
    {"nome": "tele", "fov": 60, "alcance": 12.0, "custo": 450},
]
TIPOS_RUA = [  # rua: só grande-angular e padrão
    {"nome": "grande_angular", "fov": 110, "alcance": 5.0, "custo": 250},
    {"nome": "padrao", "fov": 90, "alcance": 8.0, "custo": 350},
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
            # malha e direções mais grossas que na sala (h = 0,5 m, Δθ = 30°): fronteira completa
            # em cerca de 2 min com o GLPK
            "discretizacao": {"h": 0.5, "delta_theta": 30}}


def rua():
    # trecho de 30 x 8 m; três postes (círculos de raio 0,15 m) na calçada sul, 4 posições em volta
    # de cada; calçada norte com 4 posições (pontas incluídas)
    postes = [[5.0, 0.5, 0.15], [15.0, 0.5, 0.15], [25.0, 0.5, 0.15]]
    return {"nome": "rua", "perfil_solver": "rua", "unidade": "m", "seed": SEED,
            "contorno": [[0, 0], [30, 0], [30, 8], [0, 8]],
            "obstaculos": [{"circulo": c} for c in postes],
            # κ = 1 na rua: com κ = 3, vários P(B) não terminavam em 60 s
            "regioes": [{"id": f"poste_{i + 1}", "circulo": c, "U": 4, "kappa": 1}
                        for i, c in enumerate(postes)]
                       + [{"id": "calcada_norte", "polilinha": [[0, 8], [30, 8]], "U": 4, "kappa": 1}],
            "tipos": TIPOS_RUA,
            "discretizacao": {"h": 1.0, "delta_theta": 30}}


def main():
    pasta = RAIZ / "instancias"
    pasta.mkdir(exist_ok=True)
    for f in (sala, corredor, rua):
        d = f()
        (pasta / f"{d['nome']}.json").write_text(json.dumps(d, indent=1), encoding="utf-8")
        print("gerada", d["nome"])


if __name__ == "__main__":
    main()
