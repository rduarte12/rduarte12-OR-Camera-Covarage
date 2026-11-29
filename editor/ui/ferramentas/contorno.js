/* Editor de plantas — ui/ferramentas/contorno.js
 * Desenha o contorno (exatamente 1 por documento,). Vértices quantizados a 1 mm, exceto os encaixados
 * em vértice/aresta. Se já houver contorno, pergunta antes de substituir os vértices.
 */
(function () {
  'use strict';
  const E = globalThis.Editor, aux = E.vista.aux;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'contorno');
  E.ferramentas.registrar(aux.ferramentaPoligono({
    id, rotulo, atalho, cor: aux.COR.contorno,
    dicaInicial: 'clique nos vértices do contorno · Shift = ortogonal · Enter ou clique no 1º vértice conclui',
    async concluir(vertices, ctx) {
      const doc = ctx.estado.doc, atual = doc.elementos.find((e) => e.tipo === 'contorno');
      if (atual) {
        const r = await ctx.escolher({ titulo: `Já existe um contorno (${atual.vertices.length} vértices). Substituir pelos ${vertices.length} novos?`,
                                       opcoes: ['Substituir', 'Cancelar'], em: vertices[0] });
        if (r !== 0) { ctx.dica('contorno mantido'); return; }
        if (ctx.despachar({ tipo: 'atualizar_elemento', id: atual.id, campos: { vertices } })) ctx.ui({ selecao: [atual.id] });
        return;
      }
      if (ctx.despachar({ tipo: 'adicionar_elemento', elemento: { tipo: 'contorno', vertices } })) {
        ctx.ui({ selecao: aux.novosIds(doc, ctx.estado.doc) });
        ctx.dica(`contorno com ${vertices.length} vértices criado`);
      }
    },
  }));
})();
