/* Editor de plantas — nucleo/fronteira.js
 * Anéis da fronteira e suporte de parede.
 * PURO: sem DOM. Dependências: tipos, geometria.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./tipos.js'), require('./geometria.js'));
  else { const E = (globalThis.Editor = globalThis.Editor || {}); E.fronteira = fabrica(E.tipos, E.geometria); }
})(function (tipos, geometria) {
  'use strict';
  const EPS_S = 1e-12;   // abscissas "iguais" (s igual à de um vértice devolve o vértice exato)

  function _mod(x, p) { let m = x % p; if (m < 0) m += p; return m >= p ? 0 : m; }

  /** anel(elemento) -> {id, vertices: Ponto[], s: number[], perimetro: number}  s[i] = abscissa do vértice i */
  function anel(elemento) {
    const v = elemento.vertices;
    const s = new Array(v.length), comp = new Array(v.length);
    let acc = 0;
    for (let i = 0; i < v.length; i++) { s[i] = acc; comp[i] = geometria.dist(v[i], v[(i + 1) % v.length]); acc += comp[i]; }
    return { id: elemento.id, vertices: v, s, comp, perimetro: acc };
  }

  /** aneis(doc) -> Map<string, Anel>  contorno + obstáculos poligonais */
  function aneis(doc) {
    const m = new Map();
    for (const e of doc.elementos || [])
      if ((e.tipo === 'contorno' || e.tipo === 'obstaculo') && Array.isArray(e.vertices) && e.vertices.length >= 2) m.set(e.id, anel(e));
    return m;
  }

  /** Índice do vértice com abscissa igual a m (tol EPS_S), ou -1. */
  function _vertice(a, m) {
    if (Math.abs(m - a.perimetro) <= EPS_S) return 0;
    for (let i = 0; i < a.s.length; i++) if (Math.abs(m - a.s[i]) <= EPS_S) return i;
    return -1;
  }

  /** pontoEmS(anel, s) -> Ponto  s módulo perímetro; s igual (tol 1e-12) à abscissa de vértice devolve o vértice exato */
  function pontoEmS(a, s) {
    const m = _mod(s, a.perimetro);
    const iv = _vertice(a, m);
    if (iv >= 0) return [a.vertices[iv][0], a.vertices[iv][1]];
    let k = 0;
    while (k + 1 < a.s.length && a.s[k + 1] <= m) k++;
    const p0 = a.vertices[k], p1 = a.vertices[(k + 1) % a.vertices.length];
    const t = (m - a.s[k]) / a.comp[k];
    return [p0[0] + t * (p1[0] - p0[0]), p0[1] + t * (p1[1] - p0[1])];
  }

  /** abscissa(anel, p) -> {s: number, distancia: number, aresta: number}  projeção de p no anel */
  function abscissa(a, p) {
    const n = a.vertices.length;
    let melhor = null;
    for (let k = 0; k < n; k++) {
      if (!(a.comp[k] > 0)) continue;
      const pr = geometria.projetarNoSegmento(p, a.vertices[k], a.vertices[(k + 1) % n]);
      if (!melhor || pr.distancia < melhor.distancia) {
        const s = pr.t === 0 ? a.s[k] : pr.t === 1 ? (k + 1 === n ? 0 : a.s[k + 1]) : a.s[k] + pr.t * a.comp[k];
        melhor = { s: _mod(s, a.perimetro), distancia: pr.distancia, aresta: k };
      }
    }
    return melhor;
  }

  function _anelDe(doc, id) {
    const e = (doc.elementos || []).find((x) => x.id === id);
    if (!e || (e.tipo !== 'contorno' && e.tipo !== 'obstaculo')) throw new Error(`suporte: elemento "${id}" não é contorno nem obstáculo poligonal`);
    return anel(e);
  }

  /** Vértices estritamente entre as abscissas de offset 0 e `comp` no sentido dado, ordenados. */
  function _verticesNoCaminho(a, s0, sentido, comp) {
    const out = [];
    for (let i = 0; i < a.s.length; i++) {
      const d = _mod(sentido * (a.s[i] - s0), a.perimetro);
      if (d > EPS_S && d < comp - EPS_S) out.push({ d, i });
    }
    out.sort((x, y) => x.d - y.d);
    return out.map((o) => [a.vertices[o.i][0], a.vertices[o.i][1]]);
  }

  /** suporteParaPolilinha(doc, suporte: Suporte) -> Ponto[] */
  function suporteParaPolilinha(doc, suporte) {
    const a = _anelDe(doc, suporte.elemento);
    const ini = pontoEmS(a, suporte.s_ini);
    if (suporte.fechada) {
      return [ini].concat(_verticesNoCaminho(a, suporte.s_ini, suporte.sentido, a.perimetro), [[ini[0], ini[1]]]);
    }
    const comp = _mod(suporte.sentido * (suporte.s_fim - suporte.s_ini), a.perimetro);
    return [ini].concat(_verticesNoCaminho(a, suporte.s_ini, suporte.sentido, comp), [pontoEmS(a, suporte.s_fim)]);
  }

  /** Tenta representar `pontos` como trecho do anel `a` (todos a <= tol da fronteira, em ordem, e cada segmento
   *  da polilinha = caminho pelo anel, comparando comprimentos). */
  function _tentar(a, pontos, tol) {
    const n = pontos.length, p = a.perimetro;
    if (!(p > 0)) return null;
    const s = [];
    for (const q of pontos) {
      const ab = abscissa(a, q);
      if (!ab || ab.distancia > tol) return null;
      let si = ab.s;
      for (let i = 0; i < a.vertices.length; i++) if (geometria.dist(q, a.vertices[i]) <= tol) { si = a.s[i]; break; }
      s.push(si);
    }
    const fechada = n >= 3 && pontos[0][0] === pontos[n - 1][0] && pontos[0][1] === pontos[n - 1][1];
    const tolSeg = tol * Math.max(1, p);
    for (const sentido of [1, -1]) {
      let ok = true, ant = 0;
      for (let i = 1; i < n && ok; i++) {
        let o = _mod(sentido * (s[i] - s[0]), p);
        if (fechada && i === n - 1) o = p;
        const seg = geometria.dist(pontos[i - 1], pontos[i]);
        if (o < ant - EPS_S || Math.abs((o - ant) - seg) > tolSeg) ok = false;
        ant = o;
      }
      if (ok && ant > 0) return { elemento: a.id, s_ini: s[0], s_fim: fechada ? s[0] : s[n - 1], sentido, fechada };
    }
    return null;
  }

  /** polilinhaParaSuporte(doc, pontos: Ponto[], tol = tipos.TOL) -> Suporte|null  null se algum ponto fora da
   *  fronteira (ou se a polilinha não seguir a fronteira). Procura no contorno e depois nos obstáculos, na ordem. */
  function polilinhaParaSuporte(doc, pontos, tol = tipos.TOL) {
    if (!Array.isArray(pontos) || pontos.length < 2) return null;
    for (const a of aneis(doc).values()) {
      const r = _tentar(a, pontos, tol);
      if (r) return r;
    }
    return null;
  }

  /** comprimentoSuporte(doc, suporte) -> number */
  function comprimentoSuporte(doc, suporte) {
    const a = _anelDe(doc, suporte.elemento);
    return suporte.fechada ? a.perimetro : _mod(suporte.sentido * (suporte.s_fim - suporte.s_ini), a.perimetro);
  }

  /** reprojetarSuporte(anelAntigo, anelNovo, suporte) -> {suporte: Suporte, aviso: string|null}
   *  Mesmo número de vértices: mesma aresta e mesma fração (vértice continua vértice). Senão: projeção das pontas. */
  function reprojetarSuporte(antigo, novo, suporte) {
    const n = antigo.vertices.length;
    let mapa, aviso = null;
    if (n === novo.vertices.length) {
      mapa = (s) => {
        const m = _mod(s, antigo.perimetro);
        const iv = _vertice(antigo, m);
        if (iv >= 0) return novo.s[iv];
        let k = 0;
        while (k + 1 < n && antigo.s[k + 1] <= m) k++;
        return _mod(novo.s[k] + ((m - antigo.s[k]) / antigo.comp[k]) * novo.comp[k], novo.perimetro);
      };
    } else {
      mapa = (s) => abscissa(novo, pontoEmS(antigo, s)).s;
      aviso = `o elemento "${novo.id}" mudou de número de vértices: trecho recalculado pela projeção das pontas`;
    }
    const s_ini = mapa(suporte.s_ini);
    return { suporte: Object.assign({}, suporte, { elemento: novo.id, s_ini, s_fim: suporte.fechada ? s_ini : mapa(suporte.s_fim) }), aviso };
  }

  return { anel, aneis, pontoEmS, abscissa, suporteParaPolilinha, polilinhaParaSuporte, comprimentoSuporte, reprojetarSuporte };
});
