"""Gráficos (matplotlib): fronteira, mapas e tempos. Paleta:
azul #257de0 (fronteira), laranja #f47230, aqua #00b894, violeta #6a4ce2 (destaques).
Laranja e aqua têm contraste < 3:1 com o fundo: por isso todo destaque leva marcador
distinto e rótulo direto (identidade nunca só pela cor)."""
from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib.patches import Polygon as MplPolygon, Rectangle, Wedge  # noqa: E402

from ..epsilon import Fronteira  # noqa: E402
from ..tipos import DadosCobertura, PontoFronteira  # noqa: E402
from .destaques import Destaques, destacar  # noqa: E402


def _poligonos(geom):
    """Partes poligonais (área > 0) de uma geometria shapely qualquer. Interseções podem devolver
    LineString/Point (contato de área zero) ou GeometryCollection mista: só os polígonos são desenhados."""
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom] if geom.area > 0 else []
    return [q for g in getattr(geom, "geoms", []) for q in _poligonos(g)]

AZUL, LARANJA, AQUA, VIOLETA = "#257de0", "#f47230", "#00b894", "#6a4ce2"
TEXTO, TEXTO2, GRADE = "#191919", "#666666", "#e6e6e6"
ESTILO_DESTAQUE = {
    "maior_cobertura": ("Maior cobertura", LARANJA, "s"),
    "cobertura_alfa": ("Cobertura quase total", "#f2a600", "P"),   # amarelo + marcador próprio
    "sfo": ("Solução Factível Otimizada", VIOLETA, "D"),
    "menor_orcamento": ("Menor orçamento", AQUA, "^"),
}
CORES_TIPO = [LARANJA, VIOLETA, AQUA, "#f2a600", "#ee7fac", "#008a17"]  # câmeras, por tipo
COR_COBERTO, COR_NAO_COBRIVEL = "#9dc8f7", "#cfcfcf"
plt.rcParams.update({
    "font.size": 10, "axes.edgecolor": TEXTO2, "axes.labelcolor": TEXTO2, "xtick.color": TEXTO2,
    "ytick.color": TEXTO2, "axes.spines.top": False, "axes.spines.right": False,
    "axes.grid": True, "grid.color": GRADE, "grid.linewidth": 0.8, "axes.axisbelow": True,
    "savefig.dpi": 200, "savefig.bbox": "tight",
})


def _salvar(fig, caminho):
    if caminho is not None:
        Path(caminho).parent.mkdir(parents=True, exist_ok=True)
        fig.savefig(caminho)
        plt.close(fig)
    return fig


def nome_alfa(alfa_C: float) -> str:
    """Rótulo do destaque cobertura_alfa (menor custo com f₁ >= α·F)."""
    return f"Cobertura ≥ {alfa_C*100:g}% da máxima"


def nome_tipo(meta: dict, t: int) -> str:
    """Nome cadastrado do tipo t (instância); "Tipo t" se a origem não tiver nomes (sintéticos)."""
    tipos = meta.get("tipos") or []
    return tipos[t].get("nome", f"Tipo {t}") if 0 <= t < len(tipos) else f"Tipo {t}"


def _caixas_sobrepostas(a, b) -> float:
    """Área de interseção (px²) de duas Bbox de display."""
    w = min(a.x1, b.x1) - max(a.x0, b.x0)
    h = min(a.y1, b.y1) - max(a.y0, b.y0)
    return w * h if w > 0 and h > 0 else 0.0


def _dist_caixa(bb, P) -> float:
    """Distância (px) do ponto P à Bbox bb (0 se dentro)."""
    dx = max(bb.x0 - P[0], 0, P[0] - bb.x1)
    dy = max(bb.y0 - P[1], 0, P[1] - bb.y1)
    return float(np.hypot(dx, dy))


# candidatos de posição do rótulo (direção, em pontos tipográficos); a ordem desempata
_DIRECOES = [(1, -1), (-1, 1), (1, 1), (-1, -1), (1, 0), (-1, 0), (0, -1), (0, 1)]
_DISTANCIAS = [10, 24, 42, 64, 90, 120]


