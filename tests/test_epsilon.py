"""ε-restrito (varredura completa) vs. enumeração completa em instâncias aleatórias pequenas."""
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


def _g_sfo(pts, alfa=1.0):
    """SFO sobre uma lista (custo, f1) da fronteira exata."""
    C, Fr = _ref(pts, alfa)
    return max(f / Fr - c / C for c, f in pts if f > 0)


@pytest.mark.parametrize("alfa", [1.0, 0.9, 0.75])
@pytest.mark.parametrize("seed", range(30))
def test_modo_sfo_igual_completa(seed, alfa):
    """Q só na referência: C_alfa provado e SFO igual à da fronteira exata."""
    d = instancia_aleatoria(seed, G=12, J=14)
    exata = fronteira_forca_bruta(d)
    fr = fronteira_epsilon(d, modo="sfo", alfa_C=alfa)
    assert (fr.info["C_usado"], fr.info["f_ref"]) == pytest.approx(_ref(exata, alfa), abs=1e-9)
    assert fr.info["sfo"]["g"] == pytest.approx(_g_sfo(exata, alfa), abs=1e-6)
    assert fr.info["C_origem"].startswith("Q(")
    _confere_Q_so_nos_iniciais(fr)
    # a SFO do pós-processamento (destacar) concorda com a busca
    from cobertura.pos.destaques import destacar
    if fr.info["sfo"]["g"] > 1e-12:
        assert destacar(fr.pontos, alfa).distancia_sfo == pytest.approx(
            fr.info["sfo"]["g"], abs=1e-6)


def _confere_Q_so_nos_iniciais(fr):
    """Q(α·F) da referência mais um Q por ponto inicial com Q (maior cobertura, menor
    orçamento); os pontos intermediários não têm Q."""
    com_Q = [p for p in fr.pontos if p.status_Q == "otimo"]
    assert fr.n_Q == 1 + len(com_Q) and 1 <= len(com_Q) <= 2


def test_sfo_padrao_sem_Q():
    """Modo sfo: Q só na referência, na maior cobertura e no menor orçamento."""
    d = instancia_aleatoria(0, G=12, J=14)
    fr = fronteira_epsilon(d, modo="sfo")
    assert fr.info["alfa_C"] == 0.99
    _confere_Q_so_nos_iniciais(fr)


@pytest.mark.parametrize("seed", [*range(10), 28])   # seed 28: menor orçamento errado antes
def test_destaques_sfo_iguais_completa(seed):
    """Os quatro destaques do modo sfo são os da fronteira
    exata: mesmo custo e mesma cobertura. Antes, a maior cobertura vinha de P(∞) sem Q e
    podia ter câmeras redundantes (custo acima do mínimo)."""
    from cobertura.pos.destaques import destacar
    d = instancia_aleatoria(seed, G=12, J=14)
    ex = destacar(fronteira_epsilon(d, modo="completa").pontos)
    bal = destacar(fronteira_epsilon(d, modo="sfo").pontos)
    for k, p in ex.como_dict().items():
        q = bal.como_dict()[k]
        assert (p is None) == (q is None), k
        if p is not None:
            assert (q.f2, round(q.f1, 9)) == (p.f2, round(p.f1, 9)), k


@pytest.mark.parametrize("seed", range(3))
def test_destaques_sfo_sinteticos(seed):
    """Regressão do custo inflado: nestas plantas sintéticas o P(∞) devolve câmeras
    redundantes (seed 0: R$ 3.600 contra R$ 1.700 da fronteira exata). Com Q na maior
    cobertura, o destaque do modo sfo fica igual ao do modo completa."""
    from cobertura.pos.destaques import destacar
    from cobertura.sintetico import gerar_dados_sinteticos
    d = gerar_dados_sinteticos(seed=seed)
    ex = destacar(fronteira_epsilon(d, modo="completa").pontos)
    bal = destacar(fronteira_epsilon(d, modo="sfo").pontos)
    for k, p in ex.como_dict().items():
        q = bal.como_dict()[k]
        assert (q.f2, round(q.f1, 9)) == (p.f2, round(p.f1, 9)), k


# ----------------------------------------------------------------------------- custos coprimos
def _instancia_custos(seed, custos, G=10, J=12, L=6):
    d = instancia_aleatoria(seed, G=G, J=J, L=L)
    rng = np.random.default_rng(1000 + seed)
    d.custo = rng.choice(custos, d.n_configs)
    return d


@pytest.mark.parametrize("seed", range(8))
def test_custos_coprimos_varredura_igual_forca_bruta(seed):
    """Custos 17 e 55 (mdc = 1): Δc = 1 continua garantindo a fronteira completa, e o número de
    P(B) resolvidos é o número de pontos da fronteira (não C_max/Δc)."""
    d = _instancia_custos(seed, [17, 55])
    fr = fronteira_epsilon(d, ConfigSolver())
    assert fr.delta_c == 1
    obtida = sorted((p.f2, round(p.f1, 9)) for p in fr.pontos)
    esperada = fronteira_forca_bruta(d)
    assert obtida == esperada
    # um P(B) por ponto não nulo, mais no máximo um que devolve cobertura nula
    assert len(esperada) - 1 <= fr.n_P <= len(esperada)


@pytest.mark.parametrize("seed", range(8))
def test_custos_coprimos_busca_binaria_igual_varredura(seed):
    """Com mdc = 1 a busca binária adaptada encontra a mesma solução destacada da varredura."""
    from cobertura.pos.destaques import destacar
    d = _instancia_custos(seed, [17, 55])
    ex = destacar(fronteira_epsilon(d, modo="completa").pontos)
    bb = destacar(fronteira_epsilon(d, modo="sfo").pontos)
    for k, p in ex.como_dict().items():
        q = bb.como_dict()[k]
        assert (p is None) == (q is None), k
        if p is not None:
            assert (q.f2, round(q.f1, 9)) == (p.f2, round(p.f1, 9)), k
