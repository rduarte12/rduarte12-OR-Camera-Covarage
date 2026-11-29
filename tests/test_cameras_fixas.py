"""Câmeras fixas.

  (i)   sem `cameras_fixas`: hashes e fronteiras iguais aos de referência (tests/dados/referencia_sem_fixas.json,
        gerada antes de existirem câmeras fixas; ver a exceção em test_i_fronteiras_*);
  (ii)  fronteira com fixa = força bruta forçando a câmera (dados aleatórios e instância geométrica);
  (iii) fixa de custo 0 numa quina vendo tudo -> fronteira com 1 ponto;
  (iv)  erros de validação.
"""
import itertools
import json
from pathlib import Path

import numpy as np
import pytest
import scipy.sparse as sp

from cobertura.epsilon import fronteira_epsilon
from cobertura.instancia import instancia_de_dict
from cobertura.preprocessamento import preprocessar
from cobertura.pos.destaques import destacar
from cobertura.sintetico import dados_brinquedo, gerar_dados_sinteticos
from cobertura.tipos import ConfigSolver, DadosCobertura

RAIZ = Path(__file__).resolve().parents[1]
REF = json.loads((Path(__file__).parent / "dados" / "referencia_sem_fixas.json").read_text(encoding="utf-8"))
MODOS = ["exato", "balanceada", "grade"]


def _resumo(fr):
    return [[p.f2, round(p.f1, 12), p.status_P] for p in fr.ordenada()]


# ----------------------------------------------------------------------------- (i)
@pytest.mark.parametrize("nome", ["sala", "rua"])
def test_i_hashes_iguais_referencia_sem_fixas(nome):
    geo = preprocessar(RAIZ / "instancias" / f"{nome}.json", usar_cache=False)
    r = REF["hashes_instancias"][nome]
    assert geo.instancia.hash() == r["hash_instancia"]
    assert geo.dados.hash() == r["hash_dados"]
    assert (geo.dados.n_quadrados, geo.dados.n_configs) == (r["G"], r["J"])
    assert geo.dados.w_fixo == 0.0 and geo.dados.custo_fixo == 0 and geo.fixas is None
    assert "quadrados_cobertos_fixas" not in geo.dados.meta["reducoes"]


@pytest.mark.parametrize("ref", REF["fronteiras"], ids=lambda r: f"{r['dados']}-{r['modo']}")
def test_i_fronteiras_iguais_referencia_sem_fixas(ref):
    d = dados_brinquedo() if ref["dados"] == "brinquedo" else gerar_dados_sinteticos(seed=0)
    assert d.hash() == ref["hash"]
    fr = fronteira_epsilon(d, ConfigSolver(), modo=ref["modo"])
    # A referência foi gerada com outro solver (HiGHS). Onde Q(f̂, B) não é
    # resolvido (balanceada), x* é qualquer ótimo de P(B) e seu custo depende do solver
    # (ponto possivelmente fracamente dominado): nesses pontos compara-se só f₁ e status.
    # Pontos com Q resolvido são únicos no espaço dos objetivos e são comparados por inteiro.
    sem_q = [p.status_Q == "nao_resolvido" for p in fr.ordenada()]
    obtido, esperado = _resumo(fr), ref["pontos"]
    assert len(obtido) == len(esperado)
    for o, e, livre in zip(obtido, esperado, sem_q):
        assert (o[1:] if livre else o) == (e[1:] if livre else e)
    assert fr.exata() == ref["exata"]
    ds = destacar(fr.pontos, fr.alfa_C)
    assert (ds.balanceada and ds.balanceada.f2) == ref["balanceada"]
    assert ds.menor_orcamento.f2 == ref["menor"]
    if ref["info_bal"] is not None:
        assert fr.info["balanceada"]["custo"] == ref["info_bal"]["custo"]
        assert fr.info["balanceada"]["g"] == pytest.approx(ref["info_bal"]["g"], abs=0)


