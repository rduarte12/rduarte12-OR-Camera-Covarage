/* Editor de plantas — ui/ferramentas/parede.js
 * Trecho de parede como REFERÊNCIA à fronteira. Só aceita snap em vértice/aresta de contorno ou obstáculo
 * poligonal; fora disso o clique é ignorado com a dica "clique sobre uma parede". O 2º clique tem de estar no
 * mesmo elemento; o trecho segue a fronteira no sentido mais curto (Alt inverte). Clicar de novo no 1º ponto
 * cria a parede fechada (anel inteiro a partir dele; fechada = true).
 */
(function () {
  'use strict';
  const E = globalThis.Editor, aux = E.vista.aux;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'parede');
  const NA_PAREDE = ['vertice', 'aresta'];
  let a = null, cur = null, alt = false;
  const dicaInicial = 'clique no 1º ponto sobre uma parede (aresta ou vértice do contorno/obstáculo)';
  const dica2 = 'clique no 2º ponto sobre a mesma parede · Alt inverte · 1º ponto de novo = anel inteiro · Esc cancela';

  function snapParede(ctx, p) {
    const doc = ctx.estado.doc;
    return ctx.snap(p, { alvos: NA_PAREDE, elementos: aux.idsAneis(doc) });
  }
  const mesmoPonto = (x, y) => Math.abs(x.s - y.s) <= 1e-9 || Math.hypot(x.ponto[0] - y.ponto[0], x.ponto[1] - y.ponto[1]) <= 1e-9;
  /** suporte entre a e b; null se b não serve */
  function suporte(doc, b, inverter) {
    if (!a || !b || !NA_PAREDE.includes(b.tipo) || b.elemento !== a.elemento) return null;
    if (mesmoPonto(a, b)) return { elemento: a.elemento, s_ini: a.s, s_fim: a.s, sentido: inverter ? -1 : 1, fechada: true };
    return E.snap.trechoNaFronteira(doc, a, b, inverter);
  }

  E.ferramentas.registrar({
    id, rotulo, atalho, cursor: 'crosshair',
    ativar: (ctx) => { a = null; ctx.dica(dicaInicial); },
    desativar: () => { a = null; cur = null; },
    aoPressionar(ev, ctx) {
      if (ev.botao !== 0) return;
      const b = snapParede(ctx, ev.mundo);
      if (!NA_PAREDE.includes(b.tipo)) { ctx.dica('clique sobre uma parede (aresta ou vértice do contorno ou de um obstáculo)'); return; }
      if (!a) { a = b; ctx.dica(dica2); return; }
      const doc = ctx.estado.doc;
      if (b.elemento !== a.elemento) { ctx.dica(`o 2º ponto tem de estar na mesma parede (${aux.descElemento(doc, a.elemento).replace(/^d[oe] /, '')})`); return; }
      const sup = suporte(doc, b, ev.alt);
      if (!sup) { ctx.dica('trecho inválido'); return; }
      if (ctx.despachar({ tipo: 'adicionar_elemento', elemento: { tipo: 'parede', suporte: sup, regiao: aux.regiaoPadrao('parede') } })) {
        const novos = aux.novosIds(doc, ctx.estado.doc);
        ctx.ui({ selecao: novos });
        ctx.dica(`${novos[0] || 'parede'} criada · ${aux.fmt(E.fronteira.comprimentoSuporte(ctx.estado.doc, sup))} m`);
      }
      a = null;
    },
    aoMover(ev, ctx) { cur = snapParede(ctx, ev.mundo); alt = ev.alt; },
    aoSoltar: () => {},
    aoTeclar(tecla, ctx) { if (tecla === 'Escape') { a = null; ctx.dica(dicaInicial); } },
    desenharFantasma(ctx) {
      const out = [], doc = ctx.estado.doc, C = aux.COR;
      const sup = suporte(doc, cur, alt);
      if (sup) {
        const pts = E.fronteira.suporteParaPolilinha(doc, sup);
        out.push(aux.linha(ctx, pts, { stroke: C.parede, strokeWidth: 7, opacity: 0.55, dash: [9, 5], lineJoin: 'round' }));
      }
      if (a) { const [x, y] = ctx.mundoParaTela(a.ponto); out.push(new Konva.Circle({ x, y, radius: 6, fill: '#fff', stroke: C.parede, strokeWidth: 2.4, listening: false })); }
      if (cur && NA_PAREDE.includes(cur.tipo)) {
        out.push(...aux.marcadorSnap(ctx, cur));
        const titulo = `◆ ${aux.NOME_SNAP[cur.tipo]} ${aux.descElemento(doc, cur.elemento)}`;
        let det = aux.fmtPonto(cur.ponto);
        if (sup) det = `${sup.fechada ? 'anel inteiro' : 'trecho'} ${aux.fmt(E.fronteira.comprimentoSuporte(doc, sup))} m · ${det} · Alt inverte`;
        else if (a) det += ' · outro elemento: não aceito';
        out.push(...aux.balao(ctx, cur.ponto, titulo, det));
      }
      return out;
    },
  });
})();
