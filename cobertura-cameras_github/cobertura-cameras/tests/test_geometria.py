"""Geometria com resposta conhecida."""
import numpy as np
import pytest
from shapely import LineString, Point, box

from cobertura.geometria.malha import gerar_malha
from cobertura.geometria.posicoes import escolher_grade
from cobertura.geometria.visibilidade import poligono_visibilidade, setor
from cobertura.instancia import instancia_de_dict
from cobertura.preprocessamento import preprocessar


def test_malha_sala_vazia():
    m = gerar_malha(box(0, 0, 10, 8), 0.25)
    assert len(m.w) == 1280 and m.W == pytest.approx(80.0)


def test_malha_com_obstaculo_parcial():
    P = box(0, 0, 2, 2).difference(box(0.3, 0.3, 0.7, 0.7))   # pilar não alinhado à malha
    m = gerar_malha(P, 0.5)
    assert m.W == pytest.approx(4 - 0.16)
    assert (m.w < 0.25 - 1e-12).sum() == 4                     # 4 quadrados parcialmente livres


def test_visibilidade_sala_vazia_eh_a_sala():
    P = box(0, 0, 10, 8)
    assert poligono_visibilidade(np.array([3.0, 2.0]), P).area == pytest.approx(80.0)


def test_visibilidade_monte_carlo_com_pilar():
    P = box(0, 0, 10, 8).difference(box(4, 3, 5, 4))
    p = np.array([0.01, 0.01])
    vis = poligono_visibilidade(p, P)
    rng = np.random.default_rng(0)
    pts = rng.uniform([0, 0], [10, 8], (3000, 2))
    erros = 0
    for q in pts:
        if not P.contains(Point(q)):
            continue
        ve = P.contains(LineString([p, q]))
        erros += ve != vis.buffer(1e-9).contains(Point(q))
    assert erros <= 3   # só pontos a ~1e-6 das bordas da sombra


def test_setor_area():
    s = setor(np.array([0.0, 0.0]), 30, 90, 6)
    assert s.area == pytest.approx(np.pi * 36 / 4, rel=1e-5)
    assert s.area <= np.pi * 36 / 4                           # inscrito: conservador


RET4x3 = [[0, 0], [4, 0], [4, 3], [0, 3]]


def _paredes(c, Us, kappa=1):
    return [{"id": f"p{i}", "polilinha": [c[i], c[(i + 1) % len(c)]], "U": u, "kappa": kappa}
            for i, u in enumerate(Us)]


def _mini(**kw):
    d = {"nome": "mini", "contorno": RET4x3, "obstaculos": [],
         "regioes": _paredes(RET4x3, [5, 4, 5, 4]),          # 1 m entre posições, pontas incluídas
         "tipos": [{"nome": "a", "fov": 90, "alcance": 10, "custo": 100}],
         "discretizacao": {"h": 0.5, "delta_theta": 45}}
    d.update(kw)
    return instancia_de_dict(d)


def _orig(g, regiao):
    return [tuple(np.round(p, 9)) for p in g.posicoes.originais[g.posicoes.regiao == regiao]]


def test_quina_ve_sala_inteira_com_fov90():
    """Câmera FOV 90° na quina (0,0) apontada a 45°, alcance 10 > diagonal: vê tudo."""
    g = preprocessar(_mini(), usar_cache=False)
    d = g.dados
    # quinas compartilhadas mantidas: 4 quinas x 2 regiões
    assert g.posicoes.quina.sum() == 8
    assert g.posicoes.pontos.shape[0] == 18                    # 5 + 4 + 5 + 4
    l0 = int(np.flatnonzero(np.all(np.abs(g.posicoes.originais - [0, 0]) < 1e-9, axis=1))[0])
    j = [j for j in range(d.n_configs) if d.pos_de_j[j] == l0 and d.theta_de_j[j] == 45][0]
    x = np.zeros(d.n_configs); x[j] = 1
    # Vértice do setor na quina original -> bordas do setor coincidem com as
    # paredes e os 48 quadrados são vistos inteiros (antes: 35/48 com o setor deslocado 1 cm).
    assert d.f1_de_x(x) == pytest.approx(1.0)