# ----------------------------------------------------------------------------- (ii) dados
def _aleatoria_com_fixa(seed, custo_fixo, G=9, J=11, L=5):
    """Matriz aleatória com J + 1 colunas; a última é a câmera fixa. Devolve (dados com a fixa
    tratada como em preprocessar, dados completos para a força bruta)."""
    rng = np.random.default_rng(seed)
    abar = (rng.random((G, J + 1)) < 0.3).astype(int)
    abar[rng.integers(G), np.flatnonzero(abar.sum(0) == 0)] = 1
    w = rng.integers(1, 4, G).astype(float)
    W = float(w.sum() + 2)                      # 2 = área não cobrível
    custo = rng.choice([4, 6, 10], J)
    pos = rng.integers(0, L, J)
    kappa = rng.integers(1, 3, L)
    fixo = abar[:, -1].astype(bool)
    sub = abar[~fixo, :J]
    linhas = sub.sum(1) > 0
    cols = sub[linhas].sum(0) > 0               # mesmas reduções do preprocessar (exatas)
    d = DadosCobertura(abar=sp.csr_matrix(sub[linhas][:, cols]), w=w[~fixo][linhas], W=W,
                       custo=custo[cols], pos_de_j=pos[cols], regiao_de_j=np.zeros(cols.sum(), int),
                       tipo_de_j=np.zeros(cols.sum(), int), kappa=kappa,
                       w_fixo=w[fixo].sum(), custo_fixo=custo_fixo)
    return d, (abar, w, W, custo, pos, kappa, custo_fixo)


def _forca_bruta(abar, w, W, custo, pos, kappa, custo_fixo):
    """Fronteira exata enumerando x (J colunas livres) com a última coluna forçada em 1.
    A fixa não ocupa κ."""
    J = len(custo)
    melhor = {}
    for bits in itertools.product([0, 1], repeat=J):
        x = np.array(bits)
        if np.any(np.bincount(pos, x, len(kappa)) > kappa):
            continue
        cob = (abar @ np.r_[x, 1]) > 0
        c, f = custo_fixo + int(custo @ x), float(w[cob].sum() / W)
        melhor[c] = max(melhor.get(c, -1), f)
    res, best = [], -1
    for c in sorted(melhor):
        if melhor[c] > best + 1e-12:
            res.append((c, round(melhor[c], 9)))
            best = melhor[c]
    return res


@pytest.mark.parametrize("seed", range(6))
@pytest.mark.parametrize("custo_fixo", [0, 6])
def test_ii_fronteira_com_fixa_igual_forca_bruta(seed, custo_fixo):
    d, bruto = _aleatoria_com_fixa(seed, custo_fixo)
    esperado = _forca_bruta(*bruto)
    assert esperado[0] == (custo_fixo, round(d.f1_base, 9))       # ponto base = só a fixa
    fr = fronteira_epsilon(d, ConfigSolver())
    assert [(p.f2, round(p.f1, 9)) for p in fr.ordenada()] == esperado
    assert fr.exata()
    # grade: subconjunto, com o ponto base
    fg = fronteira_epsilon(d, ConfigSolver(), modo="grade", n_grade=4)
    assert set((p.f2, round(p.f1, 9)) for p in fg.pontos) <= set(esperado)
    assert fg.ordenada()[0].f2 == custo_fixo
    # balanceada: mesmo ponto que destacar() na fronteira exata (reta a partir do ponto base)
    for proc in (None, 1):
        fbal = fronteira_epsilon(d, ConfigSolver(), modo="balanceada", processos=proc)
        alvo = destacar(fr.pontos).balanceada
        assert (fbal.info["balanceada"]["custo"] == alvo.f2) if alvo else True


def test_ii_orcamento_e_total_e_P_respeita_B():
    d, _ = _aleatoria_com_fixa(1, 6)
    from cobertura.modelo import ModeloCobertura, resolver_P
    m = ModeloCobertura(d)
    r = resolver_P(m, 6 + 10, ConfigSolver())                 # B total = fixa + 10
    assert d.f2_de_x(r.x) <= 16 and r.objetivo == pytest.approx(d.f1_de_x(r.x))
    assert resolver_P(m, 6, ConfigSolver()).objetivo == pytest.approx(d.f1_base)