def _posicionar_rotulos(fig, ax, rotulos, xy_dados, xy_linha):
    """Coloca cada rótulo (texto, (x, y)) na posição candidata de menor custo: sem sair dos eixos,
    sem sobrepor outros rótulos e evitando marcadores e o traçado do degrau. Determinístico
    (busca gulosa na ordem dada; sem dependência extra). Todo rótulo tem linha-guia até o seu ponto."""
    fig.canvas.draw()
    rend = fig.canvas.get_renderer()
    a = ax.get_window_extent(rend)
    px_pt = fig.dpi / 72
    marc = ax.transData.transform(xy_dados) if len(xy_dados) else np.empty((0, 2))
    lin = ax.transData.transform(xy_linha) if len(xy_linha) else np.empty((0, 2))
    alvos = [ax.transData.transform(xy) for _, xy in rotulos]
    colocadas = []
    for texto, (x, y) in rotulos:
        alvo = ax.transData.transform((x, y))
        melhor = None
        for k, (dx, dy) in enumerate(_DIRECOES):
            for d in _DISTANCIAS:
                ha = "left" if dx > 0 else ("right" if dx < 0 else "center")
                va = "bottom" if dy > 0 else ("top" if dy < 0 else "center")
                t = ax.annotate(texto, (x, y), xytext=(dx * d, dy * d), textcoords="offset points",
                                ha=ha, va=va, fontsize=8, color=TEXTO, zorder=6)
                bb = t.get_window_extent(rend).expanded(1.0, 1.0)
                t.remove()
                m = 3 * px_pt   # folga mínima em volta do texto
                bb = type(bb).from_extents(bb.x0 - m, bb.y0 - m, bb.x1 + m, bb.y1 + m)
                fora = (max(0, a.x0 - bb.x0) + max(0, bb.x1 - a.x1) + max(0, a.y0 - bb.y0)
                        + max(0, bb.y1 - a.y1))
                sob = sum(_caixas_sobrepostas(bb, c) for c in colocadas)
                dentro = lambda P: ((P[:, 0] > bb.x0) & (P[:, 0] < bb.x1) & (P[:, 1] > bb.y0)
                                    & (P[:, 1] < bb.y1)).sum() if len(P) else 0
                # ambiguidade: o rótulo não pode ficar mais perto de outro destaque do que do seu
                d_prop = _dist_caixa(bb, alvo)
                amb = sum(1 for q in alvos if not np.allclose(q, alvo) and _dist_caixa(bb, q) < d_prop + 4 * px_pt)
                custo = (1e6 * fora + 1e3 * sob + 5e3 * dentro(marc) + 3e2 * dentro(lin)
                         + 2e4 * amb + d + k * 0.5)
                if melhor is None or custo < melhor[0]:
                    melhor = (custo, dx, dy, d, ha, va, bb)
        _, dx, dy, d, ha, va, bb = melhor
        colocadas.append(bb)
        guia = dict(arrowstyle="-", color=TEXTO2, lw=0.6, shrinkA=0, shrinkB=6)   # sempre liga rótulo e ponto
        ax.annotate(texto, (x, y), xytext=(dx * d, dy * d), textcoords="offset points", ha=ha, va=va,
                    fontsize=8, color=TEXTO, zorder=6, arrowprops=guia,
                    bbox=dict(boxstyle="round,pad=0.2", fc="white", ec="none", alpha=0.85))


def _custo_txt(dados, v):
    e = int(dados.meta.get("escala_custo", 1)) if dados is not None else 1
    return v if e == 1 else f"{v / e:.2f}"


