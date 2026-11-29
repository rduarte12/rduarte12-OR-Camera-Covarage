/* Editor de plantas — ui/ferramentas/teto.js
 * Retângulo de teto alinhado aos eixos (Fase 1): arrastar de um canto ao oposto. Vértices na ordem
 * (xmin,ymin), (xmax,ymin), (xmax,ymax), (xmin,ymax) (nucleo/tipos.js), quantizados a 1 mm.
 */
(function () {
  'use strict';
  const E = globalThis.Editor, aux = E.vista.aux;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'teto');
  let inicio = null, cursor = null;
  const dicaInicial = 'arraste de um canto ao canto oposto do retângulo de teto';
  const retangulo = (p, q) => {
    const x0 = Math.min(p[0], q[0]), x1 = Math.max(p[0], q[0]), y0 = Math.min(p[1], q[1]), y1 = Math.max(p[1], q[1]);
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  };
  E.ferramentas.registrar({
    id, rotulo, atalho, cursor: 'crosshair',
    ativar: (ctx) => { inicio = null; ctx.dica(dicaInicial); },
    desativar: () => { inicio = null; cursor = null; },
    aoPressionar(ev, ctx) { if (ev.botao === 0) { inicio = aux.quantizar(ev.snap.ponto); ctx.dica('solte no canto oposto · Esc cancela'); } },
    aoMover(ev) { cursor = ev; },
    aoSoltar(ev, ctx) {
      if (!inicio) return;
      const r = retangulo(inicio, aux.quantizar(ev.snap.ponto)); inicio = null;
      const Lx = r[1][0] - r[0][0], Ly = r[3][1] - r[0][1];
      if (Lx < 1e-3 || Ly < 1e-3) { ctx.dica('retângulo sem área; ' + dicaInicial); return; }
      const doc = ctx.estado.doc;
      if (ctx.despachar({ tipo: 'adicionar_elemento', elemento: { tipo: 'teto', retangulo: r, regiao: aux.regiaoPadrao('teto') } })) {
        const novos = aux.novosIds(doc, ctx.estado.doc);
        ctx.ui({ selecao: novos });
        ctx.dica(`${novos[0] || 'teto'} criado · ${aux.fmt(Lx)} × ${aux.fmt(Ly)} m`);
      }
    },
    aoTeclar(tecla, ctx) { if (tecla === 'Escape') { inicio = null; ctx.dica(dicaInicial); } },
    desenharFantasma(ctx) {
      if (!cursor) return [];
      const q = cursor.snap.ponto, out = aux.marcadorSnap(ctx, cursor.snap);
      if (inicio) {
        const r = retangulo(inicio, q);
        out.push(aux.linha(ctx, r, { closed: true, fill: aux.COR.tetoFundo, stroke: aux.COR.teto, strokeWidth: 1.6, dash: [7, 4] }));
        out.push(...aux.balao(ctx, q, 'Teto', `${aux.fmt(r[1][0] - r[0][0])} × ${aux.fmt(r[3][1] - r[0][1])} m`));
      }
      return out;
    },
  });
})();
