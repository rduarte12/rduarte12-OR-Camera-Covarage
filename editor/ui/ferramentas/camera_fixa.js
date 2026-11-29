/* Editor de plantas — ui/ferramentas/camera_fixa.js
 * Clique no ponto (snap em vértice/aresta/grade) e arraste para θ (Shift = múltiplos de 15°).
 * θ em graus, 0° = +x, anti-horário (convenção de visibilidade.setor); sem Shift, arredondado a 0,1°.
 * Desenha o setor (FOV, alcance do tipo) SEM oclusão (Fase 1). Ponto em vértice/aresta é mantido exato.
 * Tipo padrão: "padrao" se existir, senão o 1º tipo; custo null (= custo do tipo). Painel ajusta tipo, θ, custo.
 */
(function () {
  'use strict';
  const E = globalThis.Editor, aux = E.vista.aux;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'camera_fixa');
  let ponto = null, cursor = null;
  const dicaInicial = 'clique no ponto da câmera e arraste para a direção θ · Shift = múltiplos de 15°';
  const tipoPadrao = (doc) => (doc.instancia.tipos.find((t) => t.nome === 'padrao') || doc.instancia.tipos[0] || { nome: 'padrao' }).nome;
  function theta(ev) {
    if (!ponto || Math.hypot(ev.bruto[0] - ponto.bruto[0], ev.bruto[1] - ponto.bruto[1]) < 6) return 0;
    const t = aux.angulo(ponto.p, ev.mundo);
    return ev.shift ? aux.arredondarAngulo(t, 15) : Math.round(t * 10) / 10 % 360;
  }
  E.ferramentas.registrar({
    id, rotulo, atalho, cursor: 'crosshair',
    ativar: (ctx) => { ponto = null; ctx.dica(dicaInicial); },
    desativar: () => { ponto = null; cursor = null; },
    aoPressionar(ev, ctx) {
      if (ev.botao !== 0) return;
      ponto = { p: aux.pontoCriacao(ev.snap), bruto: ev.bruto };
      ctx.dica('arraste para a direção θ e solte · Shift = 15° · Esc cancela');
    },
    aoMover(ev) { cursor = ev; },
    aoSoltar(ev, ctx) {
      if (!ponto) return;
      const doc = ctx.estado.doc, t = theta(ev);
      const elemento = { tipo: 'camera_fixa', ponto: ponto.p, camera: tipoPadrao(doc), theta: t, custo: null };
      ponto = null;
      if (ctx.despachar({ tipo: 'adicionar_elemento', elemento })) {
        const novos = aux.novosIds(doc, ctx.estado.doc);
        ctx.ui({ selecao: novos });
        ctx.dica(`${novos[0] || 'câmera fixa'} criada · θ = ${aux.fmt(t, 1)}° · ${elemento.camera}`);
      }
    },
    aoTeclar(tecla, ctx) { if (tecla === 'Escape') { ponto = null; ctx.dica(dicaInicial); } },
    desenharFantasma(ctx) {
      if (!cursor) return [];
      const doc = ctx.estado.doc, tipo = aux.tipoCamera(doc, tipoPadrao(doc));
      if (!ponto) return aux.marcadorSnap(ctx, cursor.snap);
      const t = theta(cursor);
      return [
        aux.setor(ctx, ponto.p, t, tipo.fov, tipo.alcance, { dash: [6, 4] }),
        aux.linha(ctx, [ponto.p, cursor.mundo], { stroke: aux.COR.fixa, strokeWidth: 1.4 }),
        ...aux.balao(ctx, cursor.mundo, 'Câmera fixa', `θ = ${aux.fmt(t, 1)}° · ${tipo.nome} (${tipo.fov}°, ${aux.fmt(tipo.alcance)} m) · sem oclusão`),
      ];
    },
  });
})();