def test_rastreio_config_original():
    g = preprocessar(_mini(), usar_cache=False)
    d = g.dados
    for j in range(d.n_configs):
        jo = d.meta["config_original"][j]
        assert g.configs.pos[jo] == d.pos_de_j[j] and g.configs.theta[jo] == d.theta_de_j[j]


def test_parede_U_pontas_incluidas_e_U1_U0():
    inst = _mini(regioes=[{"id": "a", "polilinha": [[0, 0], [4, 0]], "U": 3},
                          {"id": "b", "polilinha": [[4, 0], [4, 3]], "U": 1},
                          {"id": "c", "polilinha": [[0, 3], [0, 0]], "U": 0}])
    g = preprocessar(inst, usar_cache=False)
    assert _orig(g, 0) == [(0.0, 0.0), (2.0, 0.0), (4.0, 0.0)]
    assert _orig(g, 1) == [(4.0, 1.5)]                         # U = 1: ponto médio
    assert _orig(g, 2) == []                                   # U = 0: sem câmeras


def test_polilinha_fechada_perimetro_aberto():
    inst = _mini(regioes=[{"id": "per", "polilinha": RET4x3 + [RET4x3[0]], "U": 7}])
    g = preprocessar(inst, usar_cache=False)
    assert len(_orig(g, 0)) == 7                               # perímetro 14 m / 7 = 2 m
    assert _orig(g, 0)[:3] == [(0.0, 0.0), (2.0, 0.0), (4.0, 0.0)]


def test_kappa_por_regiao():
    inst = _mini(regioes=[{"id": "a", "polilinha": [[0, 0], [4, 0]], "U": 2, "kappa": 3},
                          {"id": "b", "polilinha": [[0, 3], [4, 3]], "U": 2}])
    g = preprocessar(inst, usar_cache=False)
    assert g.posicoes.kappa.tolist() == [3, 3, 1, 1]
    assert [r["n_posicoes"] for r in g.dados.meta["regioes"]] == [2, 2]


def test_poste_circular():
    inst = _mini(obstaculos=[{"circulo": [2, 1.5, 0.2]}],
                 regioes=[{"id": "poste", "circulo": [2, 1.5, 0.2], "U": 4, "kappa": 2}])
    g = preprocessar(inst, usar_cache=False)
    o = g.posicoes.originais
    assert np.allclose(o, [[2.2, 1.5], [2, 1.7], [1.8, 1.5], [2, 1.3]], atol=1e-12)
    assert np.allclose(np.linalg.norm(g.posicoes.pontos - [2, 1.5], axis=1), 0.21)
    assert g.dados.n_configs > 0


def test_poste_exige_obstaculo():
    with pytest.raises(ValueError, match="obstaculos"):
        _mini(regioes=[{"id": "poste", "circulo": [2, 1.5, 0.2], "U": 4}])


@pytest.mark.parametrize("U,Lx,Ly,esperado", [
    (6, 4, 3, (3, 2)), (4, 4, 3, (2, 2)), (7, 4, 3, (7, 1)), (1, 4, 3, (1, 1)),
    (6, 1, 10, (1, 6)), (12, 4, 3, (4, 3)), (6, 3, 3, (3, 2))])
def test_escolher_grade(U, Lx, Ly, esperado):
    assert escolher_grade(U, Lx, Ly) == esperado


def test_teto_grade_automatica_inclui_bordas():
    inst = _mini(regioes=[{"id": "teto", "retangulo": [[1, 1], [3, 1], [3, 2], [1, 2]], "U": 6, "kappa": 2}])
    g = preprocessar(inst, usar_cache=False)
    assert set(_orig(g, 0)) == {(1.0, 1.0), (2.0, 1.0), (3.0, 1.0), (1.0, 2.0), (2.0, 2.0), (3.0, 2.0)}
    assert (g.posicoes.kappa == 2).all() and not g.posicoes.quina.any()
    assert (g.posicoes.pontos == g.posicoes.originais).all()   # interior: sem deslocamento


