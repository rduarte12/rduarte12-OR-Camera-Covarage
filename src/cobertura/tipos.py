"""Estruturas de dados compartilhadas entre as etapas do pipeline.

`DadosCobertura` é o contrato entre o pré-processamento geométrico e o modelo.
Nada do modelo, do ε-restrito ou do
pós-processamento depende de geometria: só deste objeto.
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import scipy.sparse as sp


@dataclass
class DadosCobertura:
    """Dados do modelo após o pré-processamento e as reduções.

    Atributos
    ---------
    abar : csr_matrix (|G| x |J|), valores 0/1
        ā_gj: 1 se a configuração j vê o quadrado g inteiro.
    w : (|G|,) float
        w_g: área livre do quadrado (ou soma, se quadrados idênticos foram agregados).
    W : float
        Área livre total da planta, INCLUINDO quadrados não cobríveis removidos.
    custo : (|J|,) int
        c_j = K_{t(j)}.
    pos_de_j, regiao_de_j, tipo_de_j : (|J|,) int
        l(j), r(j), t(j).
    kappa : (|L|,) int
        κ_l: máximo de câmeras por posição (R2).
    theta_de_j : (|J|,) float
        Direção θ (graus) de cada configuração, para rastreio e mapas.
    meta : dict
        h, Δθ, seed, origem, hash da instância, mapeamentos de agregação etc.
    w_fixo : float Área dos quadrados cobertos pelas câmeras fixas. Esses quadrados saem do
        modelo (como os não cobríveis), mas contam como cobertos: f₁ = (w_fixo + Σ w_g y_g)/W.
    custo_fixo : int Custo total das câmeras fixas (>= 0), constante em f₂ = custo_fixo + Σ c_j x_j.
        O orçamento B do P(B) é o TOTAL: R3 fica Σ c_j x_j <= B - custo_fixo.
    """

    abar: sp.csr_matrix
    w: np.ndarray
    W: float
    custo: np.ndarray
    pos_de_j: np.ndarray
    regiao_de_j: np.ndarray
    tipo_de_j: np.ndarray
    kappa: np.ndarray
    theta_de_j: np.ndarray | None = None
    meta: dict[str, Any] = field(default_factory=dict)
    w_fixo: float = 0.0
    custo_fixo: int = 0

    def __post_init__(self) -> None:
        self.abar = sp.csr_matrix(self.abar, dtype=np.int8)
        self.abar.eliminate_zeros()
        self.w = np.asarray(self.w, dtype=float)
        self.custo = np.asarray(self.custo, dtype=np.int64)
        self.pos_de_j = np.asarray(self.pos_de_j, dtype=np.int64)
        self.regiao_de_j = np.asarray(self.regiao_de_j, dtype=np.int64)
        self.tipo_de_j = np.asarray(self.tipo_de_j, dtype=np.int64)
        self.kappa = np.asarray(self.kappa, dtype=np.int64)
        self.w_fixo = float(self.w_fixo)
        self.custo_fixo = int(self.custo_fixo)
        if self.theta_de_j is None:
            self.theta_de_j = np.full(self.n_configs, np.nan)
        self.validar()

    # ------------------------------------------------------------------ tamanhos
    @property
    def n_quadrados(self) -> int:
        return self.abar.shape[0]

    @property
    def n_configs(self) -> int:
        return self.abar.shape[1]

    @property
    def n_posicoes(self) -> int:
        return len(self.kappa)

    # ------------------------------------------------------------------ checagens
    def validar(self) -> None:
        G, J = self.abar.shape
        assert self.w.shape == (G,), "w deve ter |G| entradas"
        for nome in ("custo", "pos_de_j", "regiao_de_j", "tipo_de_j", "theta_de_j"):
            assert getattr(self, nome).shape == (J,), f"{nome} deve ter |J| entradas"
        assert np.all(self.w > 0), "w_g > 0 para todo g"
        assert self.w_fixo >= 0 and self.custo_fixo >= 0, "w_fixo e custo_fixo >= 0"
        assert self.W >= self.w.sum() + self.w_fixo - 1e-9, \
            "W deve ser >= soma de w + w_fixo (inclui não cobríveis)"
        assert np.all(self.custo > 0), "custos inteiros positivos"
        assert np.all((self.pos_de_j >= 0) & (self.pos_de_j < len(self.kappa)))
        assert np.all(self.regiao_de_j >= 0)
        if self.abar.nnz:
            assert set(np.unique(self.abar.data)) <= {1}, "ā deve ser binária"

    def hash(self) -> str:
        """SHA-256 (16 hex) do conteúdo numérico; identifica os dados nos resultados."""
        h = hashlib.sha256()
        a = self.abar.tocsr()
        a.sort_indices()
        for arr in (a.indptr, a.indices, self.w, np.array([self.W]), self.custo,
                    self.pos_de_j, self.regiao_de_j, self.kappa):
            h.update(np.ascontiguousarray(arr).tobytes())
        if self.tem_fixas:  # sem fixas, o hash não muda
            h.update(np.array([self.w_fixo]).tobytes())
            h.update(np.array([self.custo_fixo], dtype=np.int64).tobytes())
        return h.hexdigest()[:16]

    @property
    def tem_fixas(self) -> bool:
        return self.w_fixo != 0.0 or self.custo_fixo != 0

    @property
    def f1_base(self) -> float:
        """f₁ com só as câmeras fixas (x = 0): menor cobertura da fronteira."""
        return self.w_fixo / self.W

    def f1_de_x(self, x: np.ndarray) -> float:
        """Cobertura oficial f₁(x), calculada exatamente a partir de x."""
        x = np.asarray(x).round().astype(np.int64)
        coberto = (self.abar @ x) > 0
        return float((self.w_fixo + self.w[coberto].sum()) / self.W)

    def f2_de_x(self, x: np.ndarray) -> int:
        """Custo total f₂(x), incluindo as câmeras fixas."""
        x = np.asarray(x).round().astype(np.int64)
        return self.custo_fixo + int(self.custo @ x)


@dataclass
class ConfigSolver:
    """Parâmetros do solver."""

    gap_relativo: float = 1e-6      # mip_gap do GLPK
    limite_tempo_s: float = 600.0   # por P(B) ou Q
    verbose: bool = False


@dataclass
class ResultadoSolver:
    """Saída de uma chamada ao solver."""

    status: str                     # "otimo" | "limite_tempo" | "inviavel" | outro
    objetivo: float | None
    x: np.ndarray | None            # valores das variáveis x_j (comprimento |J|)
    y: np.ndarray | None            # valores de y_g (comprimento |G|)
    tempo_s: float


@dataclass
class PontoFronteira:
    """Um ponto não dominado e o registro de P(B) e Q(f̂)."""

    iteracao: int
    B: float                        # orçamento usado em P(B) (inf na 1ª iteração)
    f1: float                       # cobertura oficial de x* (recalculada de x)
    f2: int                         # custo de x*
    x: np.ndarray                   # índices j com x_j = 1
    z_P: float                      # z*(B) devolvido pelo B&B de P(B)
    status_P: str
    status_Q: str
    tempo_P_s: float
    tempo_Q_s: float

    @property
    def n_cameras(self) -> int:
        return int(len(self.x))
