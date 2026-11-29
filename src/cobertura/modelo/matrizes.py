"""Montagem do modelo como matriz esparsa.

Ordem das colunas: [x_0, ..., x_{|J|-1}, y_0, ..., y_{|G|-1}].
Ordem das linhas (blocos):
    R1  |G| linhas   y_g - Σ_j ā_gj x_j <= 0
    R2  |L| linhas   Σ_{j∈J_l} x_j <= κ_l
    R3  1 linha      Σ_j c_j x_j <= B            (B = +inf desativa)
    RQ  1 linha      Σ_g w_g y_g >= W (f̂ - tol)  (só em Q(f̂, B); -inf desativa)
x binária (0 <= x <= 1 explícito) e 0 <= y <= 1 são limites de coluna.

Câmeras fixas: entram só como constantes (DadosCobertura.w_fixo, custo_fixo):
    R3  Σ_j c_j x_j <= B - custo_fixo            (B continua sendo o orçamento TOTAL)
    RQ  Σ_g w_g y_g >= W (f̂ - tol) - w_fixo     (f̂ é a cobertura TOTAL)
    objetivos com constante (ProblemaPLI.offset): f₁ = w_fixo/W + ..., f₂ = custo_fixo + ...
Sem fixas, w_fixo = custo_fixo = 0.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import scipy.sparse as sp

from ..tipos import DadosCobertura

INF = float("inf")
TOL_Q = 1e-6  # tolerância de f₁ >= f̂ - 1e-6 em Q(f̂)


@dataclass
class ProblemaPLI:
    """PLI genérico: otimizar c^T v s.a. row_lo <= A v <= row_up, col_lo <= v <= col_up."""

    c: np.ndarray
    A: sp.csc_matrix
    row_lo: np.ndarray
    row_up: np.ndarray
    col_lo: np.ndarray
    col_up: np.ndarray
    inteira: np.ndarray            # bool por coluna
    maximizar: bool
    nomes_blocos: dict[str, slice] = field(default_factory=dict)
    offset: float = 0.0            # constante do objetivo; somada a objetivo e limite_dual

    @property
    def n_col(self) -> int:
        return self.A.shape[1]

    @property
    def n_row(self) -> int:
        return self.A.shape[0]


class ModeloCobertura:
    """Monta a matriz de restrições uma única vez e gera P(B) e Q(f̂, B)."""

    def __init__(self, dados: DadosCobertura):
        self.dados = dados
        G, J = dados.n_quadrados, dados.n_configs
        L = dados.n_posicoes
        self.G, self.J, self.L = G, J, L

        # R1: [-ā | I]
        r1 = sp.hstack([-dados.abar.astype(float), sp.identity(G, format="csr")], format="csr")
        # R2: incidência posição x configuração
        r2_x = sp.csr_matrix((np.ones(J), (dados.pos_de_j, np.arange(J))), shape=(L, J))
        zeros_L = sp.csr_matrix((L, G))
        # R3: orçamento
        r3 = sp.hstack([sp.csr_matrix(dados.custo.astype(float)), sp.csr_matrix((1, G))])
        rq = sp.hstack([sp.csr_matrix((1, J)), sp.csr_matrix(dados.w)])
        self.A = sp.vstack([r1, sp.hstack([r2_x, zeros_L]), r3, rq], format="csc")
        self.A.eliminate_zeros()

        self.blocos = {
            "R1": slice(0, G),
            "R2": slice(G, G + L),
            "R3": slice(G + L, G + L + 1),
            "RQ": slice(G + L + 1, G + L + 2),
        }
        n_row = self.A.shape[0]
        self._row_lo = np.full(n_row, -INF)
        self._row_up = np.zeros(n_row)
        self._row_up[self.blocos["R2"]] = dados.kappa
        self._row_up[self.blocos["R3"]] = INF
        self._row_up[self.blocos["RQ"]] = INF

        self._col_lo = np.zeros(J + G)
        self._col_up = np.ones(J + G)
        self._inteira = np.r_[np.ones(J, dtype=bool), np.zeros(G, dtype=bool)]

    # ------------------------------------------------------------------ objetivos
    def _c_cobertura(self) -> np.ndarray:
        """f₁ = (1/W) Σ w_g y_g (O1)."""
        return np.r_[np.zeros(self.J), self.dados.w / self.dados.W]

    def _c_custo(self) -> np.ndarray:
        """f₂ = Σ c_j x_j (O2)."""
        return np.r_[self.dados.custo.astype(float), np.zeros(self.G)]

    # ------------------------------------------------------------------ problemas
    def problema_P(self, B: float = INF) -> ProblemaPLI:
        """P(B): max f₁ s.a. R1–R3."""
        row_up = self._row_up.copy()
        row_up[self.blocos["R3"]] = B - self.dados.custo_fixo
        return ProblemaPLI(self._c_cobertura(), self.A, self._row_lo.copy(), row_up,
                           self._col_lo, self._col_up, self._inteira, True, self.blocos,
                           offset=self.dados.f1_base)

    def problema_Q(self, f_hat: float, B: float = INF) -> ProblemaPLI:
        """Q(f̂, B): min f₂ s.a. R1–R3 e f₁ >= f̂ - 1e-6.

        A R3 (orçamento B do P(B) que gerou f̂) é redundante no ótimo, mas limita a busca e
        garante custo <= B quando o solver para por limite de tempo.
        """
        row_up = self._row_up.copy()
        row_up[self.blocos["R3"]] = B - self.dados.custo_fixo
        row_lo = self._row_lo.copy()
        row_lo[self.blocos["RQ"]] = self.dados.W * (f_hat - TOL_Q) - self.dados.w_fixo
        return ProblemaPLI(self._c_custo(), self.A, row_lo, row_up,
                           self._col_lo, self._col_up, self._inteira, False, self.blocos,
                           offset=float(self.dados.custo_fixo))

    def resumo_tamanho(self) -> dict[str, int]:
        """Tamanho do modelo."""
        return {
            "binarias": self.J,
            "continuas": self.G,
            "restricoes_R1_R2_R3": self.G + self.L + 1,
            "nnz_R1": int(self.dados.abar.nnz),
        }
