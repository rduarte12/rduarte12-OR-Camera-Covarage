/* Editor de plantas — ui/painel_elementos.js
 * Lista dos elementos do documento, agrupada como no mockup (Planta / Regiões de câmera / Câmeras fixas).
 * Clique seleciona (Ctrl/Shift = alterna na seleção); arrastar reordena (comando `reordenar`; a ordem dos
 * elementos é a ordem de exportação,); "+" abre as ferramentas de desenho. Ponto vermelho/amarelo =
 * elemento com erro/aviso de validação.
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});
  const C = E.comum;
  const { h } = C;

  const NOVOS = [['contorno', '⬠', 'Contorno (C)'], ['obstaculo', '▨', 'Obstáculo (O)'], ['poste', '◉', 'Poste (P)'],
                 ['parede', '▬', 'Parede (W)'], ['teto', '▦', 'Teto (T)'], ['camera_fixa', '◭', 'Câmera fixa (F)']];

  function montar(container, store) {
    let menuNovo = false;
    let arrastado = null;

    function amostra(el) {
      const s = h('span.sw');
      if (el.tipo === 'contorno') s.classList.add('contorno');
      else s.style.background = C.CORES[el.tipo];
      if (el.tipo === 'poste') s.classList.add('redonda');
      if (el.tipo === 'poste' && !el.regiao) s.style.background = '#777';
      if (el.tipo === 'camera_fixa') s.classList.add('fixa');
      return s;
    }

    function item(el, est, problemas, indice) {
      const sel = est.selecao.includes(el.id);
      const prob = problemas.get(el.id);
      const div = h('div.item', {
        draggable: 'true', title: C.dicaElemento(el, est.doc.rotulos),
        dataset: { id: el.id, indice: String(indice) },
        onclick: (ev) => {
          const s = store.estado().selecao;
          if (ev.ctrlKey || ev.metaKey || ev.shiftKey) {
            store.ui({ selecao: s.includes(el.id) ? s.filter((x) => x !== el.id) : s.concat([el.id]) });
          } else store.ui({ selecao: [el.id] });
        },
        ondragstart: (ev) => { arrastado = el.id; div.classList.add('arrastando'); ev.dataTransfer.effectAllowed = 'move';
                               ev.dataTransfer.setData('text/plain', el.id); },
        ondragend: () => { arrastado = null; div.classList.remove('arrastando'); limparAlvos(); },
        ondragover: (ev) => {
          if (!arrastado || arrastado === el.id) return;
          ev.preventDefault(); limparAlvos();
          div.classList.add(metadeDeBaixo(ev, div) ? 'alvo-abaixo' : 'alvo-acima');
        },
        ondragleave: () => div.classList.remove('alvo-acima', 'alvo-abaixo'),
        ondrop: (ev) => {
          ev.preventDefault(); limparAlvos();
          if (!arrastado || arrastado === el.id) return;
          const elems = store.estado().doc.elementos;
          const de = elems.findIndex((x) => x.id === arrastado);
          let para = elems.findIndex((x) => x.id === el.id) + (metadeDeBaixo(ev, div) ? 1 : 0);
          if (de < para) para -= 1;               // índice final após retirar o arrastado
          if (de !== para) {
            const erro = C.despachar(store, { tipo: 'reordenar', id: arrastado, nova_posicao: para });
            if (erro && E.barraStatus) E.barraStatus.mensagem('Reordenar: ' + erro, 'erro');
          }
        },
      },
      amostra(el), h('span.nome', null, el.id),
      prob ? h('span.problema.' + prob, { title: prob === 'erro' ? 'tem erro de validação' : 'tem aviso de validação' }) : null,
      h('span.meta', null, C.metaElemento(el, est.doc.rotulos)));
      if (sel) div.classList.add('sel');
      return div;
    }
    function metadeDeBaixo(ev, div) { const r = div.getBoundingClientRect(); return ev.clientY > r.top + r.height / 2; }
    function limparAlvos() { container.querySelectorAll('.alvo-acima, .alvo-abaixo').forEach((n) => n.classList.remove('alvo-acima', 'alvo-abaixo')); }

    function desenhar() {
      const est = store.estado();
      const problemas = new Map();
      for (const p of est.validacao || []) {
        if (!p.elemento) continue;
        if (p.nivel === 'erro' || !problemas.has(p.elemento)) problemas.set(p.elemento, p.nivel);
      }
      const grupos = { planta: [], regioes: [], fixas: [] };
      est.doc.elementos.forEach((el, i) => grupos[C.grupoElemento(el)].push(item(el, est, problemas, i)));
      const botaoNovo = h('button.acao-h3', { title: 'Novo elemento', onclick: () => { menuNovo = !menuNovo; desenhar(); } },
                          menuNovo ? '×' : '+');
      C.redesenhar(container, () => [
        C.cabecalho('Elementos', botaoNovo),
        menuNovo ? h('div.menu-novo', null, NOVOS.map(([id, ic, rot]) => h('button', {
          disabled: !(E.ferramentas && E.ferramentas.obter(id)), title: 'ativa a ferramenta',
          onclick: () => { menuNovo = false; store.ui({ ferramenta: id }); } }, h('span', null, ic), rot))) : null,
        h('div.arvore', null,
          est.doc.elementos.length === 0
            ? h('div.vazio', null, 'Nenhum elemento. Abra a imagem da planta, calibre a escala (K) e desenhe o contorno (C); ',
                'ou importe uma instância existente.')
            : [grupos.planta.length ? [h('div.grp', null, 'Planta'), grupos.planta] : null,
               grupos.regioes.length ? [h('div.grp', null, 'Regiões de câmera'), grupos.regioes] : null,
               grupos.fixas.length ? [h('div.grp', null, 'Câmeras fixas'), grupos.fixas] : null]),
      ]);
    }

    desenhar();
    store.assinar((e, a) => {
      if (e.doc !== a.doc || e.selecao !== a.selecao || e.validacao !== a.validacao) desenhar();
      else if (e.ferramenta !== a.ferramenta && menuNovo) { menuNovo = false; desenhar(); }
    });
  }

  (E.paineis = E.paineis || {}).elementos = { montar };
})();
