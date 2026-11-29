"""Valida uma instância JSON com o próprio solver (autoridade final para o que o editor exporta).

Uso:
  python scripts/validar_instancia.py instancias/sala.json
  python scripts/validar_instancia.py --comparar original.json exportado.json

Saída: JSON com hash da instância, área de P, |L|, Σ U·κ por região. Código de saída 1 em erro de validação
ou diferença na comparação. --comparar compara todos os campos como números float (o JS não distingue 8 de 8.0)
e as posições geradas por gerar_posicoes (tol. 1e-12).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

from cobertura.geometria.posicoes import gerar_posicoes
from cobertura.instancia import ler_instancia


def resumo(caminho: str) -> dict:
    inst = ler_instancia(caminho)
    pos = gerar_posicoes(inst)
    regioes = []
    for i, r in enumerate(inst.regioes):
        n = int((pos.regiao == i).sum())
        regioes.append({"id": r.id, "tipo": r.tipo, "U": r.U, "kappa": r.kappa, "n_posicoes": n})
    return {"arquivo": str(caminho), "nome": inst.nome, "hash_instancia": inst.hash(), "area_P": inst.P.area,
            "n_posicoes": int(len(pos.pontos)), "soma_U_kappa": int(pos.kappa.sum()), "regioes": regioes,
            "_posicoes": pos.originais}


def _normalizar(x):
    """Troca int por float recursivamente (bool mantido)."""
    if isinstance(x, bool):
        return x
    if isinstance(x, (int, float)):
        return float(x)
    if isinstance(x, list):
        return [_normalizar(v) for v in x]
    if isinstance(x, dict):
        return {k: _normalizar(v) for k, v in x.items()}
    return x


def _diferencas(a, b, caminho="$"):
    if type(a) is not type(b):
        return [f"{caminho}: tipo {type(a).__name__} != {type(b).__name__}"]
    if isinstance(a, dict):
        out = [f"{caminho}.{k}: só em um dos arquivos" for k in sorted(set(a) ^ set(b))]
        for k in sorted(set(a) & set(b)):
            out += _diferencas(a[k], b[k], f"{caminho}.{k}")
        return out
    if isinstance(a, list):
        if len(a) != len(b):
            return [f"{caminho}: tamanho {len(a)} != {len(b)}"]
        return [d for i, (u, v) in enumerate(zip(a, b)) for d in _diferencas(u, v, f"{caminho}[{i}]")]
    return [] if a == b else [f"{caminho}: {a!r} != {b!r}"]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("arquivo")
    ap.add_argument("--comparar", metavar="EXPORTADO", help="segundo arquivo a comparar com o primeiro")
    args = ap.parse_args(argv)
    try:
        r1 = resumo(args.arquivo)
    except (ValueError, KeyError) as e:
        print(json.dumps({"arquivo": args.arquivo, "erro": str(e)}, ensure_ascii=False))
        return 1
    if not args.comparar:
        r1.pop("_posicoes")
        print(json.dumps(r1, ensure_ascii=False, indent=1))
        return 0
    try:
        r2 = resumo(args.comparar)
    except (ValueError, KeyError) as e:
        print(json.dumps({"arquivo": args.comparar, "erro": str(e)}, ensure_ascii=False))
        return 1
    d1 = _normalizar(json.loads(Path(args.arquivo).read_text(encoding="utf-8")))
    d2 = _normalizar(json.loads(Path(args.comparar).read_text(encoding="utf-8")))
    difs = _diferencas(d1, d2)
    p1, p2 = r1["_posicoes"], r2["_posicoes"]
    if p1.shape != p2.shape:
        difs.append(f"posições: {p1.shape} != {p2.shape}")
    elif len(p1) and np.abs(p1 - p2).max() > 1e-12:
        difs.append(f"posições: diferença máxima {np.abs(p1 - p2).max():.3e} > 1e-12")
    print(json.dumps({"iguais": not difs, "diferencas": difs[:50], "n_diferencas": len(difs),
                      "hash_1": r1["hash_instancia"], "hash_2": r2["hash_instancia"]}, ensure_ascii=False, indent=1))
    return 0 if not difs else 1


if __name__ == "__main__":
    sys.exit(main())
