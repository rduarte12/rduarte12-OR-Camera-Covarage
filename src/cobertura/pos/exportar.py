"""Exportação dos resultados: CSV (1 linha por ponto) com cabeçalho de metadados,
meta.json (ambiente + configuração) e solucoes.json (configurações (l, t, θ) de cada ponto)."""
from __future__ import annotations

import csv
import dataclasses
import json
from pathlib import Path

import numpy as np

from ..epsilon import Fronteira
from ..reprodutibilidade import coletar_ambiente
from ..tipos import DadosCobertura
from .destaques import destacar

COLUNAS = ["iteracao", "B", "custo_f2", "cobertura_f1", "cobertura_vis_f1vis", "n_cameras",
           "z_P", "status_P", "status_Q", "tempo_P_s", "tempo_Q_s", "destaque"]


def _json_default(o):
    if isinstance(o, np.ndarray):
        return o.tolist()
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating,)):
        return float(o)
    if dataclasses.is_dataclass(o):
        return dataclasses.asdict(o)
    return str(o)


def meta_execucao(dados: DadosCobertura, fr: Fronteira, extra: dict | None = None) -> dict:
    meta_dados = {k: v for k, v in dados.meta.items()
                  if not isinstance(v, np.ndarray)}  # arrays grandes ficam fora do cabeçalho
    return {
        "ambiente": coletar_ambiente(),
        "solver": dataclasses.asdict(fr.cfg),
        "metodo": {"modo": fr.modo, "delta_c": fr.delta_c, "fronteira_exata": fr.exata(),
                   "n_P": fr.n_P, "n_Q": fr.n_Q, "info_modo": fr.info,
                   "tempo_total_s": round(fr.tempo_total_s, 3), "avisos": fr.avisos},
        "dados": {"hash": dados.hash(), "G": dados.n_quadrados, "J": dados.n_configs,
                  "L": dados.n_posicoes, "W": dados.W, **meta_dados},
        **(extra or {}),
    }


def _reais(dados: DadosCobertura, v):
    """Custo interno -> reais (custos decimais são guardados em centavos; ver instancia.py)."""
    e = int(dados.meta.get("escala_custo", 1))
    if not np.isfinite(v):                    # B = inf (primeiro P(B))
        return float(v)
    return int(v) if e == 1 else round(float(v) / e, 2)


def instalacao(dados: DadosCobertura, j: int) -> dict:
    """Uma câmera escolhida (coluna j de x): índices do modelo + dados legíveis.
    tipo_nome, ponto (coordenadas originais da posição, unidade da instância), regiao e custo só
    existem quando dados.meta os traz (instâncias com geometria); sintéticos ficam só com índices."""
    j = int(j)
    l, t = int(dados.pos_de_j[j]), int(dados.tipo_de_j[j])
    d = {"j": j, "posicao": l, "tipo": t, "theta": float(dados.theta_de_j[j]), "custo": _reais(dados, dados.custo[j])}
    m = dados.meta
    tipos = m.get("tipos")
    if tipos is not None and t < len(tipos) and "nome" in tipos[t]:
        d["tipo_nome"] = tipos[t]["nome"]
    if "posicoes" in m:
        d["ponto"] = [round(float(v), 6) for v in np.asarray(m["posicoes"])[l]]
    regioes = m.get("regioes")
    r = int(dados.regiao_de_j[j])
    if regioes is not None and 0 <= r < len(regioes):
        d["regiao"] = regioes[r].get("id", r)
    return d


def exportar(dados: DadosCobertura, fr: Fronteira, pasta: str | Path,
             f1_vis: dict[int, float | None] | None = None, extra: dict | None = None) -> Path:
    """Grava fronteira.csv, meta.json e solucoes.json em `pasta`. Devolve a pasta."""
    pasta = Path(pasta)
    pasta.mkdir(parents=True, exist_ok=True)
    meta = meta_execucao(dados, fr, extra)
    dest = destacar(fr.pontos, fr.alfa_C)
    f1_vis = f1_vis or {}

    with open(pasta / "fronteira.csv", "w", newline="", encoding="utf-8") as fh:
        for chave in ("dados", "solver", "metodo"):
            fh.write(f"# {chave}: {json.dumps(meta[chave], default=_json_default, ensure_ascii=False)}\n")
        fh.write(f"# ambiente: {json.dumps(meta['ambiente'], ensure_ascii=False)}\n")
        wr = csv.writer(fh)
        wr.writerow(COLUNAS)
        for p in fr.ordenada():
            wr.writerow([p.iteracao, _reais(dados, p.B), _reais(dados, p.f2), f"{p.f1:.10f}",
                         "" if f1_vis.get(p.iteracao) is None else f"{f1_vis[p.iteracao]:.10f}",
                         p.n_cameras, f"{p.z_P:.10f}", p.status_P, p.status_Q,
                         f"{p.tempo_P_s:.4f}", f"{p.tempo_Q_s:.4f}",
                         "+".join(dest.rotulos(p))])

    meta["destaques"] = {k: (None if p is None else {"custo": _reais(dados, p.f2), "f1": p.f1, "iteracao": p.iteracao})
                         for k, p in dest.como_dict().items()}
    meta["destaques_alfa_C"] = dest.alfa_C
    meta["destaques_cobertura_alfa_exato"] = fr.exata() or bool(fr.info.get("C_origem", "").startswith("Q("))
    (pasta / "meta.json").write_text(json.dumps(meta, indent=2, default=_json_default,
                                                ensure_ascii=False), encoding="utf-8")
    sol = {str(p.iteracao): [instalacao(dados, j) for j in p.x] for p in fr.pontos}
    (pasta / "solucoes.json").write_text(json.dumps(sol, indent=1), encoding="utf-8")
    return pasta
