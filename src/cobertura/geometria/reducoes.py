"""Reduções exatas aplicadas antes do solver. Operam só sobre matrizes.

1. Configurações nulas: remove j com ā_gj = 0 para todo g.
2. Quadrados não cobríveis: remove g com J_g = ∅ (y_g = 0); w_g continua em W.
3. Quadrados idênticos: agrega quadrados com a mesma linha ā_g· em um só, peso Σ w_g.
0. (só com câmeras fixas) Quadrados já cobertos pelas câmeras fixas saem do modelo
   antes de 1-3: y_g = 1 em toda solução; o peso vai para DadosCobertura.w_fixo. Configurações
   que só viam esses quadrados ficam nulas e caem em 1.

Todas preservam o valor ótimo de P(B) e Q(f̂) para todo B (as removidas não alteram
f₁ nem f₂ de nenhuma solução; a agregação soma termos com y iguais no ótimo).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import scipy.sparse as sp


@dataclass
class ResultadoReducao:
    abar: sp.csr_matrix
    w: np.ndarray
    configs_mantidas: np.ndarray       # índices originais de j mantidos
    grupo_de_quadrado: np.ndarray      # g original -> índice agregado; -1 não cobrível; -2 coberto por fixa
    estatisticas: dict[str, int]


def reduzir(abar: sp.spmatrix, w: np.ndarray,
            cobertos_fixas: np.ndarray | None = None) -> ResultadoReducao:
    abar = sp.csr_matrix(abar, dtype=np.int8)
    abar.eliminate_zeros()
    G0, J0 = abar.shape
    n_fixos = 0
    if cobertos_fixas is not None:  # 0. zera as linhas dos quadrados cobertos pelas fixas
        cobertos_fixas = np.asarray(cobertos_fixas, dtype=bool)
        n_fixos = int(cobertos_fixas.sum())
        abar = (sp.diags((~cobertos_fixas).astype(np.int8), dtype=np.int8) @ abar).tocsr()
        abar.eliminate_zeros()

    # 1. configurações nulas
    nnz_col = np.diff(abar.tocsc().indptr)
    cols = np.flatnonzero(nnz_col > 0)
    abar = abar[:, cols].tocsr()

    # 2. quadrados não cobríveis
    nnz_lin = np.diff(abar.indptr)
    linhas = np.flatnonzero(nnz_lin > 0)

    # 3. quadrados idênticos (mesma linha ā_g·), ordem de primeira ocorrência
    chave_para_grupo: dict[bytes, int] = {}
    grupo = np.full(G0, -1, dtype=np.int64)
    abar.sort_indices()
    for g in linhas:
        k = abar.indices[abar.indptr[g]:abar.indptr[g + 1]].tobytes()
        grupo[g] = chave_para_grupo.setdefault(k, len(chave_para_grupo))
    n_grupos = len(chave_para_grupo)
    representante = np.zeros(n_grupos, dtype=np.int64)
    for g in linhas[::-1]:
        representante[grupo[g]] = g
    w_novo = np.bincount(grupo[linhas], weights=np.asarray(w, float)[linhas], minlength=n_grupos)
    abar_novo = abar[representante].tocsr()
    est = {"G_original": G0, "J_original": J0,
           "configs_nulas": J0 - len(cols),
           "quadrados_nao_cobriveis": G0 - len(linhas) - n_fixos,
           "quadrados_apos_agregacao": n_grupos,
           "J_final": len(cols)}
    if cobertos_fixas is not None:
        grupo[cobertos_fixas] = -2
        est["quadrados_cobertos_fixas"] = n_fixos

    return ResultadoReducao(
        abar=abar_novo, w=w_novo, configs_mantidas=cols, grupo_de_quadrado=grupo,
        estatisticas=est,
    )
