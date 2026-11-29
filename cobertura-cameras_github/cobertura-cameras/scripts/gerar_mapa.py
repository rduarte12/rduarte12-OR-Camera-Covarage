"""Mapa de um ponto qualquer de uma fronteira já calculada (usado pelo editor).

    python scripts/gerar_mapa.py --pasta resultados/editor/<nome>/<data>_<hash> --iteracao 7

Lê da pasta de saída do rodar_fronteira.py: meta.json (argumentos, com o caminho da instância, e hash
dos dados), fronteira.csv (custo e cobertura do ponto) e solucoes.json (câmeras do ponto). Refaz o
pré-processamento da instância (cache em cache/) e confere que o hash dos dados é o mesmo da execução
original antes de desenhar; se não for, aborta (a instância ou o código mudou desde o cálculo).
Saída: <pasta>/mapa_it<iteracao>.png (não recalcula se já existir, salvo --refazer).
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

import numpy as np

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ / "src"))

from cobertura.pos import graficos  # noqa: E402
from cobertura.tipos import PontoFronteira  # noqa: E402


def caminho_instancia(meta: dict) -> Path:
    argv = list(meta.get("argv") or [])
    if "--instancia" not in argv:
        raise SystemExit("meta.json não registra --instancia: mapa só para execuções com instância")
    p = Path(argv[argv.index("--instancia") + 1])
    return p if p.is_absolute() else RAIZ / p


def linha_csv(pasta: Path, iteracao: int) -> dict:
    with open(pasta / "fronteira.csv", encoding="utf-8") as fh:
        for ln in csv.DictReader(l for l in fh if not l.startswith("#")):
            if int(ln["iteracao"]) == iteracao:
                return ln
    raise SystemExit(f"iteração {iteracao} não está em fronteira.csv")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pasta", type=Path, required=True)
    ap.add_argument("--iteracao", type=int, required=True)
    ap.add_argument("--refazer", action="store_true")
    a = ap.parse_args(argv)
    saida = a.pasta / f"mapa_it{a.iteracao}.png"
    if saida.exists() and not a.refazer:
        print(f"já existe -> {saida}")
        return saida
    meta = json.loads((a.pasta / "meta.json").read_text(encoding="utf-8"))
    sol = json.loads((a.pasta / "solucoes.json").read_text(encoding="utf-8"))
    if str(a.iteracao) not in sol:
        raise SystemExit(f"iteração {a.iteracao} não está em solucoes.json")
    ln = linha_csv(a.pasta, a.iteracao)

    from cobertura.preprocessamento import preprocessar
    geo = preprocessar(caminho_instancia(meta))
    dados = geo.dados
    h_orig = meta.get("dados", {}).get("hash")
    if dados.hash() != h_orig:
        raise SystemExit(f"hash dos dados {dados.hash()} ≠ {h_orig} da execução: instância ou código mudou")
    x = np.array(sorted(c["j"] for c in sol[str(a.iteracao)]), dtype=np.int64)
    p = PontoFronteira(iteracao=a.iteracao, B=float(ln["B"]), f1=float(ln["cobertura_f1"]),
                       f2=int(ln["custo_f2"]), x=x, z_P=float(ln["z_P"]),
                       status_P=ln["status_P"], status_Q=ln["status_Q"], tempo_P_s=0, tempo_Q_s=0)
    nome = meta.get("dados", {}).get("instancia", a.pasta.parent.name)
    graficos.grafico_mapa_geo(dados, geo, p, titulo=f"{nome}: ponto {a.iteracao} da fronteira", caminho=saida)
    print(f"mapa -> {saida}")
    return saida


if __name__ == "__main__":
    main()
