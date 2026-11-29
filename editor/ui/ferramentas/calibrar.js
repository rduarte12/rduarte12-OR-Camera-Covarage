/* Editor de plantas — ui/ferramentas/calibrar.js
 * 2 cliques sobre a imagem (px, sem snap; Shift = horizontal/vertical) + distância real (m) → k = d / |p2 − p1|.
 * Origem: na 1ª calibração é o 1º ponto; recalibrar mantém a origem. Alt+clique move a origem para o ponto.
 * Se já há geometria, pergunta "mover a geometria junto com a imagem" ou "só a imagem" (mover_geometria).
 */
(function () {
  'use strict';
  const E = globalThis.Editor, aux = E.vista.aux;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'calibrar');
  let p1 = null, cursor = null, ocupado = false;
  const dicaInicial = 'clique em 2 pontos de distância conhecida na imagem · Alt+clique move a origem';
  const arred = (q) => q.map((x) => Math.round(x * 100) / 100);   // px da imagem a 0,01 px

  async function moverGeometria(ctx) {
    if (!ctx.estado.doc.elementos.length) return false;
    const i = await ctx.escolher({ titulo: 'Já há geometria desenhada. Ao mudar a calibração:',
                                   opcoes: ['Mover a geometria junto com a imagem', 'Só a imagem', 'Cancelar'] });
    return i === 0 ? true : i === 1 ? false : null;
  }
  function reiniciar(ctx, dica) { p1 = null; ocupado = false; ctx.dica(dica || dicaInicial); }

  async function finalizar(ctx, a, b) {
    ocupado = true;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1) { reiniciar(ctx, 'pontos coincidentes; ' + dicaInicial); return; }
    const ant = ctx.estado.doc.calibracao;
    const txt = await ctx.entrada({ titulo: 'Calibrar escala', rotulo: `distância real (m) entre os pontos (${aux.fmt(L, 1)} px)`,
                                    valor: ant ? String(ant.distancia_m).replace('.', ',') : '', em: ctx.imagemParaMundo(b) });
    if (txt === null) { reiniciar(ctx); return; }
    const d = Number(String(txt).trim().replace(',', '.'));
    if (!(d > 0) || !Number.isFinite(d)) { reiniciar(ctx, 'distância inválida (use metros, > 0)'); return; }
    const calibracao = { p1_px: a, p2_px: b, distancia_m: d, m_por_px: d / L, origem_px: ant ? ant.origem_px.slice() : a.slice() };
    const mover = await moverGeometria(ctx);
    if (mover === null) { reiniciar(ctx, 'calibração cancelada'); return; }
    reiniciar(ctx, `calibrado: ${aux.fmt(calibracao.m_por_px, 6)} m/px (${aux.fmt(d)} m em ${aux.fmt(L, 1)} px)`);   // antes de despachar: o redesenho já sai sem fantasma
    if (!ctx.despachar({ tipo: 'definir_calibracao', calibracao, mover_geometria: mover })) reiniciar(ctx, 'calibração recusada pelo núcleo');
  }
  async function definirOrigem(ctx, px) {
    const ant = ctx.estado.doc.calibracao;
    if (!ant) { ctx.dica('calibre a escala antes de mover a origem'); return; }
    ocupado = true;
    const mover = await moverGeometria(ctx);
    reiniciar(ctx, mover === null ? 'origem mantida' : `origem em px (${aux.fmt(px[0], 1)}; ${aux.fmt(px[1], 1)})`);
    if (mover !== null) ctx.despachar({ tipo: 'definir_calibracao', calibracao: { ...ant, origem_px: px }, mover_geometria: mover });
  }

  E.ferramentas.registrar({
    id, rotulo, atalho, cursor: 'crosshair',
    ativar: (ctx) => reiniciar(ctx, ctx.estado.doc.imagem ? dicaInicial : 'sem imagem: a calibração usa 1 px = 1 m · ' + dicaInicial),
    desativar: () => { p1 = null; cursor = null; ocupado = false; },
    aoPressionar(ev, ctx) {
      if (ev.botao !== 0 || ocupado) return;
      let px = arred(ctx.mundoParaImagem(ev.mundo));
      if (ev.alt) { definirOrigem(ctx, px); return; }
      if (!p1) { p1 = px; ctx.dica('clique no 2º ponto · Shift = horizontal/vertical · Esc cancela'); return; }
      if (ev.shift) px = aux.ortogonal(p1, px);
      finalizar(ctx, p1, px);
    },
    aoMover(ev) { cursor = ev; },
    aoSoltar: () => {},
    aoTeclar(tecla, ctx) { if (tecla === 'Escape' && !ocupado) reiniciar(ctx); },
    desenharFantasma(ctx) {
      if (!cursor || !p1) return [];
      let b = ctx.mundoParaImagem(cursor.mundo);
      if (cursor.shift) b = aux.ortogonal(p1, b);
      const qa = ctx.mundoParaTela(ctx.imagemParaMundo(p1)), qb = ctx.mundoParaTela(ctx.imagemParaMundo(b)), C = aux.COR.calibracao;
      return [
        new Konva.Line({ points: [...qa, ...qb], stroke: C, strokeWidth: 1.6, dash: [4, 3], listening: false }),
        new Konva.Circle({ x: qa[0], y: qa[1], radius: 4, fill: C, listening: false }),
        new Konva.Circle({ x: qb[0], y: qb[1], radius: 4, fill: C, listening: false }),
        aux.etiqueta([(qa[0] + qb[0]) / 2, (qa[1] + qb[1]) / 2], `${aux.fmt(Math.hypot(b[0] - p1[0], b[1] - p1[1]), 1)} px`, C),
      ];
    },
  });
})();
