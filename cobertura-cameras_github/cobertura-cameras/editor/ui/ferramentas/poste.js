/* Editor de plantas — ui/ferramentas/poste.js
 * Pressionar no centro e arrastar até o raio (clique simples: r = 0,15 m). Alt ao soltar = poste sem região
 * (só obstáculo circular, regiao: null). Centro e raio quantizados a 1 mm.
 */
(function () {
  'use strict';
  const E = globalThis.Editor, aux = E.vista.aux;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'poste');
  const RAIO_PADRAO = 0.15;
  let centro = null, cursor = null;
  const dicaInicial = 'pressione no centro e arraste até o raio · Alt = sem região (só obstáculo)';
  E.ferramentas.registrar({
    id, rotulo, atalho, cursor: 'crosshair',
    ativar: (ctx) => { centro = null; ctx.dica(dicaInicial); },
    desativar: () => { centro = null; cursor = null; },
    aoPressionar(ev, ctx) {
      if (ev.botao !== 0) return;
      centro = { ponto: aux.quantizar(ev.snap.ponto), bruto: ev.bruto };
      ctx.dica('arraste até o raio e solte · Esc cancela');
    },
    aoMover(ev) { cursor = ev; },
    aoSoltar(ev, ctx) {
      if (!centro) return;
      const c = centro.ponto, arrastou = Math.hypot(ev.bruto[0] - centro.bruto[0], ev.bruto[1] - centro.bruto[1]) >= 4;
      const raio = arrastou ? Math.round(Math.hypot(ev.mundo[0] - c[0], ev.mundo[1] - c[1]) * 1000) / 1000 : RAIO_PADRAO;
      centro = null;
      if (!(raio >= 1e-3)) { ctx.dica('raio muito pequeno'); return; }
      const doc = ctx.estado.doc;
      const elemento = { tipo: 'poste', centro: c, raio, regiao: ev.alt ? null : aux.regiaoPadrao('poste') };
      if (ctx.despachar({ tipo: 'adicionar_elemento', elemento })) {
        const novos = aux.novosIds(doc, ctx.estado.doc);
        ctx.ui({ selecao: novos });
        ctx.dica(`${novos[0] || 'poste'} criado · r = ${aux.fmt(raio, 3)} m${ev.alt ? ' · sem região' : ''}`);
      }
    },
    aoTeclar(tecla, ctx) { if (tecla === 'Escape') { centro = null; ctx.dica(dicaInicial); } },
    desenharFantasma(ctx) {
      if (!cursor) return [];
      if (!centro) return aux.marcadorSnap(ctx, cursor.snap);
      const c = centro.ponto, [x, y] = ctx.mundoParaTela(c), r = Math.hypot(cursor.mundo[0] - c[0], cursor.mundo[1] - c[1]);
      return [
        new Konva.Circle({ x, y, radius: r * ctx.escala, stroke: aux.COR.obstaculo, strokeWidth: 1.6, dash: [6, 4], listening: false }),
        aux.linha(ctx, [c, cursor.mundo], { stroke: aux.COR.obstaculo, strokeWidth: 1 }),
        ...aux.balao(ctx, cursor.mundo, 'Poste', `r = ${aux.fmt(Math.round(r * 1000) / 1000, 3)} m · centro ${aux.fmtPonto(c)}${cursor.alt ? ' · sem região' : ''}`),
      ];
    },
  });
})();
