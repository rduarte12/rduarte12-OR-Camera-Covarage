"""Laço ε-restrito sobre o orçamento, em ordem decrescente.

Modo "exato" (padrão):
    1. Δc <- mdc(K_t); B <- +inf.
    2. Resolver P(B) -> f̂. Se f̂ = 0, registrar (0, 0) e parar.
    3. Resolver Q(f̂) -> (x*, f₂*). Registrar (f₂*, f₁(x*)).
    4. B <- f₂* - Δc. Se B < min_t K_t, registrar (0, 0) e parar. Senão, voltar ao passo 2.

Modo "grade": B_k = k·C_max/n, k = 1..n-1, onde C_max é o custo do ponto de maior cobertura.
Devolve um subconjunto da fronteira exata.

Câmeras fixas: custos e coberturas são TOTAIS (incluem as fixas). O ponto (0, 0)
vira o ponto base (c₀, f₀) = (custo_fixo, w_fixo/W): o laço para quando f̂ <= f₀ ou
B < c₀ + min K_t, a balanceada começa no intervalo [c₀, ...] e o modo grade usa
B_k = c₀ + k·(C_max - c₀)/n. Sem fixas, c₀ = f₀ = 0.
"""
from __future__ import annotations

import logging
import math
import time
from dataclasses import dataclass, field
from functools import reduce

import numpy as np

from .pos.destaques import ALFA_C
from .modelo import INF, ModeloCobertura, resolver_P, resolver_Q
from .tipos import ConfigSolver, DadosCobertura, PontoFronteira, ResultadoSolver

log = logging.getLogger(__name__)

TOL_ZERO = 1e-9  # f̂ abaixo disto é tratado como cobertura nula


@dataclass
class Fronteira:
    pontos: list[PontoFronteira]            # ordem de obtenção (custo decrescente); inclui (0, 0)
    modo: str
    delta_c: int
    tempo_total_s: float
    cfg: ConfigSolver
    avisos: list[str] = field(default_factory=list)
    n_P: int = 0                            # nº de P(B) resolvidos (B&B)
    n_Q: int = 0                            # nº de Q(f̂, B) resolvidos
    info: dict = field(default_factory=dict)  # dados específicos do modo (ex.: C usado)
    alfa_C: float = ALFA_C                  # referência da balanceada (pos/destaques.py)

    def ordenada(self) -> list[PontoFronteira]:
        """Pontos por custo crescente."""
        return sorted(self.pontos, key=lambda p: (p.f2, p.f1))

    def exata(self) -> bool:
        """True se todos os P(B) e Q terminaram com status ótimo e modo exato."""
        return self.modo == "exato" and all(
            p.status_P == "otimo" and p.status_Q in ("otimo", "nao_resolvido")
            for p in self.pontos if p.status_P != "-")


def _ponto_nulo(iteracao: int, B: float, dados: DadosCobertura) -> PontoFronteira:
    """Ponto base (c₀, f₀): só as câmeras fixas ((0, 0) sem fixas)."""
    return PontoFronteira(iteracao=iteracao, B=B, f1=dados.f1_base, f2=dados.custo_fixo,
                          x=np.array([], dtype=int), z_P=dados.f1_base,
                          status_P="-", status_Q="-", tempo_P_s=0.0, tempo_Q_s=0.0)


class _Contador:
    def __init__(self):
        self.P = 0
        self.Q = 0


