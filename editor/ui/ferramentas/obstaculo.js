/* Editor de plantas — ui/ferramentas/obstaculo.js
 * Obstáculo poligonal (pilar, bancada…). Cliques = vértices; arrastar a partir do 1º clique = retângulo.
 */
(function () {
  'use strict';
  const E = globalThis.Editor, aux = E.vista.aux;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'obstaculo');
  E.ferramentas.registrar(aux.ferramentaPoligono({
    id, rotulo, atalho, cor: aux.COR.obstaculo, retanguloPorArrasto: true,
    dicaInicial: 'arraste para um retângulo ou clique nos vértices · Enter conclui · Esc cancela',
    concluir(vertices, ctx) {
      const doc = ctx.estado.doc;
      if (ctx.despachar({ tipo: 'adicionar_elemento', elemento: { tipo: 'obstaculo', vertices } })) {
        const novos = aux.novosIds(doc, ctx.estado.doc);
        ctx.ui({ selecao: novos });
        ctx.dica(`${novos[0] || 'obstáculo'} criado (${vertices.length} vértices)`);
      }
    },
  }));
})();
