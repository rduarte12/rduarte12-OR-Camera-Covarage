/* Editor de plantas — ui/painel_camadas.js
 * Liga/desliga camadas (estado de interface: store.ui({camadas}), fora do histórico) e ajusta a opacidade
 * da imagem (campo do documento: comando `definir_imagem`, confirmado ao soltar o controle).
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});
  const C = E.comum;
  const { h } = C;

  const CAMADAS = [['imagem', 'Imagem da planta'], ['grade', 'Grade (1 m)'], ['geometria', 'Geometria'],
                   ['regioes', 'Regiões'], ['previa', 'Prévia das posições']];

  function montar(container, store) {
    function alternar(chave) {
      const c = store.estado().camadas;
      store.ui({ camadas: { ...c, [chave]: !c[chave] } });
    }
    function desenhar() {
      const est = store.estado();
      const img = est.doc.imagem;
      C.redesenhar(container, () => [
        C.cabecalho('Camadas'),
        h('div.camadas', null, CAMADAS.map(([chave, rotulo]) => {
          const ligada = !!est.camadas[chave];
          let meta = null;
          if (chave === 'imagem') {
            meta = img
              ? h('span.meta', { onclick: (ev) => ev.stopPropagation() },
                  h('input', { type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(img.opacidade * 100)),
                               title: 'opacidade da imagem', dataset: { chave: 'opacidade' },
                               oninput: (ev) => { ev.target.nextSibling.textContent = ` ${ev.target.value}%`; },
                               onchange: (ev) => {
                                 const erro = C.despachar(store, { tipo: 'definir_imagem',
                                   imagem: { ...store.estado().doc.imagem, opacidade: Number(ev.target.value) / 100 } });
                                 if (erro && E.barraStatus) E.barraStatus.mensagem('Opacidade: ' + erro, 'erro');
                               } }),
                  ` ${Math.round(img.opacidade * 100)}%`)
              : h('span.meta', null, 'sem imagem');
          }
          return h('div.camada' + (ligada ? '' : '.oculta'), { onclick: () => alternar(chave), title: 'clique para ' + (ligada ? 'ocultar' : 'mostrar') },
                   h('span.olho', null, ligada ? '◉' : '○'), h('span', null, rotulo), meta);
        })),
      ]);
    }
    desenhar();
    store.assinar((e, a) => { if (e.camadas !== a.camadas || e.doc.imagem !== a.doc.imagem) desenhar(); });
  }

  (E.paineis = E.paineis || {}).camadas = { montar };
})();
