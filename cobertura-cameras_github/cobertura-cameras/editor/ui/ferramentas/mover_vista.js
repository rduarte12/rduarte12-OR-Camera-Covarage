/* Editor de plantas — ui/ferramentas/mover_vista.js
 * Arrastar move a vista (pan). Duplo clique enquadra o conteúdo. A roda (zoom) funciona em qualquer ferramenta.
 */
(function () {
  'use strict';
  const E = globalThis.Editor;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'mover_vista');
  let arrasto = null;
  E.ferramentas.registrar({
    id, rotulo, atalho, cursor: 'grab',
    ativar: (ctx) => ctx.dica('arraste para mover a vista · roda = zoom · duplo clique enquadra'),
    desativar: () => { arrasto = null; },
    aoPressionar(ev, ctx) {
      if (ev.cliques === 2 && E.vista.enquadrar) { arrasto = null; E.vista.enquadrar(); return; }
      arrasto = { q0: ev.bruto, pan0: ctx.estado.vista.pan.slice() };
    },
    aoMover(ev, ctx) {
      if (!arrasto) return;
      const v = ctx.estado.vista;
      ctx.ui({ vista: { zoom: v.zoom, pan: [arrasto.pan0[0] + ev.bruto[0] - arrasto.q0[0], arrasto.pan0[1] + ev.bruto[1] - arrasto.q0[1]] } });
    },
    aoSoltar: () => { arrasto = null; },
    aoTeclar: (tecla) => { if (tecla === 'Escape') arrasto = null; },
    desenharFantasma: () => [],
  });
})();
