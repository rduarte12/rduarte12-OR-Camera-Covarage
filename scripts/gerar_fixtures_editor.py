"""Gera as fixtures douradas do editor (resultados de referência do solver para os testes do editor).

Para cada caso grava editor/tests/fixtures/<caso>.json com a instância e o que o solver produz:
posições ORIGINAIS de gerar_posicoes (sem o deslocamento de 1 cm), região e κ de cada uma, pontos de teto
descartados, área de P e o polígono de 128 vértices de cada poste. Também grava escolher_grade.json.
O núcleo JS (nucleo/posicoes.js, geometria.js) deve reproduzir tudo com erro <= 1e-9 e na mesma ordem.

Uso: python scripts/gerar_fixtures_editor.py      (determinístico; sem aleatoriedade)
"""
from __future__ import annotations

import json
from pathlib import Path

from shapely import Point

from cobertura import __version__
from cobertura.geometria.posicoes import escolher_grade, gerar_posicoes, pontos_retangulo
from cobertura.instancia import instancia_de_dict, poligono_circulo

RAIZ = Path(__file__).resolve().parents[1]
SAIDA = RAIZ / "editor" / "tests" / "fixtures"
TIPOS = [{"nome": "padrao", "fov": 90, "alcance": 8.0, "custo": 350}]
DISC = {"h": 0.25, "delta_theta": 15}


def base(nome, contorno, regioes, obstaculos=()):
    return {"nome": nome, "perfil_solver": "padrao", "unidade": "m", "seed": 0, "contorno": contorno,
            "obstaculos": list(obstaculos), "regioes": regioes, "tipos": TIPOS, "discretizacao": DISC}


RET = [[0, 0], [10, 0], [10, 8], [0, 8]]
CASOS = {
    "diagonal": base("diagonal", [[0, 0], [10, 0], [3, 7]], [
        {"id": "parede_diag", "polilinha": [[10, 0], [3, 7]], "U": 4, "kappa": 2},
        {"id": "parede_diag_parcial", "polilinha": [[7.2, 2.8], [4.1, 5.9]], "U": 3, "kappa": 1}]),
    "quina": base("quina", RET, [
        {"id": "parede_quina", "polilinha": [[8, 0], [10, 0], [10, 3]], "U": 5, "kappa": 3},
        {"id": "parede_u1", "polilinha": [[0, 8], [0, 1]], "U": 1, "kappa": 1},
        {"id": "parede_u0", "polilinha": [[2, 8], [6, 8]], "U": 0, "kappa": 1}]),
    "pilar_fechado": base("pilar_fechado", RET, [
        {"id": "pilar_faces", "polilinha": [[4, 3], [6, 3], [6, 5], [4, 5], [4, 3]], "U": 6, "kappa": 1}],
        obstaculos=[[[4, 3], [6, 3], [6, 5], [4, 5]]]),
    "poste": base("poste", RET, [
        {"id": "poste_1", "circulo": [3.0, 4.0, 0.3], "U": 5, "kappa": 2},
        {"id": "poste_2", "circulo": [7.25, 2.5, 0.15], "U": 1, "kappa": 1}],
        obstaculos=[{"circulo": [3.0, 4.0, 0.3]}, {"circulo": [7.25, 2.5, 0.15]}]),
    "teto": base("teto", [[0, 0], [14, 0], [14, 9], [5, 9], [5, 6], [0, 6]], [
        {"id": "teto_auto", "retangulo": [[6.5, 2.5], [11.5, 2.5], [11.5, 7.5], [6.5, 7.5]], "U": 9, "kappa": 1},
        {"id": "teto_grade", "retangulo": [[1, 1], [4, 1], [4, 5], [1, 5]], "U": 4, "kappa": 2, "grade": [1, 4]},
        {"id": "teto_u1", "retangulo": [[12, 6], [13, 6], [13, 8], [12, 8]], "U": 1, "kappa": 1},
        {"id": "teto_retangular", "retangulo": [[0.5, 0.5], [13.5, 0.5], [13.5, 1.5], [0.5, 1.5]], "U": 6, "kappa": 1}],
        obstaculos=[[[8.7, 4.7], [9.3, 4.7], [9.3, 5.3], [8.7, 5.3]]]),
}
for nome in ("sala", "corredor", "rua"):
    CASOS[nome] = json.loads((RAIZ / "instancias" / f"{nome}.json").read_text(encoding="utf-8"))


def esperado(bruto: dict) -> dict:
    inst = instancia_de_dict(bruto)
    pos = gerar_posicoes(inst)
    Pb = inst.P.buffer(1e-9)
    descartados = [{"regiao": r.id, "ponto": list(q)}
                   for r in inst.regioes if r.tipo == "retangulo"
                   for q in pontos_retangulo(r) if not Pb.contains(Point(q))]
    circulos = {r.id: [list(c) for c in poligono_circulo(*r.circulo).exterior.coords]
                for r in inst.regioes if r.tipo == "circulo"}
    return {"posicoes": pos.originais.tolist(), "regiao": [inst.regioes[i].id for i in pos.regiao],
            "kappa": pos.kappa.tolist(), "descartados": descartados, "area_P": inst.P.area,
            "circulos_128": circulos}


def main() -> None:
    SAIDA.mkdir(parents=True, exist_ok=True)
    for nome, bruto in CASOS.items():
        out = {"gerado_por": f"scripts/gerar_fixtures_editor.py (cobertura {__version__})", "caso": nome,
               "instancia": bruto, "esperado": esperado(bruto)}
        (SAIDA / f"{nome}.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"{nome}: {len(out['esperado']['posicoes'])} posições, {len(out['esperado']['descartados'])} descartadas")
    grades = [{"U": U, "Lx": Lx, "Ly": Ly, "grade": list(escolher_grade(U, Lx, Ly))}
              for U in (1, 2, 4, 6, 9, 12, 16, 7)
              for Lx, Ly in ((1, 1), (5, 5), (13, 1), (1, 13), (3, 4), (4, 3), (2, 1), (10, 7))]
    (SAIDA / "escolher_grade.json").write_text(json.dumps(grades, indent=1) + "\n", encoding="utf-8")
    print(f"escolher_grade: {len(grades)} casos")


if __name__ == "__main__":
    main()
