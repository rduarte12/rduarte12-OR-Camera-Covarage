import pytest

from cobertura.epsilon import fronteira_epsilon
from cobertura.pos.destaques import destacar
from cobertura.sintetico import dados_brinquedo


def test_destaques_brinquedo():
    d = destacar(fronteira_epsilon(dados_brinquedo()).pontos)
    assert (d.maior_cobertura.f2, round(d.maior_cobertura.f1 * 6)) == (5, 6)
    assert (d.balanceada.f2, round(d.balanceada.f1 * 6)) == (3, 4)
    assert (d.menor_orcamento.f2, round(d.menor_orcamento.f1 * 6)) == (2, 2)
    # distância vertical na escala original: 4 - 1,2·3 = 0,4 -> normalizada 0,4/6
    assert d.distancia_balanceada == pytest.approx(0.4 / 6)


def test_referencia_alfa_sala():
    """Fronteira da sala (versão antiga da instância): α = 1 -> C = 1050 e balanceada 700;
    α = 0,98 -> referência (700; 98,28%) e balanceada 350."""
    import numpy as np
    from cobertura.tipos import PontoFronteira
    from cobertura.pos.destaques import ponto_referencia

    def P(c, f):
        return PontoFronteira(iteracao=0, B=c, f1=f, f2=c, x=np.array([]), z_P=f,
                              status_P="otimo", status_Q="otimo", tempo_P_s=0, tempo_Q_s=0)
    pts = [P(250, .26171875), P(350, .6015625), P(450, .7359375), P(600, .83125),
           P(700, .9828125), P(1050, 1.0)]
    assert ponto_referencia(pts, 1.0).f2 == 1050 and destacar(pts, 1.0).balanceada.f2 == 700
    assert ponto_referencia(pts, 0.98).f2 == 700 and destacar(pts, 0.98).balanceada.f2 == 350


def test_cobertura_alfa_e_rotulos():
    """Destaque cobertura_alfa = ponto_referencia(α); um ponto pode ter mais de um papel."""
    import numpy as np
    from cobertura.tipos import PontoFronteira

    def P(c, f):
        return PontoFronteira(iteracao=c, B=c, f1=f, f2=c, x=np.array([]), z_P=f,
                              status_P="otimo", status_Q="otimo", tempo_P_s=0, tempo_Q_s=0)
    pts = [P(250, .26171875), P(350, .6015625), P(450, .7359375), P(600, .83125),
           P(700, .9828125), P(800, .9867187), P(900, .9984375), P(1050, 1.0)]
    d = destacar(pts)
    assert d.alfa_C == 0.99 and d.cobertura_alfa.f2 == 900
    assert list(d.como_dict()) == ["maior_cobertura", "cobertura_alfa", "balanceada", "menor_orcamento"]
    d1 = destacar(pts, 1.0)          # α = 1: menor custo da cobertura máxima = maior cobertura
    assert d1.cobertura_alfa is d1.maior_cobertura
    assert d1.rotulos(d1.maior_cobertura) == ["maior_cobertura", "cobertura_alfa"]
