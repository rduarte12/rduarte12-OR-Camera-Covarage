"""Calcula a fronteira custo × cobertura e grava CSV, metadados e figuras.

Exemplos:
    python scripts/rodar_fronteira.py --instancia instancias/sala.json
    python scripts/rodar_fronteira.py --instancia instancias/rua.json --modo balanceada --processos 3
    python scripts/rodar_fronteira.py --brinquedo
Saída: resultados/<nome>/<AAAAMMDD-HHMMSS>_<hash dos dados>/
"""
from __future__ import annotations

import argparse
import datetime as dt
import logging
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ / "src"))

from cobertura.config import carregar_config_solver  # noqa: E402
from cobertura.epsilon import fronteira_epsilon  # noqa: E402
from cobertura.pos import graficos  # noqa: E402
from cobertura.pos.destaques import destacar  # noqa: E402
from cobertura.pos.exportar import exportar  # noqa: E402
from cobertura.pos.metricas import f1_vis  # noqa: E402
from cobertura.sintetico import dados_brinquedo  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--instancia", type=Path, help="arquivo JSON da instância")
    src.add_argument("--brinquedo", action="store_true",
                     help="exemplo pequeno (6 quadrados, 3 câmeras) usado para ilustrar o método")
    ap.add_argument("--modo", choices=["exato", "grade", "balanceada"], default="exato",
                    help="estratégia de escolha dos orçamentos (padrão: exato)")
    ap.add_argument("--processos", type=int, default=None,
                    help="balanceada: número de orçamentos resolvidos em paralelo")
    ap.add_argument("--limite-tempo", type=float, default=None,
                    help="segundos por subproblema P(B) ou Q (padrão: configs/solver.yaml)")
    ap.add_argument("--alfa-c", type=float, default=0.99,
                    help="cobertura quase total: ponto mais barato com cobertura >= alfa vezes a máxima")
    ap.add_argument("--n-grade", type=int, default=20, help="grade: número de orçamentos")
    ap.add_argument("--saida", type=Path, default=RAIZ / "resultados", help="pasta de saída")
    a = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

    geo = None
    if a.brinquedo:
        nome, dados, perfil = "brinquedo", dados_brinquedo(), "padrao"
    else:
        from cobertura.preprocessamento import preprocessar
        geo = preprocessar(a.instancia)
        nome, dados, perfil = a.instancia.stem, geo.dados, geo.perfil_solver

    cfg = carregar_config_solver(perfil, limite_tempo_s=a.limite_tempo)
    fr = fronteira_epsilon(dados, cfg, modo=a.modo, n_grade=a.n_grade,
                           processos=a.processos, alfa_C=a.alfa_c)
    dest = destacar(fr.pontos, fr.alfa_C)

    pasta = a.saida / nome / f"{dt.datetime.now():%Y%m%d-%H%M%S}_{dados.hash()}"
    vis = {}
    if geo is not None:
        vis = {p.iteracao: f1_vis(p.x, geo.poligono_visto, geo.P, dados.W, geo.poligonos_fixos)
               for p in fr.pontos}
    exportar(dados, fr, pasta, f1_vis=vis, extra={"perfil_solver": perfil,
                                                "argv": sys.argv[1:] if argv is None else list(argv)})
    graficos.grafico_fronteira(fr, dest, titulo=nome, caminho=pasta / "fronteira.png")
    graficos.grafico_tempos(fr, titulo=nome, caminho=pasta / "tempos.png")
    if "centros_quadrados" in dados.meta:
        for chave, p in dest.como_dict().items():
            if p is not None:
                rot = graficos.nome_alfa(dest.alfa_C) if chave == "cobertura_alfa" else graficos.ESTILO_DESTAQUE[chave][0]
                graficos.grafico_mapa_geo(dados, geo, p, titulo=f"{nome}: {rot}", caminho=pasta / f"mapa_{chave}.png")
    if dados.tem_fixas and "centros_quadrados" in dados.meta:   # só a instalação existente
        base = min(fr.pontos, key=lambda p: (p.f2, -p.f1))
        graficos.grafico_mapa_geo(dados, geo, base, titulo=f"{nome}: só câmeras fixas", caminho=pasta / "mapa_fixas.png")
    if fr.info:
        print("info:", {k: v for k, v in fr.info.items() if k not in ("historico_C", "rodadas")})
    print(f"{len(fr.pontos)} pontos; P={fr.n_P} Q={fr.n_Q}; exata={fr.exata()}; "
          f"tempo={fr.tempo_total_s:.1f}s -> {pasta}")
    return pasta


if __name__ == "__main__":
    main()