def grafico_fronteira(fr: Fronteira, destaques: Destaques | None = None, titulo: str = "",
                      caminho=None, unidade_custo: str = "R$", escala_custo: int = 1):
    """Custo × cobertura em degraus, em todos os modos.

    Semântica preservada: no modo completa o degrau é a fronteira de Pareto completa; nos demais
    (sfo, grade) ele só liga os orçamentos avaliados pela busca, e a legenda
    e o subtítulo dizem isso. Legenda fora da área do gráfico e rótulos posicionados sem
    sobreposição (_posicionar_rotulos)."""
    destaques = destaques or destacar(fr.pontos, fr.alfa_C)
    pts = fr.ordenada()
    e = escala_custo                      # custos internos em 1/e reais (custos decimais: e = 100)
    rs = (lambda v: v) if e == 1 else (lambda v: f"{v / e:.2f}")
    c = np.array([p.f2 for p in pts], dtype=float) / e
    f = np.array([p.f1 for p in pts]) * 100
    fig, ax = plt.subplots(figsize=(7.2, 4.6))
    exata = fr.exata()
    ax.step(c, f, where="post", color=AZUL, lw=2.5, alpha=0.35, zorder=1,
            label="Fronteira de Pareto (degraus)" if exata else "Degraus entre os orçamentos avaliados")
    ax.plot(c, f, "o", ms=5, color=AZUL, mec="white", mew=1, zorder=2,
            label="Pontos não dominados" if exata else "Orçamentos avaliados na busca")
    # destaques: um ponto pode ter vários papéis -> marcadores concêntricos (o 1º é o maior), um rótulo só
    papeis: dict[int, list[str]] = {}
    ponto_de: dict[int, PontoFronteira] = {}
    for chave, p in destaques.como_dict().items():
        if p is not None:
            papeis.setdefault(id(p), []).append(chave)
            ponto_de[id(p)] = p
    for pid, chaves in papeis.items():
        p = ponto_de[pid]
        for i, chave in enumerate(chaves):
            nome, cor, mk = ESTILO_DESTAQUE[chave]
            ms = 10 + 5 * (len(chaves) - 1 - i)
            ax.plot(p.f2 / e, p.f1 * 100, mk, ms=ms, color=cor, mec="white", mew=1.5, zorder=3 + i)
    for chave, p in destaques.como_dict().items():   # legenda com marcadores de tamanho único
        if p is not None:
            nome, cor, mk = ESTILO_DESTAQUE[chave]
            nome = nome_alfa(destaques.alfa_C) if chave == "cobertura_alfa" else nome
            ax.plot([], [], mk, ms=9, color=cor, mec="white", mew=1.5, label=nome)
    ax.set_xlabel(f"Custo total f₂ ({unidade_custo})")
    ax.set_ylabel("Cobertura f₁ (% da área livre)")
    ax.set_ylim(0, 118)                   # folga acima de 100% para os rótulos dos pontos do topo
    ax.set_yticks(np.arange(0, 101, 20))
    cmax = c.max() if len(c) else 1
    ax.set_xlim(-0.03 * cmax, 1.06 * cmax)
    ax.margins(x=0)
    n_leg = len(ax.get_legend_handles_labels()[0])
    ax.legend(frameon=False, loc="upper center", bbox_to_anchor=(0.5, -0.14), ncol=min(3, n_leg),
              fontsize=8, labelcolor=TEXTO2, columnspacing=1.2, handletextpad=0.4)
    sub = "fronteira exata" if exata else f"modo {fr.modo}: orçamentos da busca, não a fronteira completa"
    ax.set_title(f"{titulo}\n{len(pts)} pontos · Δc = {rs(fr.delta_c)} · {sub}".strip(),
                 fontsize=10, color=TEXTO, loc="left")
    rotulos = []
    for pid, chaves in papeis.items():
        p = ponto_de[pid]
        nomes = "\n".join(nome_alfa(destaques.alfa_C) if k == "cobertura_alfa" else ESTILO_DESTAQUE[k][0]
                          for k in chaves)
        rotulos.append((f"{nomes}\n{unidade_custo} {rs(p.f2)}; {p.f1*100:.1f}%", (p.f2 / e, p.f1 * 100)))
    # traçado do degrau amostrado (para os rótulos evitarem a linha)
    xs, ys = [], []
    for i in range(len(c) - 1):
        for t in np.linspace(0, 1, 12):
            xs.append(c[i] + t * (c[i + 1] - c[i])); ys.append(f[i])
            xs.append(c[i + 1]); ys.append(f[i] + t * (f[i + 1] - f[i]))
    _posicionar_rotulos(fig, ax, rotulos, np.column_stack([c, f]) if len(c) else [],
                        np.column_stack([xs, ys]) if xs else [])
    return _salvar(fig, caminho)


