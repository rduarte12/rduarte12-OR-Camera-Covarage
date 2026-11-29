"""Busca por intervalos de orçamento com solves em paralelo, em rodadas síncronas.

Usada pelo modo "balanceada" quando `processos` é informado.

Rodada:
  1. Descarta intervalos fechados ou podados (pelas mesmas regras do modo sequencial).
  2. Ordena os abertos por prioridade e escolhe os orçamentos da rodada: 1 ponto por intervalo,
     nos `processos` melhores; se houver menos intervalos que processos, os processos extras
     dividem os intervalos de maior prioridade em mais partes (k-secção; k = 2 é a ternária).
  3. Resolve todos os P(B) da rodada em paralelo (1 processo por solve; o GLPK é sequencial).
  4. Só depois de todos terminarem, atualiza os intervalos (em ordem de B).
O conjunto de orçamentos de cada rodada depende só dos resultados das rodadas anteriores, não
da ordem de término dos processos: com solver determinístico, o resultado é reprodutível.
Com processos = 1, cada rodada resolve 1 orçamento no meio do intervalo de maior prioridade.

A garantia (balanceada exata se todo P(B) for ótimo e C for o mínimo) usa só a monotonicidade
de z*(B) e vale para qualquer número de processos.
"""
from __future__ import annotations

import logging
import multiprocessing as mp
import time
from concurrent.futures import ProcessPoolExecutor

from .modelo import INF, ModeloCobertura
from .tipos import ConfigSolver, DadosCobertura, PontoFronteira

log = logging.getLogger(__name__)

# ----------------------------------------------------------------------------- processo filho
_MODELO: ModeloCobertura | None = None


def _iniciar_filho(dados: DadosCobertura) -> None:
    global _MODELO
    _MODELO = ModeloCobertura(dados)


def _tarefa(args):
    from .epsilon import _Contador, _resolver_ponto
    B, cfg, it, com_Q = args
    cont = _Contador()
    t0 = time.perf_counter()
    p = _resolver_ponto(_MODELO, B, cfg, it, com_Q, cont)
    return B, p, cont.P, cont.Q, time.perf_counter() - t0


