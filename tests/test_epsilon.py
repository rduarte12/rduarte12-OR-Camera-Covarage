"""ε-restrito exato vs. enumeração completa em instâncias aleatórias pequenas."""
import itertools

import numpy as np
import pytest
import scipy.sparse as sp

from cobertura.epsilon import fronteira_epsilon
from cobertura.tipos import ConfigSolver, DadosCobertura


def instancia_aleatoria(seed, G=9, J=12, L=6, R=2):
    rng = np.random.default_rng(seed)
    abar = (rng.random((G, J)) < 0.3).astype(int)
    abar[:, abar.sum(0) == 0] = 0
    abar[rng.integers(G), np.flatnonzero(abar.sum(0) == 0)] = 1  # nenhuma config nula
    return DadosCobertura(
        abar=sp.csr_matrix(abar), w=rng.integers(1, 4, G).astype(float), W=float(G * 3 + 2),
        custo=rng.choice([4, 6, 10], J), pos_de_j=rng.integers(0, L, J),
        regiao_de_j=rng.integers(0, R, J), tipo_de_j=np.zeros(J, int),
        kappa=rng.integers(1, 3, L))


def fronteira_forca_bruta(d: DadosCobertura):
    J = d.n_configs
    melhor = {}
    for bits in itertools.product([0, 1], repeat=J):
        x = np.array(bits)
        if np.any(np.bincount(d.pos_de_j, x, d.n_posicoes) > d.kappa):
            continue
        c, f = d.f2_de_x(x), d.f1_de_x(x)
        melhor[c] = max(melhor.get(c, -1), f)
    res, best = [], -1
    for c in sorted(melhor):
        if melhor[c] > best + 1e-12:
            res.append((c, round(melhor[c], 9)))
            best = melhor[c]
    return res


@pytest.mark.parametrize("seed", range(6))
def test_fronteira_igual_forca_bruta(seed):
    d = instancia_aleatoria(seed)
    fr = fronteira_epsilon(d, ConfigSolver())
    obtida = sorted((p.f2, round(p.f1, 9)) for p in fr.pontos)
    assert obtida == fronteira_forca_bruta(d)
    assert fr.delta_c == 2


def test_modo_grade_subconjunto():
    d = instancia_aleatoria(0)
    exata = {(p.f2, round(p.f1, 9)) for p in fronteira_epsilon(d).pontos}
    grade = {(p.f2, round(p.f1, 9)) for p in fronteira_epsilon(d, modo="grade", n_grade=5).pontos}
    assert grade <= exata


def _ref(pts, alfa=1.0):
    """Referência (C_α, f_α) sobre a fronteira exata: mais barato com f >= α·F."""
    pos = [p for p in pts if p[1] > 0]
    F = max(f for _, f in pos)
    return min(((c, f) for c, f in pos if f >= alfa * F - 1e-9), key=lambda t: (t[0], -t[1]))


def _g_balanceada(pts, alfa=1.0):
    """Balanceada sobre uma lista (custo, f1) da fronteira exata."""
    C, Fr = _ref(pts, alfa)
    return max(f / Fr - c / C for c, f in pts if f > 0)


@pytest.mark.parametrize("alfa", [1.0, 0.9, 0.75])
@pytest.mark.parametrize("seed", range(30))
def test_modo_balanceada_igual_exata(seed, alfa):
    """Q só na referência: C_alfa provado e balanceada igual à da fronteira exata."""
    d = instancia_aleatoria(seed, G=12, J=14)
    exata = fronteira_forca_bruta(d)
    fr = fronteira_epsilon(d, modo="balanceada", alfa_C=alfa)
    assert (fr.info["C_usado"], fr.info["f_ref"]) == pytest.approx(_ref(exata, alfa), abs=1e-9)
    assert fr.info["balanceada"]["g"] == pytest.approx(_g_balanceada(exata, alfa), abs=1e-6)
    assert fr.info["C_origem"].startswith("Q(")
    _confere_Q_so_nos_iniciais(fr)
    # a balanceada do pós-processamento (destacar) concorda com a busca
    from cobertura.pos.destaques import destacar
    if fr.info["balanceada"]["g"] > 1e-12:
        assert destacar(fr.pontos, alfa).distancia_balanceada == pytest.approx(
            fr.info["balanceada"]["g"], abs=1e-6)


def _confere_Q_so_nos_iniciais(fr):
    """Q(α·F) da referência mais um Q por ponto inicial com Q (maior cobertura, menor
    orçamento); os pontos intermediários não têm Q."""
    com_Q = [p for p in fr.pontos if p.status_Q == "otimo"]
    assert fr.n_Q == 1 + len(com_Q) and 1 <= len(com_Q) <= 2


def test_balanceada_padrao_sem_Q():
    """Modo balanceada: Q só na referência, na maior cobertura e no menor orçamento."""
    d = instancia_aleatoria(0, G=12, J=14)
    fr = fronteira_epsilon(d, modo="balanceada")
    assert fr.info["alfa_C"] == 0.99
    _confere_Q_so_nos_iniciais(fr)


@pytest.mark.parametrize("processos", [None, 1, 3])
@pytest.mark.parametrize("seed", [*range(10), 28])   # seed 28: menor orçamento errado antes
def test_destaques_balanceada_iguais_exata(seed, processos):
    """Os quatro destaques do modo balanceada (sequencial e paralelo) são os da fronteira
    exata: mesmo custo e mesma cobertura. Antes, a maior cobertura vinha de P(∞) sem Q e
    podia ter câmeras redundantes (custo acima do mínimo)."""
    from cobertura.pos.destaques import destacar
    d = instancia_aleatoria(seed, G=12, J=14)
    ex = destacar(fronteira_epsilon(d, modo="exato").pontos)
    bal = destacar(fronteira_epsilon(d, modo="balanceada", processos=processos).pontos)
    for k, p in ex.como_dict().items():
        q = bal.como_dict()[k]
        assert (p is None) == (q is None), k
        if p is not None:
            assert (q.f2, round(q.f1, 9)) == (p.f2, round(p.f1, 9)), k


@pytest.mark.parametrize("processos", [None, 2])
@pytest.mark.parametrize("seed", range(3))
def test_destaques_balanceada_sinteticos(seed, processos):
    """Regressão do custo inflado: nestas plantas sintéticas o P(∞) devolve câmeras
    redundantes (seed 0: R$ 3.600 contra R$ 1.700 da fronteira exata). Com Q na maior
    cobertura, o destaque do modo balanceada fica igual ao do modo exato."""
    from cobertura.pos.destaques import destacar
    from cobertura.sintetico import gerar_dados_sinteticos
    d = gerar_dados_sinteticos(seed=seed)
    ex = destacar(fronteira_epsilon(d, modo="exato").pontos)
    bal = destacar(fronteira_epsilon(d, modo="balanceada", processos=processos).pontos)
    for k, p in ex.como_dict().items():
        q = bal.como_dict()[k]
        assert (q.f2, round(q.f1, 9)) == (p.f2, round(p.f1, 9)), k
