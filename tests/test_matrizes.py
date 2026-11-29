import numpy as np

from cobertura.modelo import ModeloCobertura
from cobertura.sintetico import gerar_dados_sinteticos


def test_dimensoes():
    d = gerar_dados_sinteticos(seed=1)
    m = ModeloCobertura(d)
    G, J, L = d.n_quadrados, d.n_configs, d.n_posicoes
    assert m.A.shape == (G + L + 2, J + G)  # +2: orçamento (R3) e RQ
    r1 = m.A[m.blocos["R1"]]
    assert r1.nnz == d.abar.nnz + G
    assert np.all(m.A[m.blocos["R3"]].toarray()[0, :J] == d.custo)


def test_reducoes_preservam_W():
    d = gerar_dados_sinteticos(seed=2, frac_obstaculo=0.2)
    assert d.W == d.meta["nx"] * d.meta["ny"]
    assert d.w.sum() < d.W
    assert (np.diff(d.abar.tocsc().indptr) > 0).all()     # sem configs nulas
    assert (np.diff(d.abar.indptr) > 0).all()             # sem quadrados não cobríveis


def test_sintetico_deterministico():
    a, b = gerar_dados_sinteticos(seed=3), gerar_dados_sinteticos(seed=3)
    assert a.hash() == b.hash()