def test_teto_uma_linha_e_U1():
    lin = _mini(regioes=[{"id": "t", "retangulo": [[1, 1], [3, 1], [3, 2], [1, 2]], "U": 5}])
    assert _orig(preprocessar(lin, usar_cache=False), 0) == [
        (1.0, 1.5), (1.5, 1.5), (2.0, 1.5), (2.5, 1.5), (3.0, 1.5)]    # U primo -> 5 x 1 na linha média
    um = _mini(regioes=[{"id": "t", "retangulo": [[1, 1], [3, 1], [3, 2], [1, 2]], "U": 1}])
    assert _orig(preprocessar(um, usar_cache=False), 0) == [(2.0, 1.5)]


def test_teto_grade_forcada_e_validacao():
    inst = _mini(regioes=[{"id": "t", "retangulo": [[1, 1], [3, 1], [3, 3], [1, 3]], "U": 6, "grade": [1, 6]}])
    pts = _orig(preprocessar(inst, usar_cache=False), 0)
    assert pts == [(2.0, 1 + 0.4 * k) for k in range(6)]
    with pytest.raises(ValueError, match="grade"):
        _mini(regioes=[{"id": "t", "retangulo": [[1, 1], [3, 1], [3, 3], [1, 3]], "U": 6, "grade": [2, 2]}])


def test_teto_girado():
    v = [[2, 0.5], [3.5, 2], [2.5, 3], [1, 1.5]]   # retângulo girado 45°
    inst = _mini(contorno=[[0, 0], [5, 0], [5, 4], [0, 4]],
                 regioes=[{"id": "t", "retangulo": v, "U": 4}])
    assert set(_orig(preprocessar(inst, usar_cache=False), 0)) == {tuple(map(float, p)) for p in v}


def test_teto_descarta_ponto_em_obstaculo():
    inst = _mini(obstaculos=[[[1.5, 0.5], [2.5, 0.5], [2.5, 1.5], [1.5, 1.5]]],
                 regioes=[{"id": "t", "retangulo": [[0, 1], [4, 1], [4, 3], [0, 3]], "U": 6}])
    pts = _orig(preprocessar(inst, usar_cache=False), 0)
    assert (2.0, 1.0) not in pts and len(pts) == 5


def test_validacoes_formato():
    with pytest.raises(ValueError):
        _mini(regioes=[{"id": "x", "polilinha": [[0, 0], [1, 0]], "retangulo": RET4x3, "U": 1}])
    with pytest.raises(ValueError, match="obrigatório"):
        _mini(regioes=[{"id": "x", "polilinha": [[0, 0], [1, 0]]}])
    with pytest.raises(ValueError, match="kappa"):
        _mini(regioes=[{"id": "x", "polilinha": [[0, 0], [1, 0]], "U": 2, "kappa": 0}])
    with pytest.raises(ValueError, match="retângulo"):
        _mini(regioes=[{"id": "x", "retangulo": [[0, 0], [2, 0], [3, 1], [0, 1]], "U": 2}])
    with pytest.raises(ValueError, match="delta"):
        _mini(discretizacao={"h": 0.5, "delta": 1.0, "delta_theta": 45})


def test_fov_360_gera_uma_direcao():
    inst = _mini(tipos=[{"nome": "dome", "fov": 360, "alcance": 1.5, "custo": 300}],
                 regioes=[{"id": "teto", "retangulo": [[1, 1], [3, 1], [3, 2], [1, 2]], "U": 6}])
    g = preprocessar(inst, usar_cache=False)
    assert len(g.configs.pos) == g.posicoes.pontos.shape[0]   # 1 configuração por posição