def _resolver_ponto(modelo: ModeloCobertura, B: float, cfg: ConfigSolver, it: int,
                    com_Q: bool = True,
                    cont: _Contador | None = None) -> PontoFronteira | None:
    """Passos 2–3 para um orçamento B. Devolve None se f̂ = f₀ (só as fixas; 0 sem fixas).
    Sem Q (com_Q=False, pontos intermediários da balanceada), x* = solução de P(B): pode ser
    fracamente dominada (mesma cobertura com custo maior que o mínimo)."""
    dados = modelo.dados
    cont = cont or _Contador()
    rp = resolver_P(modelo, B, cfg)
    cont.P += 1
    if rp.x is None:
        raise RuntimeError(f"P(B={B}) sem solução viável (status {rp.status})")
    f_hat = dados.f1_de_x(rp.x)  # recalculado de x (y é contínua)
    if f_hat <= dados.f1_base + TOL_ZERO:
        return None
    if com_Q:
        rq = resolver_Q(modelo, f_hat, cfg, B)
        cont.Q += 1
    else:
        rq = ResultadoSolver("nao_resolvido", None, None, None, 0.0)
    # x* = a mais barata entre a solução de Q e a de P(B) (ambas com f₁ >= f̂ e custo <= B).
    # Só difere de rq.x se Q parar por limite de tempo com incumbente pior que o de P(B).
    x_star = rp.x
    if rq.x is not None and dados.f1_de_x(rq.x) >= f_hat - 1e-6 \
            and dados.f2_de_x(rq.x) <= dados.f2_de_x(rp.x):
        x_star = rq.x
    f1, f2 = dados.f1_de_x(x_star), dados.f2_de_x(x_star)
    # Salvaguarda: objetivo informado pelo solver = custo recalculado de x*.
    if x_star is rq.x and rq.objetivo is not None and abs(rq.objetivo - f2) > 1e-6 * max(1, f2):
        raise RuntimeError(f"Q em B={B}: objetivo do solver {rq.objetivo} != custo de x* {f2}")
    if f1 < f_hat - 1e-6 or f2 > B + 1e-9:
        raise RuntimeError(f"Q inconsistente em B={B}: f̂={f_hat}, f1={f1}, f2={f2}")
    return PontoFronteira(
        iteracao=it, B=B, f1=f1, f2=f2, x=np.flatnonzero(np.round(x_star) == 1),
        z_P=f_hat,
        status_P=rp.status, status_Q=rq.status,
        tempo_P_s=rp.tempo_s, tempo_Q_s=rq.tempo_s,
    )


def mdc_custos(dados: DadosCobertura) -> int:
    """Δc = mdc dos custos K_t presentes."""
    return int(reduce(math.gcd, np.unique(dados.custo).tolist()))


def fronteira_epsilon(dados: DadosCobertura, cfg: ConfigSolver | None = None, modo: str = "exato",
                      n_grade: int = 20,
                      max_iteracoes: int = 10_000,
                      processos: int | None = None,
                      alfa_C: float = ALFA_C) -> Fronteira:
    """modo: "exato" | "grade" | "balanceada" (ver _balanceada).
    Exato e grade resolvem Q em todo ponto; a balanceada só na referência."""
    cfg = cfg or ConfigSolver()
    cont = _Contador()
    t0 = time.perf_counter()
    if dados.n_configs == 0:  # nada a escolher (ex.: fixas cobrem tudo que é cobrível)
        return Fronteira([_ponto_nulo(1, INF, dados)], modo, 0, time.perf_counter() - t0, cfg,
                         ["nenhuma configuração no modelo: fronteira = ponto base"], alfa_C=alfa_C)
    modelo = ModeloCobertura(dados)
    dc = mdc_custos(dados)
    c0 = dados.custo_fixo
    K_min = int(dados.custo.min())
    pontos: list[PontoFronteira] = []
    avisos: list[str] = []
    nulo = lambda it, B: _ponto_nulo(it, B, dados)  # noqa: E731
    info: dict = {}  # preenchido só por balanceada / busca paralela; vazio nos demais modos
    if processos is not None and modo != "balanceada":
        avisos.append(f"--processos={processos} ignorado no modo {modo} (só balanceada)")

    if modo == "exato":
        B, it = INF, 1
        while it <= max_iteracoes:
            p = _resolver_ponto(modelo, B, cfg, it, cont=cont)
            if p is None:
                pontos.append(nulo(it, B))
                break
            pontos.append(p)
            log.info("it %d  B=%s  custo=%d  f1=%.6f", it, B, p.f2, p.f1)
            B = p.f2 - dc
            it += 1
            if B < c0 + K_min:
                pontos.append(nulo(it, B))
                break
        else:
            avisos.append(f"max_iteracoes={max_iteracoes} atingido: fronteira incompleta")
    elif modo == "grade":
        p_max = _resolver_ponto(modelo, INF, cfg, 1, cont=cont)
        if p_max is None:
            pontos.append(nulo(1, INF))
        else:
            C_max = p_max.f2
            vistos = {p_max.f2: p_max}
            for k in range(1, n_grade):
                B = c0 + k * (C_max - c0) / n_grade
                if B < c0 + K_min:
                    continue
                p = _resolver_ponto(modelo, B, cfg, k + 1, cont=cont)
                if p is not None and p.f2 not in vistos:
                    vistos[p.f2] = p
            pontos = _nao_dominados(list(vistos.values())) + [nulo(n_grade + 1, float(c0))]
            avisos.append("modo grade: subconjunto da fronteira exata")
    elif modo == "balanceada" and processos is not None:
        from .paralelo import busca_paralela
        achados, nP, nQ = busca_paralela(
            modelo, cfg, dc, processos=processos,
            max_iteracoes=max_iteracoes, info=info, avisos=avisos, alfa_C=alfa_C)
        cont.P, cont.Q = nP, nQ
        pontos = (_nao_dominados(achados) if achados else []) + [nulo(nP + 1, float(c0))]
    elif modo == "balanceada":
        pontos = _balanceada(modelo, cfg, dc, cont, avisos, max_iteracoes, info, alfa_C)
    else:
        raise ValueError(modo)

    for p in pontos:
        if p.status_P not in ("otimo", "-") or p.status_Q not in ("otimo", "-", "nao_resolvido"):
            avisos.append(f"it {p.iteracao}: status P={p.status_P}, Q={p.status_Q} "
                          "; ponto pode não ser exato")
    return Fronteira(pontos, modo, dc, time.perf_counter() - t0, cfg, avisos, n_P=cont.P,
                     n_Q=cont.Q,
                     info=info,
                     alfa_C=alfa_C)