# ----------------------------------------------------------------------------- (ii) geometria
RET4x3 = [[0, 0], [4, 0], [4, 3], [0, 3]]
TIPO = {"nome": "a", "fov": 90, "alcance": 3, "custo": 100}


def _mini(**kw):
    d = {"nome": "mini_fixa", "contorno": RET4x3, "obstaculos": [],
         "regioes": [{"id": "sul", "polilinha": [[0, 0], [4, 0]], "U": 1},
                     {"id": "leste", "polilinha": [[4, 0], [4, 3]], "U": 1}],
         "tipos": [TIPO], "discretizacao": {"h": 0.5, "delta_theta": 90}}
    d.update(kw)
    return d


def test_ii_geometria_fixa_igual_configuracao_e_forca_bruta():
    """Fixa no ponto médio da parede oeste (fronteira: Vis deslocado 1 cm), θ = 0.
    (a) A cobertura da fixa é igual à da configuração equivalente quando o mesmo ponto é posição
    candidata; (b) a fronteira é a da força bruta sobre as configurações originais."""
    fixa = {"id": "f1", "ponto": [0.0, 1.5], "tipo": "a", "theta": 0.0, "custo": 50}
    geo = preprocessar(instancia_de_dict(_mini(cameras_fixas=[fixa])), usar_cache=False)
    # (a)
    ref = preprocessar(instancia_de_dict(_mini(regioes=_mini()["regioes"] + [
        {"id": "oeste", "polilinha": [[0, 3], [0, 0]], "U": 1}])), usar_cache=False)
    l = int(np.flatnonzero(np.all(np.abs(ref.posicoes.originais - [0, 1.5]) < 1e-12, axis=1))[0])
    j0 = int(np.flatnonzero((ref.configs.pos == l) & (ref.configs.theta == 0))[0])
    assert np.array_equal(geo.fixas.coberto, ref.configs.abar[:, j0].toarray().ravel() == 1)
    assert np.allclose(geo.fixas.pontos_vis[0], [0.01, 1.5])
    assert geo.fixas.coberto.sum() > 0
    # (b)
    d = geo.dados
    assert d.custo_fixo == 50 and d.w_fixo == pytest.approx(geo.malha.w[geo.fixas.coberto].sum())
    a0 = geo.configs.abar.toarray()
    esperado = _forca_bruta(np.c_[a0, geo.fixas.coberto.astype(int)], geo.malha.w, geo.malha.W,
                            np.array([TIPO["custo"]] * a0.shape[1]), geo.configs.pos,
                            geo.posicoes.kappa, 50)
    fr = fronteira_epsilon(d, ConfigSolver())
    assert [(p.f2, round(p.f1, 9)) for p in fr.ordenada()] == esperado
    assert fr.ordenada()[0].f2 == 50 and fr.ordenada()[0].f1 == pytest.approx(d.f1_base)
    assert d.meta["cameras_fixas"][0]["id"] == "f1"
    assert d.meta["reducoes"]["quadrados_cobertos_fixas"] == int(geo.fixas.coberto.sum())
    assert np.all(d.meta["grupo_de_quadrado"][geo.fixas.coberto] == -2)


def test_fixa_nao_ocupa_kappa_e_theta_livre():
    """Fixa no MESMO ponto de uma posição candidata (κ = 1): R2 não muda (a posição continua
    com 1 câmera disponível) e a fronteira é a da força bruta sem κ para a fixa.
    θ não múltiplo de Δθ é aceito; custo ausente = custo do tipo."""
    fixa = {"id": "f1", "ponto": [2.0, 0.0], "tipo": "a", "theta": 37.5}
    geo = preprocessar(instancia_de_dict(_mini(cameras_fixas=[fixa])), usar_cache=False)
    d = geo.dados
    assert d.custo_fixo == TIPO["custo"]
    assert d.n_posicoes == 2 and list(d.kappa) == [1, 1]
    a0 = geo.configs.abar.toarray()
    esperado = _forca_bruta(np.c_[a0, geo.fixas.coberto.astype(int)], geo.malha.w, geo.malha.W,
                            np.array([TIPO["custo"]] * a0.shape[1]), geo.configs.pos,
                            geo.posicoes.kappa, TIPO["custo"])
    fr = fronteira_epsilon(d, ConfigSolver())
    assert [(p.f2, round(p.f1, 9)) for p in fr.ordenada()] == esperado
    assert any(d.pos_de_j[j] == 0 for p in fr.pontos for j in p.x)   # posição da fixa usada


