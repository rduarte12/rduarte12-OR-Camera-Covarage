/* Editor de plantas — nucleo/espacamento.js
 * "A cada X m" -> U. Garante espaçamento efetivo <= X.
 * PURO: sem DOM. Dependências: tipos; geometria, fronteira e posicoes são resolvidos na
 * chamada (posicoes carrega depois deste módulo,).
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = fabrica(require('./tipos.js'), () => ({ geometria: require('./geometria.js'), fronteira: require('./fronteira.js'), posicoes: require('./posicoes.js') }));
  } else {
    const E = (globalThis.Editor = globalThis.Editor || {});
    E.espacamento = fabrica(E.tipos, () => ({ geometria: E.geometria, fronteira: E.fronteira, posicoes: E.posicoes }));
  }
})(function (tipos, deps) {
  'use strict';
  const teto = (a) => Math.ceil(a - 1e-9);

  /** uParede(L, X) -> number  teto(L/X) + 1 (L < X dá 2) */
  function uParede(L, X) { return teto(L / X) + 1; }
  /** uPerimetro(p, X) -> number  max(1, teto(p/X)) */
  function uPerimetro(p, X) { return Math.max(1, teto(p / X)); }
  /** gradeTeto(Lx, Ly, X) -> {nx, ny, U} */
  function gradeTeto(Lx, Ly, X) { const nx = teto(Lx / X) + 1, ny = teto(Ly / X) + 1; return { nx, ny, U: nx * ny }; }

  /** Comprimento e "fechada" da parede (suporte ou polilinha solta); null se o suporte estiver quebrado. */
  function _parede(doc, el) {
    const { geometria, fronteira } = deps();
    try {
      if (el.suporte) return { L: fronteira.comprimentoSuporte(doc, el.suporte), fechada: !!el.suporte.fechada };
    } catch (e) { return null; }
    const p = el.polilinha;
    if (!Array.isArray(p) || p.length < 2) return null;
    let L = 0;
    for (let i = 0; i + 1 < p.length; i++) L += geometria.dist(p[i], p[i + 1]);
    const n = p.length;
    return { L, fechada: n >= 3 && p[0][0] === p[n - 1][0] && p[0][1] === p[n - 1][1] };
  }
  function _ladosTeto(el) {
    const { geometria } = deps();
    const v = el.retangulo;
    return [geometria.dist(v[0], v[1]), geometria.dist(v[0], v[3])];
  }

  /** resolverRegiao(doc, elemento) -> {U, grade: [nx, ny]|null}  aplica regiao.espacamento à geometria atual;
   *  null se o elemento não tem região. Modo "U" (ou geometria indefinida): devolve o que está guardado. */
  function resolverRegiao(doc, el) {
    const r = el && el.regiao;
    if (!r) return null;
    const guardado = { U: r.U, grade: el.tipo === 'teto' ? (r.grade || null) : null };
    const esp = r.espacamento;
    if (!esp || esp.modo !== 'distancia' || !(esp.valor_m > 0)) return guardado;
    const X = esp.valor_m;
    if (el.tipo === 'parede') {
      const g = _parede(doc, el);
      if (!g || !(g.L > 0)) return guardado;
      return { U: g.fechada ? uPerimetro(g.L, X) : uParede(g.L, X), grade: null };
    }
    if (el.tipo === 'poste') return { U: uPerimetro(2 * Math.PI * el.raio, X), grade: null };
    if (el.tipo === 'teto') {
      const [Lx, Ly] = _ladosTeto(el);
      const g = gradeTeto(Lx, Ly, X);
      return { U: g.U, grade: [g.nx, g.ny] };
    }
    return guardado;
  }

  /** espacamentoEfetivo(doc, elemento) -> number|null  m; null se U <= 1 (ou sem região/geometria).
   *  Teto: maior espaçamento entre os eixos com >= 2 pontos. */
  function espacamentoEfetivo(doc, el) {
    const res = resolverRegiao(doc, el);
    if (!res || !Number.isInteger(res.U) || res.U <= 1) return null;
    const U = res.U;
    if (el.tipo === 'parede') {
      const g = _parede(doc, el);
      if (!g) return null;
      return g.fechada ? g.L / U : g.L / (U - 1);
    }
    if (el.tipo === 'poste') return 2 * Math.PI * el.raio / U;
    if (el.tipo === 'teto') {
      const [Lx, Ly] = _ladosTeto(el);
      const [nx, ny] = res.grade || deps().posicoes.escolherGrade(U, Lx, Ly);
      const e = [];
      if (nx >= 2) e.push(Lx / (nx - 1));
      if (ny >= 2) e.push(Ly / (ny - 1));
      return e.length ? Math.max(...e) : null;
    }
    return null;
  }

  return { uParede, uPerimetro, gradeTeto, espacamentoEfetivo, resolverRegiao };
});