def ponto_alfa(modelo: ModeloCobertura, cfg: ConfigSolver, F: float, alfa_C: float, it: int,
               cont: _Contador, com_Q: bool = False) -> PontoFronteira | None:
    """Ponto de referência exato: C_α = custo ótimo de Q(α·F) sem orçamento; depois
    P(C_α) dá a maior cobertura com esse custo (como C_α é mínimo, o custo de P(C_α) é C_α;
    Q em P(C_α) só se com_Q). None se Q(α·F) não terminar ótimo."""
    rq = resolver_Q(modelo, alfa_C * F - 1e-9, cfg)
    cont.Q += 1
    if rq.status != "otimo" or rq.x is None:
        return None
    C_alfa = float(modelo.dados.f2_de_x(rq.x))
    return _resolver_ponto(modelo, C_alfa, cfg, it, com_Q, cont)


def _referencia(pontos: list[PontoFronteira], F: float, alfa_C: float) -> PontoFronteira:
    return min((p for p in pontos if p.f1 >= alfa_C * F - 1e-9), key=lambda p: (p.f2, -p.f1))


def origem_C(exato: bool, alfa_C: float) -> str:
    if exato:
        return f"Q({alfa_C:g}·F) ótimo: custo mínimo provado"
    return f"menor custo encontrado com cobertura >= {alfa_C:g}·F (limite superior)"


def _pontos_iniciais(modelo: ModeloCobertura, cfg: ConfigSolver, cont: _Contador,
                     alfa_C: float, avisos: list[str]):
    """Pontos de partida da busca da balanceada, todos com Q (custo mínimo provado):
      - maior cobertura: P(∞) + Q(F);
      - referência (C_α, f_α): Q(α·F) sem orçamento + P(C_α) (ponto_alfa);
      - menor orçamento: P(c₀ + min K_t) + Q.
    Devolve (pontos, intervalos abertos, F, p_max, ref_exata, it) ou None se f̂ = f₀."""
    dados = modelo.dados
    c0, f0 = float(dados.custo_fixo), dados.f1_base
    it = 1
    p_max = _resolver_ponto(modelo, INF, cfg, it, True, cont)
    if p_max is None:
        return None
    F = p_max.f1
    pontos = [p_max]
    conhecidos = [(c0, f0), (float(p_max.f2), F)]   # (B, z*(B))
    it += 1
    pa = ponto_alfa(modelo, cfg, F, alfa_C, it, cont)
    ref_exata = pa is not None
    if pa is not None:
        pontos.append(pa)
        conhecidos.append((float(pa.f2), pa.f1))
    else:
        avisos.append(f"Q({alfa_C}·F) não terminou ótimo: C_α vira limite superior")
    B_min = c0 + int(dados.custo.min())
    if B_min < conhecidos[-1][0]:
        it += 1
        p_min = _resolver_ponto(modelo, B_min, cfg, it, True, cont)
        if p_min is not None:
            pontos.append(p_min)
            conhecidos.append((float(B_min), p_min.f1))
    conhecidos = sorted(set(conhecidos))
    abertos = [(a, fa, b, fb) for (a, fa), (b, fb) in zip(conhecidos, conhecidos[1:])]
    return pontos, abertos, F, p_max, ref_exata, it


