/* Editor de plantas — nucleo/geometria.js
 * PURO: sem DOM. Dependências: tipos.
 * Distâncias com Math.sqrt(dx·dx + dy·dy) (não Math.hypot), como o GEOS, para reproduzir o Python.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./tipos.js'));
  else { const E = (globalThis.Editor = globalThis.Editor || {}); E.geometria = fabrica(E.tipos); }
})(function (tipos) {
  'use strict';

  /** sub(a: Ponto, b: Ponto) -> Ponto */
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
  /** soma(a, b) -> Ponto */
  function soma(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
  /** escala(a, k) -> Ponto */
  function escala(a, k) { return [a[0] * k, a[1] * k]; }
  /** norma(a) -> number */
  function norma(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1]); }
  /** dist(a, b) -> number */
  function dist(a, b) { const dx = b[0] - a[0], dy = b[1] - a[1]; return Math.sqrt(dx * dx + dy * dy); }

  function _q(x, passo) {
    const v = Math.round(x / passo) * passo;
    // limpa resíduo binário (0.30000000000000004 -> 0.3) sem sair do múltiplo de passo
    const casas = Math.min(15, Math.max(0, Math.ceil(-Math.log10(passo)) + 1));
    const r = Number(v.toFixed(casas));
    return r === 0 ? 0 : r;   // sem -0
  }
  /** quantizar(p: Ponto, passo = tipos.QUANT) -> Ponto  arredonda cada coordenada ao múltiplo de passo */
  function quantizar(p, passo = tipos.QUANT) { return [_q(p[0], passo), _q(p[1], passo)]; }

  /** projetarNoSegmento(p, a, b) -> {ponto: Ponto, t: number, distancia: number}  t ∈ [0, 1] */
  function projetarNoSegmento(p, a, b) {
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const L2 = ex * ex + ey * ey;
    let t = L2 > 0 ? ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / L2 : 0;
    if (!(t > 0)) t = 0; else if (t > 1) t = 1;
    const ponto = t === 0 ? [a[0], a[1]] : t === 1 ? [b[0], b[1]] : [a[0] + t * ex, a[1] + t * ey];
    return { ponto, t, distancia: dist(p, ponto) };
  }
  /** distPontoSegmento(p, a, b) -> number */
  function distPontoSegmento(p, a, b) { return projetarNoSegmento(p, a, b).distancia; }

  /** areaAssinada(v: Ponto[]) -> number  > 0 se anti-horário */
  function areaAssinada(v) {
    let s = 0;
    for (let i = 0, n = v.length; i < n; i++) {
      const a = v[i], b = v[(i + 1) % n];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return s / 2;
  }

  /** pontoNoPoligono(p, v: Ponto[], tol = tipos.TOL) -> "dentro"|"fronteira"|"fora" */
  function pontoNoPoligono(p, v, tol = tipos.TOL) {
    const n = v.length;
    for (let i = 0; i < n; i++) if (distPontoSegmento(p, v[i], v[(i + 1) % n]) <= tol) return 'fronteira';
    let dentro = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = v[i], b = v[j];
      if ((a[1] > p[1]) !== (b[1] > p[1])) {
        const x = a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
        if (p[0] < x) dentro = !dentro;
      }
    }
    return dentro ? 'dentro' : 'fora';
  }

  function _orient(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
  function _naCaixa(a, b, p) {
    return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) &&
           Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
  }
  function _propria(o1, o2, o3, o4) {
    return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
  }
  /** Qualquer contato entre os segmentos fechados [a,b] e [c,d] (inclui toque em ponta). */
  function _tocam(a, b, c, d) {
    const o1 = _orient(a, b, c), o2 = _orient(a, b, d), o3 = _orient(c, d, a), o4 = _orient(c, d, b);
    if (_propria(o1, o2, o3, o4)) return true;
    return (o1 === 0 && _naCaixa(a, b, c)) || (o2 === 0 && _naCaixa(a, b, d)) ||
           (o3 === 0 && _naCaixa(c, d, a)) || (o4 === 0 && _naCaixa(c, d, b));
  }
  /** segmentosCruzam(a, b, c, d) -> boolean  interseção própria ou colinear com sobreposição */
  function segmentosCruzam(a, b, c, d) {
    const o1 = _orient(a, b, c), o2 = _orient(a, b, d), o3 = _orient(c, d, a), o4 = _orient(c, d, b);
    if (_propria(o1, o2, o3, o4)) return true;
    if (o1 === 0 && o2 === 0) {   // colineares: sobreposição de comprimento > 0
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const L2 = ex * ex + ey * ey;
      if (L2 === 0) return false;
      const tc = ((c[0] - a[0]) * ex + (c[1] - a[1]) * ey) / L2, td = ((d[0] - a[0]) * ex + (d[1] - a[1]) * ey) / L2;
      return Math.min(Math.max(tc, td), 1) - Math.max(Math.min(tc, td), 0) > 0;
    }
    return false;
  }

  /** poligonoSimples(v: Ponto[]) -> boolean  sem auto-interseção, >= 3 vértices, área > 0.
   *  Arestas não adjacentes não podem nem se tocar (anel que se toca é inválido no shapely). */
  function poligonoSimples(v) {
    const n = Array.isArray(v) ? v.length : 0;
    if (n < 3) return false;
    for (const p of v) if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false;
    if (!(Math.abs(areaAssinada(v)) > 0)) return false;
    for (let i = 0; i < n; i++) {
      const a = v[i], b = v[(i + 1) % n];
      if (a[0] === b[0] && a[1] === b[1]) return false;
      for (let j = i + 1; j < n; j++) {
        const c = v[j], d = v[(j + 1) % n];
        const adjacente = j === i + 1 || (i === 0 && j === n - 1);
        if (adjacente ? segmentosCruzam(a, b, c, d) : _tocam(a, b, c, d)) return false;
      }
    }
    return true;
  }

  /** circuloParaPoligono(cx, cy, r, quadSegs) -> Ponto[]  IGUAL a shapely Point.buffer(r, quad_segs):
   *  GEOS OffsetSegmentGenerator::createCircle + addDirectedFillet — começa em (cx + r, cy), sentido
   *  horário, anel FECHADO (4·quadSegs + 1 pontos, último = primeiro). */
  function circuloParaPoligono(cx, cy, r, quadSegs = tipos.QUAD_SEGS_CIRCULO) {
    const total = Math.abs(0.0 - 2.0 * Math.PI);
    const nSegs = Math.trunc(total / (Math.PI / 2.0 / quadSegs) + 0.5);
    const inc = total / nSegs;
    const out = [[cx + r, cy]];
    for (let i = 1; i < nSegs; i++) {   // i = 0 repete o 1º ponto (o GEOS o descarta)
      const ang = 0.0 + (-1 * i) * inc;
      out.push([cx + r * Math.cos(ang), cy + r * Math.sin(ang)]);
    }
    out.push([cx + r, cy]);
    return out;
  }

  // ---- região livre P = contorno − ∪ obstáculos -------------------------------------------------------
  function _obstaculos(doc) {
    const out = [];
    for (const e of doc.elementos || []) {
      if (e.tipo === 'obstaculo' && Array.isArray(e.vertices) && e.vertices.length >= 3) out.push(e.vertices);
      else if (e.tipo === 'poste' && e.centro && e.raio > 0) out.push(circuloParaPoligono(e.centro[0], e.centro[1], e.raio).slice(0, -1));
    }
    return out;
  }
  function _contorno(doc) {
    const c = (doc.elementos || []).find((e) => e.tipo === 'contorno');
    return c && Array.isArray(c.vertices) && c.vertices.length >= 3 ? c.vertices : null;
  }

  /** pontoNoFechoP(doc: Documento, p: Ponto, tol = tipos.TOL) -> boolean  p em contorno − ∪ obstáculos
   *  (postes como 128-ágono), fecho com tol (≈ P.buffer(tol).contains(p) do Python). */
  function pontoNoFechoP(doc, p, tol = tipos.TOL) {
    const c = _contorno(doc);
    if (!c || pontoNoPoligono(p, c, tol) === 'fora') return false;
    for (const o of _obstaculos(doc)) if (pontoNoPoligono(p, o, tol) === 'dentro') return false;
    return true;
  }

  function _bbox(v) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of v) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    return [x0, y0, x1, y1];
  }
  function _separadas(a, b) { return a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1]; }
  function _contido(v, c) {   // v inteiro dentro (ou na fronteira) de c, sem arestas que se cruzem
    for (const p of v) if (pontoNoPoligono(p, c, 0) === 'fora') return false;
    for (let i = 0; i < v.length; i++)
      for (let j = 0; j < c.length; j++)
        if (segmentosCruzam(v[i], v[(i + 1) % v.length], c[j], c[(j + 1) % c.length])) return false;
    return true;
  }

  /** Área exata de {dentro do contorno e fora de todos os obstáculos} por faixas verticais: eventos = abscissas
   *  de vértices e de interseções de arestas; numa faixa as arestas não se cruzam, cada trecho é um trapézio
   *  (área = largura × altura no meio). Regra par-ímpar por polígono. */
  function _areaPorFaixas(c, obst) {
    const polis = [c].concat(obst);
    const arestas = [];
    polis.forEach((v, k) => {
      for (let i = 0; i < v.length; i++) {
        const a = v[i], b = v[(i + 1) % v.length];
        if (a[0] !== b[0]) arestas.push(a[0] < b[0] ? { a, b, k } : { a: b, b: a, k });
      }
    });
    const xs = [];
    for (const v of polis) for (const p of v) xs.push(p[0]);
    for (let i = 0; i < arestas.length; i++) {
      const e = arestas[i];
      for (let j = i + 1; j < arestas.length; j++) {
        const f = arestas[j];
        if (f.a[0] >= e.b[0] || e.a[0] >= f.b[0]) continue;
        const r = [e.b[0] - e.a[0], e.b[1] - e.a[1]], s = [f.b[0] - f.a[0], f.b[1] - f.a[1]];
        const den = r[0] * s[1] - r[1] * s[0];
        if (den === 0) continue;
        const qx = f.a[0] - e.a[0], qy = f.a[1] - e.a[1];
        const t = (qx * s[1] - qy * s[0]) / den, u = (qx * r[1] - qy * r[0]) / den;
        if (t > 0 && t < 1 && u > 0 && u < 1) xs.push(e.a[0] + t * r[0]);
      }
    }
    xs.sort((p, q) => p - q);
    let area = 0;
    for (let i = 0; i + 1 < xs.length; i++) {
      const xa = xs[i], xb = xs[i + 1];
      if (!(xb > xa)) continue;
      const xm = (xa + xb) / 2;
      const corte = [];
      for (const e of arestas)
        if (e.a[0] <= xa && e.b[0] >= xb) corte.push({ y: e.a[1] + (xm - e.a[0]) * (e.b[1] - e.a[1]) / (e.b[0] - e.a[0]), k: e.k });
      corte.sort((p, q) => p.y - q.y);
      const dentro = new Array(polis.length).fill(false);
      let nObst = 0;
      for (let j = 0; j + 1 < corte.length; j++) {
        const k = corte[j].k;
        dentro[k] = !dentro[k];
        if (k > 0) nObst += dentro[k] ? 1 : -1;
        if (dentro[0] && nObst === 0) area += (corte[j + 1].y - corte[j].y) * (xb - xa);
      }
    }
    return area;
  }

  /** areaLivre(doc: Documento) -> number  área de P (m²); obstáculos sobrepostos contados uma vez */
  function areaLivre(doc) {
    const c = _contorno(doc);
    if (!c) return 0;
    const obst = _obstaculos(doc);
    // caso comum (exato e rápido): obstáculos com caixas disjuntas e contidos no contorno -> shoelace
    const caixas = obst.map(_bbox);
    let simples = obst.every((o) => _contido(o, c));
    for (let i = 0; simples && i < obst.length; i++)
      for (let j = i + 1; simples && j < obst.length; j++) if (!_separadas(caixas[i], caixas[j])) simples = false;
    if (simples) return obst.reduce((s, o) => s - Math.abs(areaAssinada(o)), Math.abs(areaAssinada(c)));
    return _areaPorFaixas(c, obst);
  }

  return { sub, soma, escala, norma, dist, quantizar, projetarNoSegmento, distPontoSegmento, areaAssinada, pontoNoPoligono, poligonoSimples, segmentosCruzam, circuloParaPoligono, pontoNoFechoP, areaLivre };
});
