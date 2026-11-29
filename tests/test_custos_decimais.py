"""Custos decimais (até 2 casas): lidos em reais, guardados como inteiros em centavos.

(a) leitura: escala 1 sem decimais (saídas inalteradas); escala 100 com algum custo decimal;
(b) a fronteira com custos decimais é a da instância com custos inteiros × 100 (mesmos x, f1);
(c) exportação volta para reais; (d) validação de > 2 casas.
"""
import csv
import json

import pytest

from cobertura.epsilon import fronteira_epsilon
from cobertura.instancia import instancia_de_dict
from cobertura.pos.exportar import exportar
from cobertura.preprocessamento import preprocessar

RET = [[0, 0], [4, 0], [4, 3], [0, 3]]


def _mini(custos, fixas=None):
    d = {"nome": "mini_decimal", "contorno": RET, "obstaculos": [],
         "regioes": [{"id": "sul", "polilinha": [[0, 0], [4, 0]], "U": 2},
                     {"id": "leste", "polilinha": [[4, 0], [4, 3]], "U": 1}],
         "tipos": [{"nome": f"t{i}", "fov": 90, "alcance": 2.0 + i, "custo": c}
                   for i, c in enumerate(custos)],
         "discretizacao": {"h": 0.5, "delta_theta": 90}}
    if fixas is not None:
        d["cameras_fixas"] = fixas
    return d


def test_leitura_escala():
    inteiro = instancia_de_dict(_mini([17, 55]))
    assert inteiro.escala_custo == 1 and [t.custo for t in inteiro.tipos] == [17, 55]
    dec = instancia_de_dict(_mini([17.5, 55.25]))
    assert dec.escala_custo == 100 and [t.custo for t in dec.tipos] == [1750, 5525]
    um = instancia_de_dict(_mini([17.5, 55]))
    assert um.escala_custo == 100 and [t.custo for t in um.tipos] == [1750, 5500]
    # 0.1 + 0.2 não é exato em ponto flutuante: arredondamento para centavos
    assert instancia_de_dict(_mini([0.30000000000000004, 1])).tipos[0].custo == 30


def test_fixa_decimal_entra_na_escala():
    fixa = {"id": "f", "ponto": [0, 1.5], "tipo": "t0", "theta": 0, "custo": 12.3}
    inst = instancia_de_dict(_mini([17, 55], [fixa]))
    assert inst.escala_custo == 100
    assert [t.custo for t in inst.tipos] == [1700, 5500] and inst.cameras_fixas[0].custo == 1230


@pytest.mark.parametrize("modo", ["completa", "sfo"])
def test_fronteira_decimal_igual_inteira_escalada(modo):
    dd = preprocessar(instancia_de_dict(_mini([17.5, 55.25])), usar_cache=False).dados
    di = preprocessar(instancia_de_dict(_mini([1750, 5525])), usar_cache=False).dados
    a = fronteira_epsilon(dd, modo=modo)
    b = fronteira_epsilon(di, modo=modo)
    assert a.delta_c == b.delta_c == 25
    assert [(p.f2, round(p.f1, 9)) for p in a.ordenada()] == [(p.f2, round(p.f1, 9)) for p in b.ordenada()]
    assert a.n_P == b.n_P


def test_exportacao_em_reais(tmp_path):
    dados = preprocessar(instancia_de_dict(_mini([17.5, 55.25])), usar_cache=False).dados
    assert dados.meta["escala_custo"] == 100
    fr = fronteira_epsilon(dados)
    exportar(dados, fr, tmp_path)
    linhas = [l for l in (tmp_path / "fronteira.csv").read_text(encoding="utf-8").splitlines()
              if not l.startswith("#")]
    rows = list(csv.DictReader(linhas))
    custos = sorted(float(r["custo_f2"]) for r in rows)
    assert custos == sorted(p.f2 / 100 for p in fr.pontos)
    assert all(round(c * 100) % 25 == 0 for c in custos)          # combinações de 17,50 e 55,25
    meta = json.loads((tmp_path / "meta.json").read_text(encoding="utf-8"))
    assert meta["destaques"]["maior_cobertura"]["custo"] == max(custos)


@pytest.mark.parametrize("custo, msg", [(17.505, "mais de 2 casas"), (True, "deve ser número"),
                                        (float("nan"), "deve ser número")])
def test_validacao(custo, msg):
    with pytest.raises(ValueError, match=msg):
        instancia_de_dict(_mini([custo, 55]))
