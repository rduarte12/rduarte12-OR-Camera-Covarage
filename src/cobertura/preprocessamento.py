"""Etapa 1 do pipeline: instância -> DadosCobertura, com cache por instância.

Cache: cache/<nome>_<hash da instância>_<versão do pacote>.pkl (pickle de shapely 2.x).
"""
from __future__ import annotations

import logging
import pickle
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import __version__
from .geometria.configuracoes import Configuracoes, CoberturaFixas, cobertura_fixas, gerar_configuracoes
from .geometria.malha import Malha, gerar_malha
from .geometria.posicoes import Posicoes, gerar_posicoes
from .geometria.reducoes import reduzir
from .instancia import Instancia, ler_instancia
from .tipos import DadosCobertura

log = logging.getLogger(__name__)
RAIZ = Path(__file__).resolve().parents[2]


@dataclass
class GeometriaProcessada:
    instancia: Instancia
    malha: Malha
    posicoes: Posicoes
    configs: Configuracoes
    dados: DadosCobertura
    tempos_s: dict
    fixas: CoberturaFixas | None = None     # câmeras fixas; None nos caches antigos

    @property
    def P(self):
        return self.instancia.P

    @property
    def perfil_solver(self) -> str:
        return self.instancia.perfil_solver

    def poligono_visto(self, j_reduzido: int):
        """V_j da configuração j do modelo reduzido."""
        return self.configs.V[int(self.dados.meta["config_original"][j_reduzido])]

    @property
    def poligonos_fixos(self) -> list:
        """V_f das câmeras fixas (sempre instaladas)."""
        return [] if self.fixas is None else list(self.fixas.V)


def preprocessar(origem: str | Path | Instancia, usar_cache: bool = True,
                 pasta_cache: Path | None = None) -> GeometriaProcessada:
    inst = origem if isinstance(origem, Instancia) else ler_instancia(origem)
    pasta_cache = pasta_cache or RAIZ / "cache"
    arq = pasta_cache / f"{inst.nome}_{inst.hash()}_v{__version__}.pkl"
    if usar_cache and arq.exists():
        log.info("cache: %s", arq)
        return pickle.loads(arq.read_bytes())

    t = {}
    t0 = time.perf_counter(); malha = gerar_malha(inst.P, inst.h); t["malha"] = time.perf_counter() - t0
    t0 = time.perf_counter(); pos = gerar_posicoes(inst); t["posicoes"] = time.perf_counter() - t0
    cfg = gerar_configuracoes(inst, malha, pos); t["configuracoes"] = cfg.tempo_s
    fixas = None
    if inst.cameras_fixas:  # quadrados cobertos pelas fixas saem do modelo (peso em w_fixo)
        t0 = time.perf_counter(); fixas = cobertura_fixas(inst, malha); t["fixas"] = time.perf_counter() - t0
    t0 = time.perf_counter()
    red = reduzir(cfg.abar, malha.w, None if fixas is None else fixas.coberto)
    t["reducoes"] = time.perf_counter() - t0
    m = red.configs_mantidas
    dados = DadosCobertura(
        abar=red.abar, w=red.w, W=malha.W, custo=np.array([inst.tipos[k].custo for k in cfg.tipo[m]]),
        pos_de_j=cfg.pos[m], regiao_de_j=pos.regiao[cfg.pos[m]], tipo_de_j=cfg.tipo[m],
        kappa=pos.kappa, theta_de_j=cfg.theta[m],
        meta={"origem": "instancia", "instancia": inst.nome, "hash_instancia": inst.hash(),
              "h": inst.h, "delta_theta": inst.delta_theta, "seed": inst.seed,
              "escala_custo": inst.escala_custo,
              "tipos": [dict(nome=tp.nome, fov=tp.fov, alcance=tp.alcance, custo=tp.custo)
                        for tp in inst.tipos],
              "n_posicoes_quina": int(pos.quina.sum()),
              "regioes": [dict(id=r.id, tipo=r.tipo, U=r.U, kappa=r.kappa,
                               n_posicoes=int((pos.regiao == i).sum()))
                          for i, r in enumerate(inst.regioes)],
              "centros_quadrados": malha.centros, "grupo_de_quadrado": red.grupo_de_quadrado,
              "posicoes": pos.originais, "posicoes_vis": pos.pontos, "config_original": m, "reducoes": red.estatisticas,
              "tempos_preprocessamento_s": t},
        w_fixo=0.0 if fixas is None else float(malha.w[fixas.coberto].sum()),
        custo_fixo=sum(c.custo for c in inst.cameras_fixas),
    )
    if fixas is not None:
        dados.meta["f1_fixas"] = dados.f1_base
        dados.meta["custo_fixas"] = dados.custo_fixo
        dados.meta["cameras_fixas"] = [
            dict(id=c.id, ponto=list(c.ponto), tipo=c.tipo, tipo_nome=inst.tipos[c.tipo].nome,
                 theta=c.theta, custo=c.custo,
                 f1_sozinha=float(malha.w[g].sum() / malha.W))
            for c, g in zip(inst.cameras_fixas, fixas.coberto_por_camera)]
    geo = GeometriaProcessada(inst, malha, pos, cfg, dados, t, fixas)
    if usar_cache:
        pasta_cache.mkdir(parents=True, exist_ok=True)
        arq.write_bytes(pickle.dumps(geo))
    return geo
