/* Editor de plantas — nucleo/snap.js
 * Encaixe em vértice/aresta/ortogonal/grade.
 * PURO: sem DOM. Dependências: tipos, geometria, fronteira.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./tipos.js'), require('./geometria.js'), require('./fronteira.js'));
  else { const E = (globalThis.Editor = globalThis.Editor || {}); E.snap = fabrica(E.tipos, E.geometria, E.fronteira); }
})(function (tipos, geometria, fronteira) {
  'use strict';

  /** snap(doc, ponto, opcoes: {raio_m, alvos: string[], origem?: Ponto, passo_grade_m?: number, elementos?: string[]})
   *   -> ResultadoSnap   prioridade vértice > aresta > ortogonal > grade.
   *  vertice/aresta: só anéis (contorno e obstáculos poligonais), filtrados por `elementos` se dado; o mais
   *  próximo dentro de raio_m (empate: ordem dos elementos). O ponto de aresta é recalculado por pontoEmS(s), logo
   *  fica exatamente sobre a fronteira. ortogonal: alinha x ou y com `origem` (o eixo de menor desvio, <= raio_m).
   *  grade: múltiplo de passo_grade_m mais próximo (sempre, se pedido), quantizado a 1 mm. */
  /** Distância ao longo da aresta, a partir do vértice inicial, arredondada a tipos.QUANT (1 mm).
   *  O ponto continua exatamente sobre a aresta (é recalculado por pontoEmS), e trechos ficam com comprimentos limpos. */
  function _quantizarNaAresta(a, k, s) {
    const N = Math.round(1 / tipos.QUANT);
    let u = s - a.s[k];
    if (u < 0) u += a.perimetro;
    u = Math.min(Math.max(Math.round(u * N) / N, 0), a.comp[k]);
    const r = a.s[k] + u;
    return r >= a.perimetro ? r - a.perimetro : r;
  }

  function snap(doc, ponto, opcoes) {
    const o = opcoes || {};
    const raio = o.raio_m > 0 ? o.raio_m : 0;
    const alvos = o.alvos || ['vertice', 'aresta', 'grade', 'ortogonal'];
    const filtro = Array.isArray(o.elementos) ? new Set(o.elementos) : null;
    const an = [...fronteira.aneis(doc).values()].filter((a) => !filtro || filtro.has(a.id));

    if (alvos.includes('vertice')) {
      let m = null;
      for (const a of an)
        a.vertices.forEach((v, i) => {
          const d = geometria.dist(ponto, v);
          if (d <= raio && (!m || d < m.d)) m = { d, r: { ponto: [v[0], v[1]], tipo: 'vertice', elemento: a.id, indice: i, s: a.s[i] } };
        });
      if (m) return m.r;
    }
    if (alvos.includes('aresta')) {
      let m = null;
      for (const a of an) {
        const ab = fronteira.abscissa(a, ponto);
        if (ab && ab.distancia <= raio && (!m || ab.distancia < m.d)) {
          const s = _quantizarNaAresta(a, ab.aresta, ab.s);
          m = { d: ab.distancia, r: { ponto: fronteira.pontoEmS(a, s), tipo: 'aresta', elemento: a.id, indice: ab.aresta, s } };
        }
      }
      if (m) return m.r;
    }
    if (alvos.includes('ortogonal') && o.origem) {
      const dx = Math.abs(ponto[0] - o.origem[0]), dy = Math.abs(ponto[1] - o.origem[1]);
      if (Math.min(dx, dy) <= raio)
        return { ponto: dx <= dy ? [o.origem[0], ponto[1]] : [ponto[0], o.origem[1]], tipo: 'ortogonal' };
    }
    if (alvos.includes('grade') && o.passo_grade_m > 0) {
      const g = o.passo_grade_m;
      return { ponto: geometria.quantizar([Math.round(ponto[0] / g) * g, Math.round(ponto[1] / g) * g]), tipo: 'grade' };
    }
    return { ponto: [ponto[0], ponto[1]], tipo: 'nenhum' };
  }

  /** trechoNaFronteira(doc, a: ResultadoSnap, b: ResultadoSnap, inverter = false) -> Suporte|null
   *  a e b (vertice/aresta) no mesmo elemento; sentido mais curto (empate: +1); inverter troca.
   *  a e b na mesma abscissa -> anel inteiro (fechada) a partir de a. */
  function trechoNaFronteira(doc, a, b, inverter = false) {
    if (!a || !b || a.elemento == null || a.elemento !== b.elemento || a.s == null || b.s == null) return null;
    const an = fronteira.aneis(doc).get(a.elemento);
    if (!an || !(an.perimetro > 0)) return null;
    const p = an.perimetro;
    let mais = (b.s - a.s) % p; if (mais < 0) mais += p;
    if (mais === 0 || mais === p) return { elemento: a.elemento, s_ini: a.s, s_fim: a.s, sentido: inverter ? -1 : 1, fechada: true };
    let sentido = mais <= p - mais ? 1 : -1;
    if (inverter) sentido = -sentido;
    return { elemento: a.elemento, s_ini: a.s, s_fim: b.s, sentido, fechada: false };
  }

  return { snap, trechoNaFronteira };
});
