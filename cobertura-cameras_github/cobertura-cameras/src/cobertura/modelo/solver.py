"""Interface de alto nível do modelo: P(B) e Q(f, B)."""
from __future__ import annotations

from ..tipos import ConfigSolver, ResultadoSolver
from .backends import resolver
from .matrizes import INF, ModeloCobertura


def resolver_P(modelo: ModeloCobertura, B: float, cfg: ConfigSolver) -> ResultadoSolver:
    """P(B): maior cobertura com custo <= B (branch-and-bound do GLPK)."""
    return resolver(modelo.problema_P(B), cfg, modelo.J)


def resolver_Q(modelo: ModeloCobertura, f_hat: float, cfg: ConfigSolver,
               B: float = INF) -> ResultadoSolver:
    """Q(f, B): menor custo com cobertura >= f - 1e-6 e custo <= B (desempate de custo)."""
    return resolver(modelo.problema_Q(f_hat, B), cfg, modelo.J)


__all__ = ["INF", "ModeloCobertura", "resolver_P", "resolver_Q"]
