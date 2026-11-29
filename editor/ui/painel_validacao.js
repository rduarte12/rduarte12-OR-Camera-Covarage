/* Editor de plantas — ui/painel_validacao.js
 * Lista estado.validacao (Problema[],; recalculada pelo store a cada comando) e as contagens de
 * validacao.resumo(doc). Clicar num problema com `elemento` seleciona o elemento. Exportar fica bloqueado
 * enquanto houver erro (o botão do topo reflete isso, ui/app.js).
 * Autoridade final: python scripts/validar_instancia.py <arquivo>.
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});
  const C = E.comum;
  const { h } = C;

  const ROTULO = { erro: 'ERRO', aviso: 'AVISO' };

  function montar(container, store) {
    function linhaProblema(p) {
      return h('div.vrow' + (p.elemento ? '.clicavel' : ''), {
        title: (p.elemento ? `${p.elemento}: ` : '') + p.mensagem + (p.elemento ? ' (clique para selecionar)' : ''),
        onclick: p.elemento ? () => store.ui({ selecao: [p.elemento] }) : null },
        h('span.tag.' + p.nivel, null, ROTULO[p.nivel] || p.nivel),
        h('span.msg', null, (p.elemento ? `${p.elemento}: ` : '') + p.mensagem),
        h('span.codigo', null, `${p.codigo}${E.tipos.CODIGOS[p.codigo] ? ' ' + E.tipos.CODIGOS[p.codigo] : ''}`));
    }

    function desenhar() {
      const est = store.estado();
      const ps = est.validacao || [];
      const erros = ps.filter((p) => p.nivel === 'erro'), avisos = ps.filter((p) => p.nivel !== 'erro');
      const r = C.tentar(() => E.validacao.resumo(est.doc));
      const hh = est.doc.instancia.discretizacao.h;
      const stat = (valor, rotulo, dica) => h('div.stat', { title: dica }, h('b', null, valor), h('span', null, rotulo));
      const indisponivel = ps.some((p) => p.codigo === 'V00');
      C.redesenhar(container, () => [
        h('h3', null, h('span', null, 'Validação'), h('span', null,
          `${erros.length} erro(s) · ${avisos.length} aviso(s) · atualiza a cada edição`)),
        h('div.vlista', null,
          erros.map(linhaProblema), avisos.map(linhaProblema),
          h('div.vrow', null,
            indisponivel ? h('span.tag.aviso', null, '—') : h('span.tag.' + (erros.length ? 'erro' : 'ok'), null, erros.length ? 'BLOQ.' : 'OK'),
            h('span.msg', null, indisponivel ? 'Validação do núcleo indisponível'
              : erros.length ? `${erros.length} erro(s): exportação bloqueada até corrigir`
                             : `0 erros · exportação liberada${avisos.length ? ` (${avisos.length} aviso(s))` : ''}`),
            h('span.codigo', null, 'V01–V14'))),
        h('div.stats', null,
          stat(r ? C.fmtMilhar(r.n_posicoes) : '—', 'posições |L|', 'número de posições candidatas geradas (originais, como posicoes.py)'),
          stat(r ? C.fmtMilhar(r.soma_U_kappa) + (r.n_cameras_fixas ? ` + ${r.n_cameras_fixas} fixa${r.n_cameras_fixas > 1 ? 's' : ''}` : '') : '—',
               'Σ U·κ (máx. câmeras)',
               r && r.n_cameras_fixas ? `câmeras fixas: ${r.n_cameras_fixas} (custo fixo ${r.custo_fixo}), sempre instaladas` : null),
          stat(r ? C.fmt(r.area_P, 1).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' m²' : '—', 'área livre P'),
          stat(r ? '≈ ' + C.fmtMilhar(r.n_quadrados_estimado) : '—', `quadrados (h = ${C.fmt(hh)})`, 'estimativa área/h²; o número exato vem do pré-processamento do solver')),
      ]);
    }
    desenhar();
    store.assinar((e, a) => { if (e.validacao !== a.validacao || e.doc !== a.doc) desenhar(); });
  }

  (E.paineis = E.paineis || {}).validacao = { montar };
})();
