"""solucoes.json com câmeras legíveis e mapa de um ponto qualquer (scripts/gerar_mapa.py)."""
import importlib.util
import json
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[1]


def _script(nome):
    spec = importlib.util.spec_from_file_location(nome, RAIZ / "scripts" / f"{nome}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope="module")
def execucao(tmp_path_factory):
    """Uma posição só (κ = 3): a fronteira tem pontos com dois tipos no mesmo ponto."""
    tmp = tmp_path_factory.mktemp("mapa")
    d = json.loads((RAIZ / "instancias" / "sala.json").read_text(encoding="utf-8"))
    d.update(nome="poste_unico", contorno=[[0, 0], [8, 0], [8, 8], [0, 8]],
             regioes=[{"id": "canto", "polilinha": [[0, 0], [0.5, 0]], "U": 1, "kappa": 3}],
             discretizacao={"h": 0.5, "delta_theta": 15})
    inst = tmp / "poste_unico.json"
    inst.write_text(json.dumps(d), encoding="utf-8")
    pasta = _script("rodar_fronteira").main(["--instancia", str(inst), "--saida", str(tmp)])
    return d, pasta


def test_solucoes_legiveis(execucao):
    d, pasta = execucao
    sol = json.loads((pasta / "solucoes.json").read_text(encoding="utf-8"))
    nomes = [t["nome"] for t in d["tipos"]]
    cams = [c for v in sol.values() for c in v]
    assert cams and all(c["tipo_nome"] == nomes[c["tipo"]] and c["regiao"] == "canto"
                        and len(c["ponto"]) == 2 and c["custo"] == d["tipos"][c["tipo"]]["custo"] for c in cams)
    assert any(len({c["tipo"] for c in v}) > 1 and len({c["posicao"] for c in v}) == 1 for v in sol.values())
    meta = json.loads((pasta / "meta.json").read_text(encoding="utf-8"))
    assert meta["destaques"]["cobertura_alfa"] is not None and meta["destaques_cobertura_alfa_exato"] is True
    assert (pasta / "mapa_cobertura_alfa.png").is_file()


def test_gerar_mapa_qualquer_ponto(execucao):
    _, pasta = execucao
    sol = json.loads((pasta / "solucoes.json").read_text(encoding="utf-8"))
    it = max(int(k) for k in sol)
    saida = _script("gerar_mapa").main(["--pasta", str(pasta), "--iteracao", str(it)])
    assert saida == pasta / f"mapa_it{it}.png" and saida.stat().st_size > 0
    with pytest.raises(SystemExit):
        _script("gerar_mapa").main(["--pasta", str(pasta), "--iteracao", "999"])