def grafico_mapa(dados: DadosCobertura, ponto: PontoFronteira, titulo: str = "", caminho=None,
                 planta=None, poligono_visto=None, poligonos_fixos=None):
    """Mapa de uma solução: quadrados cobertos / não cobertos / não cobríveis e câmeras.

    Usa dados.meta: centros_quadrados (G0×2, coordenadas originais), h, grupo_de_quadrado
    (g original -> g reduzido ou -1), posicoes (L×2), tipos [{fov, alcance}].
    `planta` (shapely, opcional): região livre P, desenhada como contorno.
    `poligono_visto(j)` (opcional): V_j real; sem ele desenha o setor sem paredes.
    Câmeras fixas (dados.meta["cameras_fixas"]): estrela preta; quadrados cobertos por elas
    (grupo -2) contam como cobertos. `poligonos_fixos` (opcional): V_f reais.
    """
    m = dados.meta
    centros, h, grupo = m["centros_quadrados"], float(m.get("h", 1.0)), m["grupo_de_quadrado"]
    x = np.zeros(dados.n_configs)
    x[ponto.x] = 1
    cob_red = np.asarray(dados.abar @ x).ravel() > 0
    so_fixas = dados.n_configs == 0 and bool(m.get("cameras_fixas"))  # sem candidatas,
    # "não cobrível" não informa nada: o que as fixas não cobrem aparece como "não coberto"
    fig, ax = plt.subplots(figsize=(6.4, 5.2))
    for (cx, cy), g in zip(centros, grupo):
        if g == -2:
            cor, a = COR_COBERTO, 1.0          # coberto por câmera fixa
        elif g < 0 and not so_fixas:
            cor, a = COR_NAO_COBRIVEL, 1.0     # não cobrível por nenhuma configuração
        elif g >= 0 and cob_red[g]:
            cor, a = COR_COBERTO, 1.0          # coberto (visto inteiro)
        else:
            cor, a = "#ffffff", 1.0
        ax.add_patch(Rectangle((cx - h / 2, cy - h / 2), h, h, fc=cor, ec=GRADE, lw=0.4, alpha=a))
    if planta is not None:
        for g in _poligonos(planta):
            ax.plot(*g.exterior.xy, color=TEXTO, lw=1.5)
            for i in g.interiors:
                ax.plot(*i.xy, color=TEXTO, lw=1.5)
    tipos_usados = set()
    # câmeras no mesmo ponto: marcadores concêntricos (o 1º desenhado é o maior), para todas ficarem visíveis
    n_no_ponto = {}
    for j in ponto.x:
        n_no_ponto[int(dados.pos_de_j[j])] = n_no_ponto.get(int(dados.pos_de_j[j]), 0) + 1
    ja_no_ponto = {}
    for j in sorted(ponto.x, key=lambda j: dados.tipo_de_j[j]):
        l, t, th = int(dados.pos_de_j[j]), int(dados.tipo_de_j[j]), float(dados.theta_de_j[j])
        px, py = m["posicoes"][l]
        cor = CORES_TIPO[t % len(CORES_TIPO)]
        if poligono_visto is not None:
            for g in _poligonos(poligono_visto(j)):
                ax.add_patch(MplPolygon(np.asarray(g.exterior.coords), fc=cor, alpha=0.05, ec=cor, lw=0.8))
        else:
            tp = m["tipos"][t]
            ax.add_patch(Wedge((px, py), tp["alcance"], th - tp["fov"] / 2, th + tp["fov"] / 2,
                               fc=cor, alpha=0.05, ec=cor, lw=0.8))
        k = ja_no_ponto.get(l, 0)
        ja_no_ponto[l] = k + 1
        ax.plot(px, py, "o", ms=8 + 5 * (n_no_ponto[l] - 1 - k), color=cor, mec="white", mew=1.5, zorder=5 + k,
                label=f"{nome_tipo(m, t)} ({sum(int(dados.tipo_de_j[k]) == t for k in ponto.x)})"
                if t not in tipos_usados else None)
        tipos_usados.add(t)
    fixas = m.get("cameras_fixas", [])
    for k, cf in enumerate(fixas):
        (px, py), th, tp = cf["ponto"], cf["theta"], m["tipos"][cf["tipo"]]
        if poligonos_fixos is not None:
            for g in _poligonos(poligonos_fixos[k]):
                ax.add_patch(MplPolygon(np.asarray(g.exterior.coords), fc=TEXTO, alpha=0.05, ec=TEXTO, lw=0.8))
        else:
            ax.add_patch(Wedge((px, py), tp["alcance"], th - tp["fov"] / 2, th + tp["fov"] / 2,
                               fc=TEXTO, alpha=0.05, ec=TEXTO, lw=0.8))
        ax.plot(px, py, "*", ms=12, color=TEXTO, mec="white", mew=1.0, zorder=6,
                label="Câmera fixa" if k == 0 else None)
    ax.add_patch(Rectangle((0, 0), 0, 0, fc=COR_COBERTO, label="Quadrado coberto"))
    ax.add_patch(Rectangle((0, 0), 0, 0, fc="white", ec=TEXTO2, lw=0.5, label="Não coberto"))
    if not so_fixas:
        ax.add_patch(Rectangle((0, 0), 0, 0, fc=COR_NAO_COBRIVEL, label="Não cobrível"))
    ax.set_aspect("equal")
    # limites incluem as câmeras (posições na parede/quina ficam inteiras dentro da figura)
    pos_cam = [m["posicoes"][int(dados.pos_de_j[j])] for j in ponto.x] + [cf["ponto"] for cf in fixas]
    xs = np.r_[centros[:, 0], [q[0] for q in pos_cam]]
    ys = np.r_[centros[:, 1], [q[1] for q in pos_cam]]
    ax.set_xlim(xs.min() - h, xs.max() + h)
    ax.set_ylim(ys.min() - h, ys.max() + h)
    ax.grid(False)
    ax.legend(frameon=False, fontsize=8, loc="upper left", bbox_to_anchor=(1.0, 1.0), labelcolor=TEXTO2)
    sufixo = f" + {len(fixas)} fixas" if fixas else ""
    ax.set_title(f"{titulo}\ncusto {_custo_txt(dados, ponto.f2)} · cobertura {ponto.f1*100:.1f}% · "
                 f"{ponto.n_cameras} câmera{'s' if ponto.n_cameras != 1 else ''}{sufixo}".strip(), fontsize=10, color=TEXTO, loc="left")
    return _salvar(fig, caminho)


