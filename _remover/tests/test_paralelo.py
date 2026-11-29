"""Busca paralela por orçamento: mesmas garantias da versão sequencial e
resultado independente do número de processos."""
import pytest

from cobertura.epsilon import fronteira_epsilon
from test_epsilon import _g_balanceada, _ref, fronteira_forca_bruta, instancia_aleatoria

SEEDS = range(8)


@pytest.mark.parametrize("seed", SEEDS)
@pytest.mark.parametrize("alfa", [1.0, 0.8])
def test_balanceada_paralela(seed, alfa):
    d = instancia_aleatoria(seed, G=12, J=14)
    exata = fronteira_forca_bruta(d)
    C_min = _ref(exata, alfa)[0]
    res = {}
    for n in (1, 3):
        fr = fronteira_epsilon(d, modo="balanceada", processos=n,
                               alfa_C=alfa)
        b = fr.info["balanceada"]
        assert fr.info["C_usado"] == C_min          # referência provada
        assert b["g"] == pytest.approx(_g_balanceada(exata, alfa), abs=1e-6)
        res[n] = fr.info
    # balanceada independente do nº de processos
    assert res[1]["balanceada"]["g"] == pytest.approx(res[3]["balanceada"]["g"], abs=1e-9)


def test_paralelo_deterministico():
    d = instancia_aleatoria(3, G=12, J=14)
    a = fronteira_epsilon(d, modo="balanceada", processos=3).info
    b = fronteira_epsilon(d, modo="balanceada", processos=3).info
    assert [r["orcamentos"] for r in a["rodadas"]] == [r["orcamentos"] for r in b["rodadas"]]
    assert a["balanceada"] == b["balanceada"]


@pytest.mark.parametrize("modo", ["exato", "grade"])
def test_processos_ignorado_em_modo_sequencial(modo):
    """Regressão: --processos em exato/grade levantava UnboundLocalError (info) ao montar a
    Fronteira. Agora é ignorado com aviso e o resultado é igual ao sem processos."""
    d = instancia_aleatoria(0, G=12, J=14)
    ref = fronteira_epsilon(d, modo=modo)
    fr = fronteira_epsilon(d, modo=modo, processos=2)
    assert fr.info == {}
    assert any("--processos=2 ignorado" in a for a in fr.avisos)
    assert [(p.f2, p.f1) for p in fr.pontos] == [(p.f2, p.f1) for p in ref.pontos]
