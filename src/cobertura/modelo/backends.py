"""Chamada ao GLPK (biblioteca swiglpk, que traz o GLPK embutido; não precisa do glpsol)."""
from __future__ import annotations

import time

import numpy as np
import scipy.sparse as sp

from ..tipos import ConfigSolver, ResultadoSolver
from .matrizes import ProblemaPLI


def resolver(prob: ProblemaPLI, cfg: ConfigSolver, n_x: int) -> ResultadoSolver:
    """Resolve `prob`; `n_x` = número de colunas x (as demais são y)."""
    res = _resolver_glpk(prob, cfg, n_x)
    if prob.offset and res.objetivo is not None:  # constante das câmeras fixas, somada fora do solver
        res.objetivo += prob.offset
    return res


# --------------------------------------------------------------------------- GLPK
def _carregar_glpk(g, prob: ProblemaPLI):
    """Cria o glp_prob de `prob`: matriz esparsa carregada de uma vez (glp_load_matrix).

    Atenção: o GLPK aborta o processo (abort() em C) em entrada inválida, por exemplo índice
    repetido na matriz ou glp_add_rows(0). Por isso a matriz é normalizada (sum_duplicates,
    eliminate_zeros) e linhas/colunas só são adicionadas quando existem."""
    lp = g.glp_create_prob()
    g.glp_set_obj_dir(lp, g.GLP_MAX if prob.maximizar else g.GLP_MIN)
    m, n = prob.n_row, prob.n_col
    if m:
        g.glp_add_rows(lp, m)
    if n:
        g.glp_add_cols(lp, n)

    def tipo(lo: float, up: float):
        if np.isinf(lo) and np.isinf(up):
            return g.GLP_FR, 0.0, 0.0
        if np.isinf(up):
            return g.GLP_LO, float(lo), 0.0
        if np.isinf(lo):
            return g.GLP_UP, 0.0, float(up)
        if lo == up:
            return g.GLP_FX, float(lo), float(up)
        return g.GLP_DB, float(lo), float(up)

    for i in range(m):
        g.glp_set_row_bnds(lp, i + 1, *tipo(prob.row_lo[i], prob.row_up[i]))
    for j in range(n):
        g.glp_set_col_bnds(lp, j + 1, *tipo(prob.col_lo[j], prob.col_up[j]))
        if prob.c[j]:
            g.glp_set_obj_coef(lp, j + 1, float(prob.c[j]))
        if prob.inteira[j]:
            g.glp_set_col_kind(lp, j + 1, g.GLP_IV)

    A = sp.coo_matrix(prob.A.tocsc(copy=True))
    A.sum_duplicates()
    A.eliminate_zeros()
    nnz = A.nnz
    if nnz:
        ia, ja, ar = g.intArray(nnz + 1), g.intArray(nnz + 1), g.doubleArray(nnz + 1)
        for k, (i, j, a) in enumerate(zip(A.row.tolist(), A.col.tolist(), A.data.tolist()), start=1):
            ia[k], ja[k], ar[k] = i + 1, j + 1, a   # GLPK indexa a partir de 1
        g.glp_load_matrix(lp, nnz, ia, ja, ar)
    return lp


def _resolver_glpk(prob: ProblemaPLI, cfg: ConfigSolver, n_x: int) -> ResultadoSolver:
    """glp_intopt com presolve ligado, mip_gap = cfg.gap_relativo e tm_lim = cfg.limite_tempo_s.

    O presolve simplifica o modelo antes do branch-and-bound (remove linhas redundantes, fixa
    variáveis e aperta limites). O GLPK é sequencial e determinístico.
    """
    import swiglpk as g

    msg = g.GLP_MSG_ALL if cfg.verbose else g.GLP_MSG_OFF
    g.glp_term_out(g.GLP_ON if cfg.verbose else g.GLP_OFF)
    lp = _carregar_glpk(g, prob)
    n = prob.n_col
    try:
        t0 = time.perf_counter()
        parm = g.glp_iocp()
        g.glp_init_iocp(parm)
        parm.presolve = g.GLP_ON
        parm.mip_gap = float(cfg.gap_relativo)
        parm.tm_lim = int(min(cfg.limite_tempo_s * 1000, 2**31 - 1))
        parm.msg_lev = msg
        ret = g.glp_intopt(lp, parm)
        tempo = time.perf_counter() - t0
        st = g.glp_mip_status(lp)
        if ret in (0, g.GLP_EMIPGAP) and st in (g.GLP_OPT, g.GLP_FEAS):
            status = "otimo"          # 0: B&B completo; EMIPGAP: parou com gap <= mip_gap
        elif ret == g.GLP_ETMLIM:
            status = "limite_tempo"
        elif ret == g.GLP_ENOPFS or st == g.GLP_NOFEAS:
            status = "inviavel"
        else:
            status = f"glpk_ret{ret}_status{st}"
        tem_sol = st in (g.GLP_OPT, g.GLP_FEAS)
        obj = g.glp_mip_obj_val(lp) if tem_sol else None
        v = np.array([g.glp_mip_col_val(lp, j + 1) for j in range(n)]) if tem_sol else None
    finally:
        g.glp_delete_prob(lp)
    return ResultadoSolver(
        status=status,
        objetivo=float(obj) if obj is not None else None,
        x=v[:n_x] if v is not None else None,
        y=v[n_x:] if v is not None else None,
        tempo_s=tempo,
    )