def _balanceada(modelo: ModeloCobertura, cfg: ConfigSolver, dc: int,
                cont: _Contador, avisos: list[str], max_iteracoes: int,
                info: dict, alfa_C: float = ALFA_C) -> list[PontoFronteira]:
    """Busca só a solução balanceada: bissecção do orçamento com poda.

    A balanceada maximiza g(c, f) = f/f_α - c/C_α (pos/destaques.py), com (C_α, f_α) = ponto
    mais barato com cobertura >= α·F (F = cobertura máxima). Num intervalo [a, b] com z*(a),
    z*(b) conhecidos, todo ponto ainda não encontrado tem custo >= a + Δc e cobertura <= z*(b):
        g <= z*(b)/f_α - (a + Δc)/C_α        (limite superior do intervalo).
    Explora-se sempre o intervalo de maior limite; quando o maior limite não supera o melhor
    g encontrado, a busca termina.

    No início resolvem-se com Q a maior cobertura, a referência (C_α, f_α) e o menor orçamento
    (_pontos_iniciais), de modo que os destaques saem com custo mínimo provado; os pontos
    intermediários da busca são resolvidos sem Q. Se Q(α·F) não terminar ótimo, a referência
    passa a ser o ponto mais barato já encontrado com f₁ >= α·F (C_α vira limite superior; ver
    info["C_origem"]).
    """
    dados = modelo.dados
    c0, f0 = float(dados.custo_fixo), dados.f1_base   # ponto base; (0, 0) sem fixas
    ini = _pontos_iniciais(modelo, cfg, cont, alfa_C, avisos)
    if ini is None:
        return [_ponto_nulo(1, INF, dados)]
    pontos, abertos, F, p_max, ref_exata, it = ini

    def ref():
        return _referencia(pontos, F, alfa_C)

    def g(p, r):
        return (p.f1 - f0) / (r.f1 - f0) - (p.f2 - c0) / (r.f2 - c0)

    def melhor():
        r = ref()
        return max((p for p in pontos if p.f1 > 0), key=lambda p: (g(p, r), -p.f2))

    log.info("bal it 1  B=inf  custo=%d  f1=%.6f  status=%s/%s  C_alfa=%s", p_max.f2, p_max.f1,
             p_max.status_P, p_max.status_Q, ref().f2)
    historico_C = [float(ref().f2)]
    while abertos:
        r = ref()
        abertos = [i for i in abertos if not (i[3] - i[1] <= 1e-12 or i[2] - i[0] <= dc)]
        if not abertos:
            break
        ub = lambda i: (i[3] - f0) / (r.f1 - f0) - (i[0] + dc - c0) / (r.f2 - c0)  # noqa: E731
        abertos.sort(key=ub, reverse=True)
        if ub(abertos[0]) <= g(melhor(), r) + 1e-12:
            break
        if it >= max_iteracoes:
            avisos.append(f"max_iteracoes={max_iteracoes} atingido: busca incompleta")
            break
        a, fa, b, fb = abertos.pop(0)
        m = a + dc * max(1, int(((b - a) / 2) // dc))
        if m >= b:
            continue
        it += 1
        p = _resolver_ponto(modelo, m, cfg, it, False, cont)
        fm, cm = (f0, c0) if p is None else (p.f1, float(p.f2))
        if p is not None:
            pontos.append(p)
            historico_C.append(float(ref().f2))
            log.info("bal it %d  [%s, %s]  B=%s  custo=%d  f1=%.6f  status=%s  %.1fs  C_alfa=%s",
                     it, a, b, m, p.f2, p.f1, p.status_P, p.tempo_P_s, ref().f2)
        abertos += [(m, fm, b, fb), (a, fa, cm, fm)]
    pb, r = melhor(), ref()
    info.update({
        "F": F, "alfa_C": alfa_C, "C_usado": float(r.f2), "f_ref": r.f1,
        "C_P_infinito": p_max.f2, "historico_C": historico_C,
        "C_origem": origem_C(ref_exata, alfa_C),
        "balanceada": {"custo": pb.f2, "f1": pb.f1, "g": g(pb, r)},
        "abertos_ao_fim": len(abertos),
    })
    return _nao_dominados(pontos) + [_ponto_nulo(it + 1, c0, dados)]


def _nao_dominados(pontos: list[PontoFronteira]) -> list[PontoFronteira]:
    """Filtra pontos dominados (custo <=, cobertura >=, um estrito)."""
    ps = sorted(pontos, key=lambda p: (p.f2, -p.f1))
    res, melhor = [], -1.0
    for p in ps:
        if p.f1 > melhor + 1e-12:
            res.append(p)
            melhor = p.f1
    return sorted(res, key=lambda p: -p.f2)
