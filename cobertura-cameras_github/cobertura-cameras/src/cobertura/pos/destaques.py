"""Soluções destacadas da fronteira.

- maior cobertura: maior f₁; empate -> menor custo.
- menor orçamento: menor custo com f₁ > 0.
- cobertura_alfa (cobertura quase total): menor custo com f₁ >= α·F (F = cobertura máxima;
  α = ALFA_C = 0,99 por padrão; --alfa-c 1 dá o mesmo ponto que "maior cobertura"). É o custo
  mínimo provado se a fronteira for exata ou se Q(α·F) tiver sido resolvido (modo balanceada);
  nos outros modos é limite superior.
- balanceada (na literatura, "joelho"/knee point; critério de Kneedle, Satopää et al. 2011):
  com o ponto base (c₀, f₀) (só as câmeras fixas; (0, 0) sem fixas) e a referência
  (C_α, f_α) = cobertura_alfa, maximiza
      g(c, f) = (f - f₀)/(f_α - f₀) - (c - c₀)/(C_α - c₀),
  a distância acima da reta entre os dois pontos em eixos normalizados (invariante à unidade de
  custo). A referência é a cobertura quase total, e não a máxima, porque os últimos pontos
  percentuais costumam ser muito caros e deslocariam a escala. No exemplo de brinquedo ela
  escolhe (3; 4). Se nenhum ponto ficar acima da reta, a balanceada é None.
- Destaques ignoram o ponto base (status "-").
"""
from __future__ import annotations

from dataclasses import dataclass

from ..tipos import PontoFronteira

ALFA_C = 0.99
TOL_F = 1e-9


def ponto_base(pontos: list[PontoFronteira]) -> tuple[float, float]:
    """(c₀, f₀): ponto base (status "-", sem câmeras escolhidas: só as fixas); (0, 0) se não
    estiver na lista."""
    base = [p for p in pontos if p.status_P == "-"]
    if not base:
        return 0, 0.0
    b = min(base, key=lambda p: (p.f2, -p.f1))
    return b.f2, b.f1


def ponto_referencia(pontos: list[PontoFronteira], alfa_C: float = ALFA_C) -> PontoFronteira | None:
    """Ponto mais barato com f₁ >= α·F (empate de custo -> maior f₁)."""
    pos = [p for p in pontos if p.status_P != "-" and p.f1 > 0]
    if not pos:
        return None
    F = max(p.f1 for p in pos)
    return min((p for p in pos if p.f1 >= alfa_C * F - TOL_F), key=lambda p: (p.f2, -p.f1))


@dataclass
class Destaques:
    maior_cobertura: PontoFronteira | None
    menor_orcamento: PontoFronteira | None
    balanceada: PontoFronteira | None
    distancia_balanceada: float | None   # f̃ - c̃ da solução balanceada
    cobertura_alfa: PontoFronteira | None = None   # menor custo com f₁ >= α·F (= referência)
    alfa_C: float = ALFA_C

    def como_dict(self) -> dict[str, PontoFronteira | None]:
        """Ordem de exibição: do mais caro ao mais barato (um ponto pode ter mais de um papel)."""
        return {"maior_cobertura": self.maior_cobertura, "cobertura_alfa": self.cobertura_alfa,
                "balanceada": self.balanceada, "menor_orcamento": self.menor_orcamento}

    def rotulos(self, p: PontoFronteira) -> list[str]:
        """Todos os papéis do ponto p (comparação por identidade)."""
        return [k for k, q in self.como_dict().items() if q is p]


def destacar(pontos: list[PontoFronteira], alfa_C: float = ALFA_C) -> Destaques:
    c0, f0 = ponto_base(pontos)
    pos = [p for p in pontos if p.status_P != "-" and p.f1 > 0]
    if not pos:
        return Destaques(None, None, None, None, None, alfa_C)
    maior = max(pos, key=lambda p: (p.f1, -p.f2))
    menor = min(pos, key=lambda p: (p.f2, -p.f1))
    ref = ponto_referencia(pos, alfa_C)
    C, F = ref.f2, ref.f1
    melhor, dist = None, 0.0
    for p in pos:
        d = (p.f1 - f0) / (F - f0) - (p.f2 - c0) / (C - c0)
        if d > dist + 1e-12:
            melhor, dist = p, d
    return Destaques(maior, menor, melhor, dist if melhor else None, ref, alfa_C)
