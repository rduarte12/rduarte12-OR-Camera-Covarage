"""Leitura e validação do arquivo de instância. Formato JSON:

{
  "nome": "sala", "perfil_solver": "sala", "unidade": "m", "seed": 0,
  "contorno": [[x, y], ...],                          # polígono externo da planta
  "obstaculos": [[[x, y], ...], {"circulo": [cx, cy, r]}, ...],   # opacos: polígonos ou postes
  "regioes": [
    {"id": "parede_sul", "polilinha": [[x, y], ...], "U": 5, "kappa": 3},
    {"id": "poste_1",    "circulo": [cx, cy, r],     "U": 4},
    {"id": "teto_1",     "retangulo": [[x, y] x 4],  "U": 6, "grade": [3, 2]}
  ],
  "tipos": [{"nome": "...", "fov": 90, "alcance": 8, "custo": 350}],
  "discretizacao": {"h": 0.25, "delta_theta": 15},
  "cameras_fixas": [{"id": "fixa_1", "ponto": [x, y], "tipo": "padrao", "theta": 45.0, "custo": 0}]
}

Regras:
- Cada elemento marcado pelo usuário é uma região independente.
- "U" (obrigatório, inteiro >= 0) = NÚMERO DE POSIÇÕES da região, distribuídas uniformemente
  (geometria/posicoes.py). U = 0: região sem câmeras.
- "kappa" (opcional, inteiro >= 1, padrão 1) = máximo de câmeras em CADA posição da região.
  Máximo de câmeras da região = U * kappa.
- "circulo" (poste): o mesmo círculo precisa estar em "obstaculos" (validado).
- "retangulo": 4 vértices em ordem, ângulos retos (pode ser girado). "grade" [nx, ny]
  opcional, com nx * ny = U; nx conta pontos ao longo do lado v0->v1 e ny ao longo de v0->v3.
- Região livre P = contorno - ∪ obstáculos.

Câmeras fixas, chave opcional "cameras_fixas":
- "id" (texto, único entre regiões e câmeras fixas), "ponto" [x, y] no fecho de P (tol. 1e-9;
  não precisa estar numa região), "tipo" = nome de um item de "tipos", "theta" em graus (real
  qualquer, mesma convenção de visibilidade.setor), "custo" opcional inteiro >= 0 (ausente =
  custo do tipo; 0 = já instalada). Outras chaves são erro.
- A câmera fica sempre instalada (ver geometria/configuracoes.py::cobertura_fixas e tipos.py).
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from shapely import Point, Polygon, unary_union
from shapely.geometry import LineString

QUAD_SEGS_CIRCULO = 32   # polígono do poste: 128 vértices


@dataclass
class TipoCamera:
    nome: str
    fov: float       # graus
    alcance: float   # unidades da planta
    custo: int


@dataclass
class Regiao:
    id: str
    tipo: str                               # "polilinha" | "circulo" | "retangulo"
    U: int                                  # número de posições
    kappa: int = 1                          # câmeras por posição
    polilinha: LineString | None = None
    circulo: tuple[float, float, float] | None = None
    retangulo: np.ndarray | None = None     # (4, 2) vértices em ordem
    grade: tuple[int, int] | None = None


@dataclass
class CameraFixa:
    id: str
    ponto: tuple[float, float]
    tipo: int                # índice em Instancia.tipos
    theta: float             # graus
    custo: int               # >= 0


@dataclass
class Instancia:
    nome: str
    P: object                      # shapely Polygon/MultiPolygon: região livre
    regioes: list[Regiao]
    tipos: list[TipoCamera]
    h: float
    delta_theta: float
    perfil_solver: str = "padrao"
    seed: int = 0
    bruto: dict = field(default_factory=dict)
    cameras_fixas: list[CameraFixa] = field(default_factory=list)

    def hash(self) -> str:
        texto = json.dumps(self.bruto, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(texto.encode()).hexdigest()[:16]


def ler_instancia(caminho: str | Path) -> Instancia:
    bruto = json.loads(Path(caminho).read_text(encoding="utf-8"))
    return instancia_de_dict(bruto)


def poligono_circulo(cx: float, cy: float, r: float) -> Polygon:
    return Point(cx, cy).buffer(r, quad_segs=QUAD_SEGS_CIRCULO)


def _obstaculo(o) -> Polygon:
    if isinstance(o, dict):
        if set(o) != {"circulo"}:
            raise ValueError(f"obstáculo inválido: {o}")
        cx, cy, r = map(float, o["circulo"])
        if r <= 0:
            raise ValueError(f"obstáculo circular com raio <= 0: {o}")
        return poligono_circulo(cx, cy, r)
    return Polygon(o)


def _retangulo(pts, rid: str) -> np.ndarray:
    v = np.asarray(pts, dtype=float)
    if len(v) == 5 and np.allclose(v[0], v[4]):
        v = v[:4]
    if v.shape != (4, 2):
        raise ValueError(f"região {rid}: 'retangulo' precisa de 4 vértices")
    lados = [v[(i + 1) % 4] - v[i] for i in range(4)]
    comp = [np.linalg.norm(e) for e in lados]
    if min(comp) < 1e-9:
        raise ValueError(f"região {rid}: retângulo degenerado (use 'polilinha' para uma linha)")
    for i in range(4):
        a, b = lados[i], lados[(i + 1) % 4]
        if abs(np.dot(a, b)) > 1e-6 * comp[i] * comp[(i + 1) % 4]:
            raise ValueError(f"região {rid}: os vértices não formam um retângulo")
    return v


def _inteiro(valor, nome: str, rid: str, minimo: int) -> int:
    if isinstance(valor, bool) or not isinstance(valor, int) or valor < minimo:
        raise ValueError(f"região {rid}: '{nome}' deve ser inteiro >= {minimo} (recebido {valor!r})")
    return valor


CHAVES_FIXA = {"id", "ponto", "tipo", "theta", "custo"}


def _cameras_fixas(lista, P, tipos: list[TipoCamera], ids: set) -> list[CameraFixa]:
    if not isinstance(lista, list):
        raise ValueError("'cameras_fixas' deve ser uma lista")
    nomes = {t.nome: k for k, t in enumerate(tipos)}
    Pb = P.buffer(1e-9)
    res = []
    for c in lista:
        if not isinstance(c, dict):
            raise ValueError(f"câmera fixa inválida: {c!r}")
        cid = c.get("id")
        if not isinstance(cid, str) or not cid:
            raise ValueError(f"câmera fixa sem 'id' (texto): {c!r}")
        extras = set(c) - CHAVES_FIXA
        faltam = {"ponto", "tipo", "theta"} - set(c)
        if extras or faltam:
            raise ValueError(f"câmera fixa {cid}: chaves desconhecidas {sorted(extras)} / "
                             f"faltando {sorted(faltam)}")
        if cid in ids:
            raise ValueError(f"id repetido (regiões e câmeras fixas): {cid}")
        ids.add(cid)
        if c["tipo"] not in nomes:
            raise ValueError(f"câmera fixa {cid}: tipo inexistente {c['tipo']!r}")
        t = nomes[c["tipo"]]
        pt = c["ponto"]
        if (not isinstance(pt, (list, tuple)) or len(pt) != 2
                or not all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in pt)
                or not np.all(np.isfinite(pt))):
            raise ValueError(f"câmera fixa {cid}: 'ponto' deve ser [x, y] (recebido {pt!r})")
        ponto = (float(pt[0]), float(pt[1]))
        if not Pb.contains(Point(ponto)):
            raise ValueError(f"câmera fixa {cid}: ponto {ponto} fora da região livre P")
        th = c["theta"]
        if isinstance(th, bool) or not isinstance(th, (int, float)) or not np.isfinite(th):
            raise ValueError(f"câmera fixa {cid}: 'theta' deve ser real (recebido {th!r})")
        custo = c.get("custo", tipos[t].custo)
        if isinstance(custo, bool) or not isinstance(custo, int) or custo < 0:
            raise ValueError(f"câmera fixa {cid}: 'custo' deve ser inteiro >= 0 (recebido {custo!r})")
        res.append(CameraFixa(cid, ponto, t, float(th), custo))
    return res


def instancia_de_dict(bruto: dict) -> Instancia:
    if "kappa_padrao" in bruto:
        raise ValueError("'kappa_padrao' não é aceito: informe 'kappa' em cada região")
    d = bruto["discretizacao"]
    if "delta" in d:
        raise ValueError("'discretizacao.delta' não é aceito: as posições vêm do 'U' de cada região")
    contorno = Polygon(bruto["contorno"])
    obst = [_obstaculo(o) for o in bruto.get("obstaculos", [])]
    P = contorno.difference(unary_union(obst)) if obst else contorno
    if not P.is_valid or P.area <= 0:
        raise ValueError("planta inválida: contorno/obstáculos geram região livre vazia ou inválida")
    tipos = [TipoCamera(t["nome"], float(t["fov"]), float(t["alcance"]), int(t["custo"]))
             for t in bruto["tipos"]]
    for t in tipos:
        if not (0 < t.fov <= 360 and t.alcance > 0 and t.custo > 0):
            raise ValueError(f"tipo inválido: {t}")
    regioes, ids = [], set()
    for r in bruto["regioes"]:
        rid = r.get("id")
        if rid in ids:
            raise ValueError(f"id de região repetido: {rid}")
        ids.add(rid)
        formatos = [k for k in ("polilinha", "circulo", "retangulo") if k in r]
        if len(formatos) != 1:
            raise ValueError(f"região {rid}: informe exatamente um de 'polilinha', 'circulo' ou 'retangulo'")
        if "U" not in r:
            raise ValueError(f"região {rid}: 'U' (número de posições) é obrigatório")
        U = _inteiro(r["U"], "U", rid, 0)
        kappa = _inteiro(r.get("kappa", 1), "kappa", rid, 1)
        tipo = formatos[0]
        if "grade" in r and tipo != "retangulo":
            raise ValueError(f"região {rid}: 'grade' só vale para 'retangulo'")
        reg = Regiao(rid, tipo, U, kappa)
        if tipo == "polilinha":
            reg.polilinha = LineString(r["polilinha"])
            if reg.polilinha.length <= 0:
                raise ValueError(f"região {rid}: polilinha de comprimento zero")
        elif tipo == "circulo":
            cx, cy, raio = map(float, r["circulo"])
            if raio <= 0:
                raise ValueError(f"região {rid}: raio <= 0")
            if P.buffer(1e-9).contains(Point(cx, cy)):
                raise ValueError(f"região {rid}: o círculo também precisa estar em 'obstaculos' (poste)")
            reg.circulo = (cx, cy, raio)
        else:
            reg.retangulo = _retangulo(r["retangulo"], rid)
            if "grade" in r:
                g = r["grade"]
                if len(g) != 2:
                    raise ValueError(f"região {rid}: 'grade' deve ser [nx, ny]")
                nx, ny = (_inteiro(g[0], "grade", rid, 1), _inteiro(g[1], "grade", rid, 1))
                if nx * ny != U:
                    raise ValueError(f"região {rid}: grade {nx}x{ny} = {nx * ny} != U = {U}")
                reg.grade = (nx, ny)
        regioes.append(reg)
    fixas = _cameras_fixas(bruto["cameras_fixas"], P, tipos, ids) if "cameras_fixas" in bruto else []
    return Instancia(nome=bruto["nome"], P=P, regioes=regioes, tipos=tipos, h=float(d["h"]),
                     delta_theta=float(d["delta_theta"]),
                     perfil_solver=bruto.get("perfil_solver", "padrao"), seed=int(bruto.get("seed", 0)),
                     bruto=bruto, cameras_fixas=fixas)
