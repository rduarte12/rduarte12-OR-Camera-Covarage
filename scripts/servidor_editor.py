"""Servidor local do editor: abre o editor no navegador e roda o solver pelo botão "Calcular fronteira".

Uso (uma vez por sessão, a partir da raiz do repositório, com o venv ativo):
    python scripts/servidor_editor.py                 # abre http://127.0.0.1:8765/
    python scripts/servidor_editor.py --porta 9000 --sem-navegador

Só biblioteca padrão (http.server). Escuta apenas em 127.0.0.1. Rotas:
    GET  /                       -> redireciona para /editor/index.html
    GET  /editor/...             -> arquivos estáticos do editor
    GET  /resultados/editor/...  -> arquivos gerados (CSV, JSON, PNG)
    GET  /api/estado             -> {"servidor", "versao", "trabalho": <estado do trabalho atual ou null>}
    POST /api/fronteira          -> {"instancia_texto": str, "sha256": str, "opcoes": {...}}; inicia o solver
    POST /api/cancelar           -> encerra o trabalho em andamento
    POST /api/mapa               -> {"pasta": str, "iteracao": int}; mapa de um ponto qualquer da fronteira
                                    (roda scripts/gerar_mapa.py; devolve URL do PNG e o comando)

Cada cálculo:
  1. grava a instância recebida, byte a byte, em resultados/editor/instancias/<sha256[:12]>/<nome>.json
     (o SHA-256 é recalculado aqui e comparado com o enviado pelo editor);
  2. roda, num subprocesso, exatamente o comando que se rodaria no terminal:
     python scripts/rodar_fronteira.py --instancia <arquivo> --saida resultados/editor [opções]
     (o comando é gravado em trabalho.json e mostrado no editor, para reprodução);
  3. o log vai para resultados/editor/logs/<id>.log e para o editor; a saída é a pasta usual do
     rodar_fronteira.py, resultados/editor/<nome>/<data>_<hash dos dados>/ (fronteira.csv, meta.json,
     solucoes.json, figuras), mais trabalho_editor.json (comando, SHA-256, duração).
Um trabalho por vez (o GLPK é sequencial e determinístico).
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import mimetypes
import os
import re
import signal
import subprocess
import sys
import threading
import time
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

VERSAO = "0.2.0"
RAIZ = Path(__file__).resolve().parents[1]
EDITOR = RAIZ / "editor"
SAIDA = RAIZ / "resultados" / "editor"
TEMPO_MAPA_S = 900                  # limite do gerar_mapa.py (1ª vez inclui o pré-processamento sem cache)
TAM_MAX = 32 * 1024 * 1024          # bytes de corpo aceitos em POST
LINHAS_LOG = 400                    # linhas de log devolvidas ao editor
MODOS = ("exato", "balanceada", "grade")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/csv", ".csv")


def opcoes_para_argv(op: dict) -> list[str]:
    """Opções do editor -> argumentos do rodar_fronteira.py. Só aceita a lista branca abaixo."""
    op = dict(op or {})
    argv: list[str] = []
    modo = op.pop("modo", "exato")
    if modo not in MODOS:
        raise ValueError(f"modo inválido: {modo!r} (aceitos: {', '.join(MODOS)})")
    argv += ["--modo", modo]
    for chave, flag, tipo, minimo in (("processos", "--processos", int, 1),
                                      ("limite_tempo", "--limite-tempo", float, 1e-3),
                                      ("n_grade", "--n-grade", int, 2)):
        v = op.pop(chave, None)
        if v in (None, ""):
            continue
        try:
            v = tipo(v)
        except (TypeError, ValueError):
            raise ValueError(f"{chave} deve ser {tipo.__name__}: {v!r}") from None
        if v < minimo:
            raise ValueError(f"{chave} deve ser >= {minimo}: {v}")
        argv += [flag, str(v)]
    if op:
        raise ValueError(f"opções desconhecidas: {', '.join(sorted(op))}")
    return argv


def nome_seguro(nome: str) -> str:
    s = re.sub(r"[^A-Za-z0-9_.-]+", "_", str(nome or "").strip()).strip("._")
    return s[:80] or "planta"


def env_python() -> dict:
    return dict(os.environ, PYTHONPATH=str(RAIZ / "src") + os.pathsep + os.environ.get("PYTHONPATH", ""),
                PYTHONIOENCODING="utf-8", MPLBACKEND="Agg")


def rel(p) -> str:
    """Caminho relativo à raiz do repositório (para comandos reproduzíveis)."""
    return os.path.relpath(p, RAIZ) if os.path.isabs(str(p)) else str(p)


def instalacoes(pasta: Path, meta: dict) -> dict:
    """Câmeras de cada ponto (solucoes.json) com nome do tipo. Resultados antigos podem não ter
    tipo_nome/ponto em solucoes.json: o nome vem de meta.json (dados.tipos); o ponto fica ausente."""
    arq = pasta / "solucoes.json"
    if not arq.is_file():
        return {}
    sol = json.loads(arq.read_text(encoding="utf-8"))
    tipos = meta.get("dados", {}).get("tipos") or []
    for cams in sol.values():
        for c in cams:
            t = c.get("tipo")
            if "tipo_nome" not in c and isinstance(t, int) and 0 <= t < len(tipos):
                c["tipo_nome"] = tipos[t].get("nome")
    return sol


def ler_fronteira_csv(caminho: Path) -> list[dict]:
    with open(caminho, encoding="utf-8") as fh:
        linhas = [ln for ln in fh if not ln.startswith("#")]
    return list(csv.DictReader(linhas))


class Trabalho:
    """Um cálculo da fronteira em subprocesso. Estados: rodando, concluido, erro, cancelado."""

    def __init__(self, instancia: Path, sha256: str, argv_extra: list[str]):
        self.id = f"{dt.datetime.now():%Y%m%d-%H%M%S}_{sha256[:12]}"
        self.instancia, self.sha256 = instancia, sha256
        self.cmd = [sys.executable, "-u", str(RAIZ / "scripts" / "rodar_fronteira.py"),
                    "--instancia", str(instancia), "--saida", str(SAIDA), *argv_extra]
        self.estado, self.log, self.pasta, self.codigo = "rodando", [], None, None
        self.inicio, self.fim = time.time(), None
        self.arq_log = SAIDA / "logs" / f"{self.id}.log"
        self.arq_log.parent.mkdir(parents=True, exist_ok=True)
        env = env_python()
        self.proc = subprocess.Popen(self.cmd, cwd=RAIZ, env=env, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                                     errors="replace", bufsize=1,
                                     start_new_session=(os.name != "nt"))   # grupo próprio: cancelar mata os filhos (--processos)
        threading.Thread(target=self._ler, daemon=True).start()

    def _ler(self):
        with open(self.arq_log, "w", encoding="utf-8") as fh:
            fh.write("# " + json.dumps({"comando": self.comando_relativo(), "sha256_instancia": self.sha256},
                                       ensure_ascii=False) + "\n")
            for linha in self.proc.stdout:
                fh.write(linha); fh.flush()
                self.log.append(linha.rstrip("\n"))
                m = re.search(r"-> (.+)$", linha.strip())
                if m and "pontos;" in linha:
                    self.pasta = Path(m.group(1))
        self.codigo = self.proc.wait()
        self.fim = time.time()
        if self.estado != "cancelado":
            self.estado = "concluido" if self.codigo == 0 and self.pasta and self.pasta.is_dir() else "erro"
        if self.pasta and self.pasta.is_dir():
            (self.pasta / "trabalho_editor.json").write_text(
                json.dumps(self.como_dict(com_log=False), indent=2, ensure_ascii=False), encoding="utf-8")

    def cancelar(self):
        if self.proc.poll() is None:
            self.estado = "cancelado"
            if os.name == "nt":       # árvore inteira (multiprocessing do --processos)
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(self.proc.pid)], capture_output=True)
            else:
                os.killpg(self.proc.pid, signal.SIGTERM)

    def comando_relativo(self) -> str:
        """Comando equivalente no terminal (caminhos relativos à raiz do repositório)."""
        partes = ["python"] + self.cmd[2:]
        rel = [os.path.relpath(p, RAIZ) if os.path.isabs(p) else p for p in partes]
        return " ".join(f'"{p}"' if " " in p else p for p in rel)

    def resultado(self) -> dict | None:
        if self.estado != "concluido":
            return None
        url = "/" + self.pasta.relative_to(RAIZ).as_posix()
        meta = json.loads((self.pasta / "meta.json").read_text(encoding="utf-8"))
        arquivos = sorted(p.name for p in self.pasta.iterdir() if p.is_file())
        return {"pasta": self.pasta.relative_to(RAIZ).as_posix(), "url": url, "arquivos": arquivos,
                "pontos": ler_fronteira_csv(self.pasta / "fronteira.csv"),
                "destaques": meta.get("destaques"), "alfa_C": meta.get("destaques_alfa_C"),
                "cobertura_alfa_exato": meta.get("destaques_cobertura_alfa_exato"),
                "tipos": meta.get("dados", {}).get("tipos"),
                "unidade": self._unidade(),
                "cameras_fixas": meta.get("dados", {}).get("cameras_fixas") or [],
                "instalacoes": instalacoes(self.pasta, meta),
                "hash_dados": meta.get("dados", {}).get("hash"),
                "fronteira_exata": meta.get("metodo", {}).get("fronteira_exata"),
                "modo": meta.get("metodo", {}).get("modo"),
                "tempo_total_s": meta.get("metodo", {}).get("tempo_total_s")}

    def _unidade(self) -> str | None:
        try:
            return json.loads(self.instancia.read_text(encoding="utf-8")).get("unidade")
        except (OSError, ValueError):
            return None

    def como_dict(self, com_log=True) -> dict:
        d = {"id": self.id, "estado": self.estado, "codigo_saida": self.codigo,
             "comando": self.comando_relativo(),
             "instancia": self.instancia.relative_to(RAIZ).as_posix(), "sha256_instancia": self.sha256,
             "log_arquivo": self.arq_log.relative_to(RAIZ).as_posix(),
             "inicio": dt.datetime.fromtimestamp(self.inicio).isoformat(timespec="seconds"),
             "duracao_s": round((self.fim or time.time()) - self.inicio, 1)}
        if com_log:
            d["log"] = self.log[-LINHAS_LOG:]
            d["resultado"] = self.resultado()
        return d


class Estado:
    trabalho: Trabalho | None = None
    trava = threading.Lock()
    trava_mapa = threading.Lock()        # um gerar_mapa.py por vez (mesmo cache de geometria)


def gerar_mapa(pasta_rel: str, iteracao) -> dict:
    """Mapa do ponto `iteracao` da pasta de resultados (sob resultados/editor). Levanta ValueError
    para pedido inválido e RuntimeError se o script falhar."""
    try:
        it = int(iteracao)
    except (TypeError, ValueError):
        raise ValueError(f"iteracao deve ser inteiro: {iteracao!r}") from None
    pasta = (RAIZ / str(pasta_rel or "")).resolve()
    if not pasta.is_relative_to(SAIDA.resolve()) or not (pasta / "meta.json").is_file():
        raise ValueError(f"pasta de resultados inválida: {pasta_rel!r}")
    sol = json.loads((pasta / "solucoes.json").read_text(encoding="utf-8"))
    if str(it) not in sol:
        raise ValueError(f"iteração {it} não existe nesta fronteira")
    arq = pasta / f"mapa_it{it}.png"
    cmd = [sys.executable, "-u", str(RAIZ / "scripts" / "gerar_mapa.py"), "--pasta", str(pasta), "--iteracao", str(it)]
    comando = " ".join(["python"] + [rel(c) for c in cmd[2:]])
    with Estado.trava_mapa:
        if not arq.is_file():
            r = subprocess.run(cmd, cwd=RAIZ, env=env_python(), capture_output=True, text=True,
                               encoding="utf-8", errors="replace", timeout=TEMPO_MAPA_S)
            if r.returncode != 0 or not arq.is_file():
                raise RuntimeError((r.stdout + r.stderr).strip()[-2000:] or f"código {r.returncode}")
    return {"iteracao": it, "arquivo": arq.name, "url": "/" + arq.relative_to(RAIZ).as_posix(), "comando": comando}


class Manipulador(BaseHTTPRequestHandler):
    server_version = f"servidor_editor/{VERSAO}"

    def log_message(self, fmt, *args):         # silencia o polling do editor
        if not self.path.startswith("/api/estado"):
            sys.stderr.write(f"{self.address_string()} {fmt % args}\n")

    # ---------- utilitários ----------
    def _json(self, obj, status=HTTPStatus.OK):
        corpo = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corpo)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(corpo)

    def _erro(self, status, msg):
        self._json({"erro": msg}, status)

    def _host_ok(self) -> bool:
        """Recusa Host alheio (DNS rebinding): só 127.0.0.1/localhost na porta do servidor."""
        porta = self.server.server_address[1]
        return self.headers.get("Host", "") in (f"127.0.0.1:{porta}", f"localhost:{porta}")

    def _estatico(self, base: Path, rel: str):
        alvo = (base / rel).resolve()
        if not alvo.is_relative_to(base.resolve()) or not alvo.is_file():
            return self._erro(HTTPStatus.NOT_FOUND, f"não encontrado: {self.path}")
        tipo = mimetypes.guess_type(alvo.name)[0] or "application/octet-stream"
        if tipo.startswith("text/") or tipo == "application/json":
            tipo += "; charset=utf-8"
        dados = alvo.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(dados)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(dados)

    # ---------- rotas ----------
    def do_GET(self):
        if not self._host_ok():
            return self._erro(HTTPStatus.FORBIDDEN, "host não permitido")
        caminho = unquote(urlsplit(self.path).path)
        if caminho in ("/", "/editor", "/editor/"):
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", "/editor/index.html")
            self.end_headers()
            return
        if caminho == "/favicon.ico":
            self.send_response(HTTPStatus.NO_CONTENT); self.end_headers()
            return
        if caminho == "/api/estado":
            t = Estado.trabalho
            return self._json({"servidor": "servidor_editor", "versao": VERSAO,
                               "trabalho": t.como_dict() if t else None})
        if caminho.startswith("/editor/"):
            return self._estatico(EDITOR, caminho[len("/editor/"):])
        if caminho.startswith("/resultados/editor/"):
            return self._estatico(SAIDA, caminho[len("/resultados/editor/"):])
        self._erro(HTTPStatus.NOT_FOUND, f"não encontrado: {caminho}")

    def do_POST(self):
        if not self._host_ok():
            return self._erro(HTTPStatus.FORBIDDEN, "host não permitido")
        # Content-Type JSON obriga preflight CORS em pedidos de outras origens (que não respondemos).
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            return self._erro(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "use Content-Type: application/json")
        n = int(self.headers.get("Content-Length") or 0)
        if n > TAM_MAX:
            return self._erro(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, f"corpo > {TAM_MAX} bytes")
        try:
            corpo = json.loads(self.rfile.read(n) or b"{}")
        except json.JSONDecodeError as e:
            return self._erro(HTTPStatus.BAD_REQUEST, f"JSON inválido: {e}")
        caminho = urlsplit(self.path).path
        if caminho == "/api/fronteira":
            return self._fronteira(corpo)
        if caminho == "/api/mapa":
            try:
                return self._json(gerar_mapa(corpo.get("pasta"), corpo.get("iteracao")))
            except ValueError as e:
                return self._erro(HTTPStatus.BAD_REQUEST, str(e))
            except (RuntimeError, subprocess.TimeoutExpired, OSError) as e:
                return self._erro(HTTPStatus.INTERNAL_SERVER_ERROR, f"gerar_mapa.py falhou: {e}")
        if caminho == "/api/cancelar":
            t = Estado.trabalho
            if t:
                t.cancelar()
            return self._json({"ok": True, "trabalho": t.como_dict() if t else None})
        self._erro(HTTPStatus.NOT_FOUND, f"não encontrado: {caminho}")

    def _fronteira(self, corpo: dict):
        texto = corpo.get("instancia_texto")
        if not isinstance(texto, str):
            return self._erro(HTTPStatus.BAD_REQUEST, "faltou instancia_texto (string)")
        try:
            inst = json.loads(texto)
            if not isinstance(inst, dict) or not isinstance(inst.get("contorno"), list) \
                    or not isinstance(inst.get("tipos"), list):
                raise ValueError('não é instância do solver (faltam "contorno"/"tipos")')
            argv_extra = opcoes_para_argv(corpo.get("opcoes"))
        except (ValueError, json.JSONDecodeError) as e:
            return self._erro(HTTPStatus.BAD_REQUEST, str(e))
        bytes_inst = texto.encode("utf-8")
        sha = hashlib.sha256(bytes_inst).hexdigest()
        if corpo.get("sha256") and corpo["sha256"] != sha:
            return self._erro(HTTPStatus.BAD_REQUEST, f"SHA-256 divergente: editor {corpo['sha256']} ≠ servidor {sha}")
        with Estado.trava:
            if Estado.trabalho and Estado.trabalho.estado == "rodando":
                return self._erro(HTTPStatus.CONFLICT, "já há um cálculo em andamento (cancele ou aguarde)")
            arq = SAIDA / "instancias" / sha[:12] / f"{nome_seguro(inst.get('nome'))}.json"
            arq.parent.mkdir(parents=True, exist_ok=True)
            arq.write_bytes(bytes_inst)
            Estado.trabalho = Trabalho(arq, sha, argv_extra)
            sys.stderr.write(f"[servidor] {Estado.trabalho.comando_relativo()}\n")
            return self._json(Estado.trabalho.como_dict(), HTTPStatus.ACCEPTED)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--porta", type=int, default=8765)
    ap.add_argument("--sem-navegador", action="store_true", help="não abrir o navegador")
    a = ap.parse_args(argv)
    srv = ThreadingHTTPServer(("127.0.0.1", a.porta), Manipulador)
    url = f"http://127.0.0.1:{a.porta}/editor/index.html"
    print(f"Editor em {url}  (Ctrl+C encerra). Resultados em {SAIDA.relative_to(RAIZ)}/", flush=True)
    if not a.sem_navegador:
        threading.Timer(0.5, webbrowser.open, args=(url,)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if Estado.trabalho:
            Estado.trabalho.cancelar()
        srv.server_close()


if __name__ == "__main__":
    main()
