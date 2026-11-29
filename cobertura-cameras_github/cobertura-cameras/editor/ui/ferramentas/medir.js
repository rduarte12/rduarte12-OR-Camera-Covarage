/* Editor de plantas — ui/ferramentas/medir.js
 * Mede distância entre dois pontos (com snap). 1º clique fixa o início; 2º congela a medida; 3º recomeça.
 * Shift = ortogonal. Não altera o documento.
 */
(function () {
  'use strict';
  const E = globalThis.Editor, aux = E.vista.aux;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'medir');
  let a = null, b = null, congelado = false, cursorSnap = null;
  const dicaInicial = 'clique no ponto inicial da medida';
  E.ferramentas.registrar({
    id, rotulo, atalho, cursor: 'crosshair',
    ativar: (ctx) => { a = b = null; congelado = false; ctx.dica(dicaInicial); },
    desativar: () => { a = b = null; congelado = false; cursorSnap = null; },
    aoPressionar(ev, ctx) {
      if (ev.botao !== 0) return;
      if (!a || congelado) { a = ev.snap.ponto.slice(); b = null; congelado = false; ctx.dica('clique no ponto final · Shift = ortogonal · Esc limpa'); return; }
      b = ev.shift ? aux.ortogonal(a, ev.snap.ponto) : ev.snap.ponto.slice(); congelado = true;
      ctx.dica(`d = ${aux.fmt(Math.hypot(b[0] - a[0], b[1] - a[1]), 3)} m · clique para nova medida`);
    },
    aoMover(ev) { cursorSnap = ev.snap; if (a && !congelado) b = ev.shift ? aux.ortogonal(a, ev.snap.ponto) : ev.snap.ponto.slice(); },
    aoSoltar: () => {},
    aoTeclar(tecla, ctx) { if (tecla === 'Escape') { a = b = null; congelado = false; ctx.dica(dicaInicial); } },
    desenharFantasma(ctx) {
      const out = congelado ? [] : aux.marcadorSnap(ctx, cursorSnap);
      if (!a || !b) return out;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      out.push(aux.linha(ctx, [a, b], { stroke: '#222', strokeWidth: 1.6, dash: [6, 3] }));
      for (const p of [a, b]) { const [x, y] = ctx.mundoParaTela(p); out.push(new Konva.Circle({ x, y, radius: 3.5, fill: '#222', listening: false })); }
      out.push(...aux.balao(ctx, b, `d = ${aux.fmt(d, 3)} m`,
        `Δx ${aux.fmt(b[0] - a[0], 3)} · Δy ${aux.fmt(b[1] - a[1], 3)} · ${aux.fmt(aux.angulo(a, b), 1)}°`));
      return out;
    },
  });
})();