# ----------------------------------------------------------------------------- escolha de pontos
def _pontos_no_intervalo(a: float, b: float, k: int, dc: int) -> list[float]:
    """k orçamentos múltiplos de Δc estritamente dentro de (a, b), igualmente espaçados."""
    ms = {a + dc * max(1, int(((b - a) * q / (k + 1)) // dc)) for q in range(1, k + 1)}
    return sorted(m for m in ms if a < m < b)


def busca_paralela(modelo: ModeloCobertura, cfg: ConfigSolver, dc: int, *,
                   processos: int,
                   max_iteracoes: int = 10_000, info: dict | None = None,
                   avisos: list[str] | None = None,
                   alfa_C: float = 0.99) -> tuple[list[PontoFronteira], int, int]:
    """Busca da solução balanceada. Devolve (pontos encontrados, nº de P, nº de Q)."""
    from .epsilon import _Contador, _pontos_iniciais, _referencia, origem_C

    info = info if info is not None else {}
    avisos = avisos if avisos is not None else []
    cont = _Contador()
    t0 = time.perf_counter()
    c0, f0 = float(modelo.dados.custo_fixo), modelo.dados.f1_base   # ponto base

    com_Q = False   # pontos intermediários sem Q (os iniciais têm Q: _pontos_iniciais)
    ini = _pontos_iniciais(modelo, cfg, cont, alfa_C, avisos)
    if ini is None:
        return [], cont.P, cont.Q
    pontos, abertos, F, p_max, ref_exata, it = ini
    log.info("rodada 0  maior cobertura: custo=%d  f1=%.6f  status=%s/%s  %.1fs", p_max.f2,
             p_max.f1, p_max.status_P, p_max.status_Q, p_max.tempo_P_s + p_max.tempo_Q_s)

    def ref() -> PontoFronteira:
        return _referencia(pontos, F, alfa_C)

    def C_atual() -> float:
        return float(ref().f2)

    def g(p: PontoFronteira, C: float) -> float:
        r = ref()
        return (p.f1 - f0) / (r.f1 - f0) - (p.f2 - c0) / (r.f2 - c0)

    def fechado(i) -> bool:
        a, fa, b, fb = i
        return fb - fa <= 1e-12 or b - a <= dc

    def prioridade(i, C):
        a, fa, b, fb = i
        return (fb - f0) / (ref().f1 - f0) - (a + dc - c0) / (C - c0)   # limite superior de g

    historico_C, rodadas = [C_atual()], []
    ctx = mp.get_context("spawn")             # igual em Linux, macOS e Windows
    pool = (ProcessPoolExecutor(processos, mp_context=ctx, initializer=_iniciar_filho,
                                initargs=(modelo.dados,)) if processos > 1 else None)
    try:
        while True:
            C = C_atual()
            abertos = [i for i in abertos if not fechado(i)]
            if abertos:
                melhor = max((p for p in pontos if p.f1 > 0), key=lambda p: (g(p, C), -p.f2))
                abertos = [i for i in abertos if prioridade(i, C) > g(melhor, C) + 1e-12]
            if not abertos:
                break
            if it >= max_iteracoes:
                avisos.append(f"max_iteracoes={max_iteracoes} atingido: busca incompleta")
                break
            abertos.sort(key=lambda i: (-prioridade(i, C), i[0]))
            # distribui os processos: 1 por intervalo; extras aos de maior prioridade
            sel = abertos[:processos]
            k = [1] * len(sel)
            for e in range(processos - len(sel)):
                k[e % len(sel)] += 1
            plano = []  # (intervalo, [orçamentos])
            for i, ki in zip(sel, k):
                ms = _pontos_no_intervalo(i[0], i[2], ki, dc)
                if ms:
                    plano.append((i, ms))
            if not plano:
                break
            tarefas = []
            for _, ms in plano:
                for m in ms:
                    it += 1
                    tarefas.append((m, cfg, it, com_Q))
            tr = time.perf_counter()
            if pool is None:
                res = [_tarefa_local(modelo, t) for t in tarefas]
            else:
                res = list(pool.map(_tarefa, tarefas))
            por_B = {}
            for B, p, nP, nQ, dt in res:
                cont.P += nP
                cont.Q += nQ
                por_B[B] = p
                if p is not None:
                    pontos.append(p)
            dur = time.perf_counter() - tr
            rodadas.append({"orcamentos": [t[0] for t in tarefas], "tempo_s": round(dur, 2),
                            "tempos_solves_s": [round(r[4], 2) for r in res]})
            log.info("rodada %d  B=%s  -> %s  (%.1fs)", len(rodadas), [t[0] for t in tarefas],
                     [(None if por_B[t[0]] is None else (por_B[t[0]].f2, round(por_B[t[0]].f1, 4),
                       por_B[t[0]].status_P)) for t in tarefas], dur)
            # atualiza intervalos
            novos = [i for i in abertos if i not in [pl[0] for pl in plano]]
            for (a, fa, b, fb), ms in plano:
                ant_B, ant_f = a, fa
                for m in ms:
                    p = por_B[m]
                    fm, cm = (f0, c0) if p is None else (p.f1, float(p.f2))
                    novos.append((ant_B, ant_f, max(cm, ant_B), fm))
                    ant_B, ant_f = m, fm
                novos.append((ant_B, ant_f, b, fb))
            abertos = novos
            historico_C.append(C_atual())
    finally:
        if pool is not None:
            pool.shutdown()

    info.update({"processos": processos, "rodadas": rodadas, "n_rodadas": len(rodadas),
                 "tempo_busca_s": round(time.perf_counter() - t0, 2), "historico_C": historico_C})
    C = C_atual()
    pb = max((p for p in pontos if p.f1 > 0), key=lambda p: (g(p, C), -p.f2))
    info.update({
        "F": F, "alfa_C": alfa_C, "C_usado": C, "f_ref": ref().f1, "C_P_infinito": p_max.f2,
        "C_origem": origem_C(ref_exata, alfa_C),
        "balanceada": {"custo": pb.f2, "f1": pb.f1, "g": g(pb, C)},
    })
    return pontos, cont.P, cont.Q


def _tarefa_local(modelo: ModeloCobertura, args):
    from .epsilon import _Contador, _resolver_ponto
    B, cfg, it, com_Q = args
    cont = _Contador()
    t0 = time.perf_counter()
    p = _resolver_ponto(modelo, B, cfg, it, com_Q, cont)
    return B, p, cont.P, cont.Q, time.perf_counter() - t0