def grafico_mapa_geo(dados: DadosCobertura, geo, ponto: PontoFronteira, titulo: str = "", caminho=None):
    """grafico_mapa com a geometria de preprocessamento.preprocessar (geo; None para dados sem geometria)."""
    return grafico_mapa(dados, ponto, titulo=titulo, caminho=caminho, planta=getattr(geo, "P", None),
                        poligono_visto=getattr(geo, "poligono_visto", None),
                        poligonos_fixos=getattr(geo, "poligonos_fixos", None))


def grafico_tempos(fr: Fronteira, titulo: str = "", caminho=None):
    """Tempo de P(B) e Q(f̂) por iteração (barras empilhadas)."""
    pts = [p for p in fr.pontos if p.status_P != "-"]
    it = np.arange(len(pts))
    tp = np.array([p.tempo_P_s for p in pts])
    tq = np.array([p.tempo_Q_s for p in pts])
    fig, ax = plt.subplots(figsize=(6.4, 3.4))
    kw = dict(width=0.8, edgecolor="white", linewidth=1)
    ax.bar(it, tp, color=LARANJA, label="P(B) (B&B)", **kw)
    ax.bar(it, tq, bottom=tp, color=VIOLETA, label="Q(f̂)", **kw)
    ax.set_xlabel("Iteração do ε-restrito (orçamento decrescente)")
    ax.set_ylabel("Tempo (s)")
    ax.legend(frameon=False, fontsize=8, labelcolor=TEXTO2)
    ax.set_title(f"{titulo}\nTempo total {fr.tempo_total_s:.1f} s".strip(), fontsize=10,
                 color=TEXTO, loc="left")
    return _salvar(fig, caminho)
