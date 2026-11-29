/* Editor de plantas — ui/painel_escala.js
 * Mostra e ajusta a calibração: k = d / |p2 − p1| (m/px) e origem (px). Editar a distância de
 * referência ou a origem gera `definir_calibracao`; se já houver geometria, o painel pergunta
 * "mover a geometria junto com a imagem" ou "só a imagem" antes de despachar.
 * Os dois pontos p1/p2 são definidos pela ferramenta Calibrar (tecla K).
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});
  const C = E.comum;
  const { h } = C;

  /** Nova calibração a partir da atual, com distância e/ou origem trocadas. Puro. */
  function recalibrar(cal, { distancia_m, origem_px }) {
    const d = distancia_m ?? cal.distancia_m;
    const px = Math.hypot(cal.p2_px[0] - cal.p1_px[0], cal.p2_px[1] - cal.p1_px[1]);
    return { ...cal, distancia_m: d, m_por_px: d / px, origem_px: origem_px ?? cal.origem_px };
  }

  function montar(container, store) {
    let pendente = null;   // calibração aguardando a escolha "mover geometria?"

    function aplicar(cal, mover) {
      pendente = null;
      const erro = C.despachar(store, { tipo: 'definir_calibracao', calibracao: cal, mover_geometria: mover });
      if (erro && E.barraStatus) E.barraStatus.mensagem('Calibração: ' + erro, 'erro');
      desenhar();
    }
    function propor(cal) {
      if (store.estado().doc.elementos.length === 0) aplicar(cal, false);
      else { pendente = cal; desenhar(); }
    }

    function desenhar() {
      const { doc } = store.estado();
      const cal = doc.calibracao;
      const img = doc.imagem;
      const corpo = [];
      if (!cal) {
        corpo.push(h('div.vazio', null, img
          ? 'Sem calibração: use a ferramenta Calibrar (K), clique nas duas pontas de uma cota conhecida e informe a distância real.'
          : 'Sem imagem: 1 unidade = 1 m. Abra a imagem da planta para calibrar.'));
      } else {
        const px = Math.hypot(cal.p2_px[0] - cal.p1_px[0], cal.p2_px[1] - cal.p1_px[1]);
        corpo.push(
          C.linha('m por pixel', C.campo('k', C.fmt(cal.m_por_px, 6), null, { somenteLeitura: true,
            title: `k = ${cal.distancia_m} m / ${px.toFixed(3)} px = ${cal.m_por_px}` })),
          C.linha('referência', C.campo('distancia', C.numParaCampo(cal.distancia_m), (t) => {
            const d = C.lerNumero(t);
            if (!(d > 0)) return 'distância deve ser > 0 (m)';
            propor(recalibrar(cal, { distancia_m: d }));
          }), `distância real entre p1 = (${cal.p1_px.join(', ')}) px e p2 = (${cal.p2_px.join(', ')}) px, em metros`),
          C.linha('origem (0; 0)', C.campo('origem', `${C.numParaCampo(cal.origem_px[0])}; ${C.numParaCampo(cal.origem_px[1])}`, (t) => {
            const partes = t.split(/[;\s]+/).filter(Boolean).map(C.lerNumero);
            if (partes.length !== 2 || partes.some((v) => !Number.isFinite(v))) return 'use "x; y" em pixels da imagem';
            propor(recalibrar(cal, { origem_px: partes }));
          }, { title: 'pixel da imagem que vira (0; 0) no mundo; formato "x; y"' }), 'px da imagem'),
        );
      }
      if (pendente) {
        corpo.push(h('div.note.aviso', null,
          'Já existe geometria desenhada. Ao mudar a escala/origem:',
          h('div.acoes', null,
            h('button.btn.pequeno', { onclick: () => aplicar(pendente, true), title: 'aplica a mesma semelhança aos elementos (ficam sobre a imagem)' }, 'mover geometria junto'),
            h('button.btn.pequeno', { onclick: () => aplicar(pendente, false), title: 'mantém as coordenadas em metros; só a imagem muda' }, 'só a imagem'),
            h('button.btn.pequeno', { onclick: () => { pendente = null; desenhar(); } }, 'cancelar'))));
      }
      if (img) {
        corpo.push(h('div.note', { title: 'SHA-256 dos bytes da imagem: ' + img.sha256 },
          h('b', null, img.nome_arquivo), ` · ${img.largura_px}×${img.altura_px} px`, h('br'),
          `sha256 ${String(img.sha256).slice(0, 12)}…`, img.dados ? '' : ' · imagem não carregada (projeto sem imagem embutida)'));
      }
      C.redesenhar(container, () => [C.cabecalho('Escala'), h('div.prop', null, corpo)]);
    }
    desenhar();
    store.assinar((e, a) => { if (e.doc.calibracao !== a.doc.calibracao || e.doc.imagem !== a.doc.imagem ||
                                  (e.doc.elementos.length === 0) !== (a.doc.elementos.length === 0)) desenhar(); });
  }

  (E.paineis = E.paineis || {}).escala = { montar, recalibrar };
})();
