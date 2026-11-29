"""Servidor local do editor (scripts/servidor_editor.py): lista branca de opções e rotas sem solver."""
import importlib.util
import json
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

_spec = importlib.util.spec_from_file_location(
    "servidor_editor", Path(__file__).resolve().parents[1] / "scripts" / "servidor_editor.py")
srv = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(srv)


def test_opcoes_lista_branca():
    assert srv.opcoes_para_argv({}) == ["--modo", "exato"]
    assert srv.opcoes_para_argv({"modo": "balanceada", "processos": 3, "limite_tempo": "60"}) == \
        ["--modo", "balanceada", "--processos", "3", "--limite-tempo", "60.0"]
    for ruim in ({"modo": "rm -rf"}, {"processos": 0}, {"processos": "x"}, {"saida": "/tmp"}):
        with pytest.raises(ValueError):
            srv.opcoes_para_argv(ruim)


def test_nome_seguro():
    assert srv.nome_seguro("../../etc/passwd") == "etc_passwd"
    assert srv.nome_seguro("") == "planta"


@pytest.fixture()
def servidor():
    s = ThreadingHTTPServer(("127.0.0.1", 0), srv.Manipulador)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{s.server_address[1]}"
    s.shutdown(); s.server_close()


def _get(url, **hdr):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=hdr)) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def _post(url, corpo, tipo="application/json"):
    req = urllib.request.Request(url, data=json.dumps(corpo).encode(), headers={"Content-Type": tipo}, method="POST")
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def test_rotas(servidor):
    st, corpo = _get(servidor + "/api/estado")
    assert st == 200 and json.loads(corpo)["servidor"] == "servidor_editor"
    assert _get(servidor + "/editor/index.html")[0] == 200
    assert _get(servidor + "/editor/../README.md")[0] == 404
    assert _get(servidor + "/editor/%2e%2e/README.md")[0] == 404
    assert _get(servidor + "/api/estado", Host="evil.example:80")[0] == 403
    assert _post(servidor + "/api/fronteira", {}, tipo="text/plain")[0] == 415
    assert _post(servidor + "/api/fronteira", {"instancia_texto": "{}"})[0] == 400
    st, j = _post(servidor + "/api/fronteira", {"instancia_texto": '{"contorno": [], "tipos": []}', "sha256": "0" * 64})
    assert st == 400 and "SHA-256" in j["erro"]


def test_mapa_pedidos_invalidos(servidor):
    """/api/mapa só aceita pastas sob resultados/editor com meta.json e iteração existente."""
    for corpo in ({"pasta": "../../etc", "iteracao": 1}, {"pasta": "resultados/sala", "iteracao": 1},
                  {"pasta": "resultados/editor", "iteracao": "x"}):
        st, j = _post(servidor + "/api/mapa", corpo)
        assert st == 400, (corpo, j)


def test_instalacoes_nome_do_tipo_de_meta(tmp_path):
    """Resultados antigos (sem tipo_nome em solucoes.json) recebem o nome de meta.json."""
    (tmp_path / "solucoes.json").write_text(json.dumps({"1": [{"j": 3, "posicao": 0, "tipo": 1, "theta": 90.0}]}))
    meta = {"dados": {"tipos": [{"nome": "a"}, {"nome": "tele"}]}}
    assert srv.instalacoes(tmp_path, meta)["1"][0]["tipo_nome"] == "tele"