# ----------------------------------------------------------------------------- (iii)
@pytest.mark.parametrize("custo, c_esperado", [(0, 0), (None, 100)])
def test_iii_fixa_na_quina_cobre_tudo_um_ponto(custo, c_esperado):
    fixa = {"id": "quina", "ponto": [0, 0], "tipo": "a", "theta": 45}
    if custo is not None:
        fixa["custo"] = custo
    d = _mini(tipos=[{**TIPO, "alcance": 10}], cameras_fixas=[fixa])
    geo = preprocessar(instancia_de_dict(d), usar_cache=False)
    assert geo.dados.n_configs == 0 and geo.dados.n_quadrados == 0
    assert geo.dados.f1_base == pytest.approx(1.0)
    for modo in MODOS:
        fr = fronteira_epsilon(geo.dados, ConfigSolver(), modo=modo)
        assert [(p.f2, round(p.f1, 9)) for p in fr.pontos] == [(c_esperado, 1.0)]
        assert destacar(fr.pontos).maior_cobertura is None
    fr = fronteira_epsilon(geo.dados, ConfigSolver(), modo="balanceada", processos=1)
    assert len(fr.pontos) == 1


# ----------------------------------------------------------------------------- (iv)
BASE = {"id": "f1", "ponto": [1.0, 1.0], "tipo": "a", "theta": 0.0}


@pytest.mark.parametrize("fixas, msg", [
    ([{**BASE, "tipo": "b"}], "tipo inexistente"),
    ([{**BASE, "ponto": [5.0, 1.0]}], "fora da região livre"),
    ([{**BASE, "ponto": [1.0]}], "'ponto' deve ser"),
    ([BASE, {**BASE}], "id repetido"),
    ([{**BASE, "id": "sul"}], "id repetido"),
    ([{**BASE, "custo": -1}], "'custo' deve ser inteiro >= 0"),
    ([{**BASE, "custo": 1.5}], "'custo' deve ser inteiro >= 0"),
    ([{**BASE, "custo": True}], "'custo' deve ser inteiro >= 0"),
    ([{**BASE, "theta": "45"}], "'theta' deve ser real"),
    ([{k: v for k, v in BASE.items() if k != "theta"}], "faltando"),
    ([{**BASE, "fov": 90}], "chaves desconhecidas"),
    ([{k: v for k, v in BASE.items() if k != "id"}], "sem 'id'"),
    ({"id": "f1"}, "deve ser uma lista"),
])
def test_iv_validacao(fixas, msg):
    with pytest.raises(ValueError, match=msg):
        instancia_de_dict(_mini(cameras_fixas=fixas))


def test_iv_ponto_na_fronteira_e_dentro_de_obstaculo():
    instancia_de_dict(_mini(cameras_fixas=[{**BASE, "ponto": [4.0, 3.0]}]))   # quina: aceito
    with pytest.raises(ValueError, match="fora da região livre"):
        instancia_de_dict(_mini(obstaculos=[[[1.5, 1.0], [2.5, 1.0], [2.5, 2.0], [1.5, 2.0]]],
                                cameras_fixas=[{**BASE, "ponto": [2.0, 1.5]}]))


def test_hash_muda_com_fixas_e_lista_vazia_preserva_dados():
    sem = instancia_de_dict(_mini())
    com = instancia_de_dict(_mini(cameras_fixas=[BASE]))
    vazia = instancia_de_dict(_mini(cameras_fixas=[]))
    assert sem.hash() != com.hash()
    assert vazia.cameras_fixas == []
    g_sem, g_vazia = (preprocessar(i, usar_cache=False) for i in (sem, vazia))
    assert g_sem.dados.hash() == g_vazia.dados.hash()


