/* Editor de plantas — nucleo/posicoes.js
 * Porta de src/cobertura/geometria/posicoes.py (posições ORIGINAIS, sem o deslocamento de 1 cm).
 * A ordem das operações em ponto flutuante segue o Python/GEOS (LineString.interpolate, np.linspace) para
 * reproduzir as fixtures douradas (tests/fixtures/) com erro <= 1e-9.
 * PURO: sem DOM. Dependências: tipos, geometria, fronteira.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./tipos.js'), require('./geometria.js'), require('./fronteira.js'));
  else { const E = (globalThis.Editor = globalThis.Editor || {}); E.posicoes = fabrica(E.tipos, E.geometria, E.fronteira); }
})(function (tipos, geometria, fronteira) {
  'use strict';

  /** GEOS LengthIndexedLine::extractPoint (LengthLocationMap::getLocationForward + pointAlongSegmentByFraction). */
  function _interpolar(pts, d) {
    if (d <= 0) return [pts[0][0], pts[0][1]];
    let total = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const p0 = pts[i], p1 = pts[i + 1];
      const seg = geometria.dist(p0, p1);
      if (total + seg > d) {
        const f = (d - total) / seg;
        if (f <= 0) return [p0[0], p0[1]];
        if (f >= 1) return [p1[0], p1[1]];
        return [(p1[0] - p0[0]) * f + p0[0], (p1[1] - p0[1]) * f + p0[1]];
      }
      total += seg;
    }
    const u = pts[pts.length - 1];
    return [u[0], u[1]];
  }

  /** pontosPolilinha(pts: Ponto[], U) -> Ponto[]  = posicoes.py::pontos_polilinha (aberta/fechada) */
  function pontosPolilinha(pts, U) {
    if (U === 0) return [];
    let L = 0;
    for (let i = 0; i + 1 < pts.length; i++) L += geometria.dist(pts[i], pts[i + 1]);
    const n = pts.length;
    const fechada = n >= 2 && pts[0][0] === pts[n - 1][0] && pts[0][1] === pts[n - 1][1];
    const ds = [];
    if (fechada) for (let i = 0; i < U; i++) ds.push(i * L / U);
    else if (U === 1) ds.push(L / 2);
    else for (let i = 0; i < U; i++) ds.push(i * L / (U - 1));
    return ds.map((d) => _interpolar(pts, d));
  }

  /** pontosCirculo(cx, cy, r, U) -> Ponto[]  = pontos_circulo */
  function pontosCirculo(cx, cy, r, U) {
    const out = [];
    for (let k = 0; k < U; k++) out.push([cx + r * Math.cos(2 * Math.PI * k / U), cy + r * Math.sin(2 * Math.PI * k / U)]);
    return out;
  }

  /** escolherGrade(U, Lx, Ly) -> [nx, ny]  = escolher_grade (razão nx/ny mais próxima de Lx/Ly; empate: maior nx) */
  function escolherGrade(U, Lx, Ly) {
    const alvo = Math.log(Lx / Ly);
    let melhor = null;
    for (let nx = 1; nx <= U; nx++) {
      if (U % nx !== 0) continue;
      const ny = U / nx;
      const chave = Number(Math.abs(Math.log(nx / ny) - alvo).toFixed(12));   // round(·, 12) do Python
      if (!melhor || chave < melhor.chave || (chave === melhor.chave && nx > melhor.nx)) melhor = { chave, nx, ny };
    }
    return [melhor.nx, melhor.ny];
  }

  function _fracoes(n) {   // np.linspace(0, 1, n): i·step, último = 1 exato; n = 1 -> meio
    if (n === 1) return [0.5];
    const step = 1.0 / (n - 1), out = [];
    for (let i = 0; i < n; i++) out.push(i * step);
    out[n - 1] = 1.0;
    return out;
  }

  /** pontosRetangulo(v: Ponto[4], U, grade|null) -> Ponto[]  = pontos_retangulo (ordem: sy externo, sx interno) */
  function pontosRetangulo(v, U, grade) {
    if (U === 0) return [];
    if (v.length === 5) v = v.slice(0, 4);
    const ex = [v[1][0] - v[0][0], v[1][1] - v[0][1]], ey = [v[3][0] - v[0][0], v[3][1] - v[0][1]];
    const [nx, ny] = grade || escolherGrade(U, geometria.norma(ex), geometria.norma(ey));
    const out = [];
    for (const sy of _fracoes(ny))
      for (const sx of _fracoes(nx))
        out.push([(v[0][0] + sx * ex[0]) + sy * ey[0], (v[0][1] + sx * ex[1]) + sy * ey[1]]);
    return out;
  }

  function _Uvalido(r) { return r && Number.isInteger(r.U) && r.U >= 0; }

  /** gerarPosicoes(doc) -> {posicoes: Posicao[], descartados: {regiao, ponto}[]}  ordem = ordem dos elementos;
   *  teto descarta pontos fora do fecho de P. Elementos inconsistentes (U inválido, suporte quebrado) são
   *  pulados: a validação (V06/V10) os aponta. */
  function gerarPosicoes(doc) {
    const posicoes = [], descartados = [];
    const empurrar = (el, pts) => pts.forEach((ponto, indice) => posicoes.push({ ponto, regiao: el.id, kappa: el.regiao.kappa, indice }));
    for (const el of doc.elementos || []) {
      if (!_Uvalido(el.regiao)) continue;
      const U = el.regiao.U;
      if (el.tipo === 'parede') {
        let pts;
        try { pts = el.suporte ? fronteira.suporteParaPolilinha(doc, el.suporte) : el.polilinha; } catch (e) { pts = null; }
        if (!Array.isArray(pts) || pts.length < 2) continue;
        empurrar(el, pontosPolilinha(pts, U));
      } else if (el.tipo === 'poste') {
        empurrar(el, pontosCirculo(el.centro[0], el.centro[1], el.raio, U));
      } else if (el.tipo === 'teto') {
        const g = el.regiao.grade;
        if (g && g[0] * g[1] !== U) continue;
        const cand = pontosRetangulo(el.retangulo, U, g || null);
        const dentro = [];
        for (const q of cand) {
          if (geometria.pontoNoFechoP(doc, q, tipos.TOL)) dentro.push(q);
          else descartados.push({ regiao: el.id, ponto: q });
        }
        empurrar(el, dentro);
      }
    }
    return { posicoes, descartados };
  }

  return { pontosPolilinha, pontosCirculo, escolherGrade, pontosRetangulo, gerarPosicoes };
});
