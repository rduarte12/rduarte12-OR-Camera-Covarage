"""Confere numericamente o exemplo de brinquedo (valores calculados à mão)."""
import numpy as np
import pytest

from cobertura.epsilon import fronteira_epsilon
from cobertura.modelo import ModeloCobertura, resolver_P, resolver_Q
from cobertura.sintetico import dados_brinquedo
from cobertura.tipos import ConfigSolver

CFG = ConfigSolver()


@pytest.fixture
def modelo():
    return ModeloCobertura(dados_brinquedo())


def test_branch_and_bound_P4(modelo):
    r = resolver_P(modelo, 4, CFG)
    assert r.status == "otimo"
    assert r.objetivo * 6 == pytest.approx(4.0)
    np.testing.assert_allclose(r.x, [1, 0, 0], atol=1e-7)


def test_Q_desempata_custo(modelo):
    r = resolver_Q(modelo, 4 / 6, CFG)
    assert r.objetivo == pytest.approx(3.0)


def test_fronteira_brinquedo():
    fr = fronteira_epsilon(dados_brinquedo(), CFG)
    pts = [(p.f2, round(p.f1 * 6)) for p in fr.pontos]
    assert pts == [(5, 6), (3, 4), (2, 2), (0, 0)]
    assert [p.B for p in fr.pontos[:3]] == [float("inf"), 4, 2]
    assert fr.delta_c == 1 and fr.exata()


def test_Q_respeita_orcamento():
    """Q(f̂, B) com R3: f̂ = 4/6 exige A (custo 3); com B = 2 fica inviável."""
    m = ModeloCobertura(dados_brinquedo())
    assert resolver_Q(m, 4 / 6, CFG, B=3).objetivo == pytest.approx(3.0)
    assert resolver_Q(m, 4 / 6, CFG, B=2).status == "inviavel"