def test_mapa_e_f1_vis_com_fixa(tmp_path):
    from cobertura.pos.graficos import grafico_mapa
    from cobertura.pos.metricas import f1_vis
    geo = preprocessar(instancia_de_dict(_mini(cameras_fixas=[BASE])), usar_cache=False)
    fr = fronteira_epsilon(geo.dados, ConfigSolver())
    base = min(fr.pontos, key=lambda p: p.f2)
    v = f1_vis(base.x, geo.poligono_visto, geo.P, geo.dados.W, geo.poligonos_fixos)
    assert v >= base.f1 - 1e-12 and v > 0
    grafico_mapa(geo.dados, max(fr.pontos, key=lambda p: p.f1), caminho=tmp_path / "m.png",
                 planta=geo.P, poligono_visto=geo.poligono_visto, poligonos_fixos=geo.poligonos_fixos)
    assert (tmp_path / "m.png").stat().st_size > 0



def test_mapa_com_visibilidade_degenerada(tmp_path):
    """V_j/V_f podem sair da interseção como LineString ou coleção mista (contato de área zero):
    o mapa desenha só as partes poligonais em vez de lançar AttributeError (relato do Windows)."""
    from shapely.geometry import GeometryCollection, LineString, Point, Polygon
    from cobertura.pos.graficos import _poligonos, grafico_mapa
    quad = Polygon([(0, 0), (1, 0), (1, 1), (0, 1)])
    linha = LineString([(0, 0), (2, 0)])
    assert _poligonos(linha) == [] and _poligonos(Point(0, 0)) == [] and _poligonos(Polygon()) == []
    assert _poligonos(GeometryCollection([quad, linha, Point(3, 3)])) == [quad]
    geo = preprocessar(instancia_de_dict(_mini(cameras_fixas=[BASE])), usar_cache=False)
    fr = fronteira_epsilon(geo.dados, ConfigSolver())
    p = max(fr.pontos, key=lambda p: p.f1)
    assert len(p.x) > 0
    for V in (linha, GeometryCollection([geo.poligono_visto(p.x[0]), linha])):
        arq = tmp_path / f"m_{V.geom_type}.png"
        grafico_mapa(geo.dados, p, caminho=arq, planta=geo.P, poligono_visto=lambda j, V=V: V,
                     poligonos_fixos=[V])
        assert arq.stat().st_size > 0

# ----------------------------------------------------------------------------- só câmeras fixas
@pytest.mark.parametrize("regioes", [[], [{"id": "sul", "polilinha": [[0, 0], [4, 0]], "U": 0}]],
                         ids=["sem_regioes", "U0"])
def test_so_fixas_sem_posicoes_avalia_instalacao(regioes, tmp_path):
    """Sem posições candidatas, mas com fixa -> fronteira = ponto base (só avaliação)."""
    fixa = {"id": "f", "ponto": [0, 0], "tipo": "a", "theta": 45}
    geo = preprocessar(instancia_de_dict(_mini(regioes=regioes, cameras_fixas=[fixa])), usar_cache=False)
    d = geo.dados
    assert (d.n_posicoes, d.n_configs, d.n_quadrados) == (0, 0, 0)
    esperado = geo.malha.w[geo.fixas.coberto].sum() / geo.malha.W
    assert 0 < esperado < 1 and d.f1_base == pytest.approx(esperado)
    for modo in MODOS:
        fr = fronteira_epsilon(d, ConfigSolver(), modo=modo)
        assert [(p.f2, p.f1) for p in fr.pontos] == [(TIPO["custo"], d.f1_base)]
    from cobertura.pos.graficos import grafico_mapa
    grafico_mapa(d, fr.pontos[0], caminho=tmp_path / "m.png", planta=geo.P,
                 poligonos_fixos=geo.poligonos_fixos)
    assert (tmp_path / "m.png").stat().st_size > 0


def test_sem_posicoes_e_sem_fixas_continua_erro():
    with pytest.raises(ValueError, match="nenhuma posição"):
        preprocessar(instancia_de_dict(_mini(regioes=[])), usar_cache=False)
