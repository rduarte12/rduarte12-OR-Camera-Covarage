/* Editor de plantas — ui/solver.js  (integração editor ↔ solver)
 * Botão "Calcular fronteira": envia a instância (o mesmo texto que "Exportar JSON do solver" baixaria) ao
 * servidor local scripts/servidor_editor.py, que roda scripts/rodar_fronteira.py e devolve log e resultados.
 * Em file:// (sem servidor) o diálogo explica como abrir o editor pelo servidor; o resto do editor não muda.
 *
 * Resultado: botões dos destaques (incl. menor custo com cobertura >= α·F), lista com todos os pontos
 * do degrau e, para o ponto escolhido, o mapa (POST /api/mapa -> scripts/gerar_mapa.py) e as câmeras por
 * tipo (nome cadastrado, quantidade; ao expandir, ponto e ângulo de cada instalação).
 *
 * API: Editor.solver.abrir(store)  — abre o diálogo #dialogo-solver
 *      Editor.solver.disponivel()  -> Promise<boolean>  (servidor respondeu /api/estado)
 * Rastreabilidade: o diálogo mostra o comando equivalente no terminal, o SHA-256 da instância (conferido
 * pelo servidor) e a pasta de saída; o mesmo registro vai para <pasta>/trabalho_editor.json.
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});
  const MODOS = [['exato', 'exato (fronteira completa)'], ['balanceada', 'só a solução balanceada'],
                 ['grade', 'grade de orçamentos']];
  const ROTULO_DESTAQUE = { maior_cobertura: 'maior cobertura', balanceada: 'balanceada', menor_orcamento: 'menor orçamento' };
  const POLL_MS = 1000;
  const viaServidor = () => location.protocol === 'http:' || location.protocol === 'https:';
  let timer = null, store = null;
  const opcoes = { modo: 'exato', processos: '', limite_tempo: '' };

  async function api(caminho, corpo) {
    const r = await fetch(caminho, corpo === undefined ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({ erro: `resposta inválida (${r.status})` }));
    if (!r.ok) throw new Error(j.erro || `HTTP ${r.status}`);
    return j;
  }
  async function disponivel() {
    if (!viaServidor()) return false;
    try { return (await api('/api/estado')).servidor === 'servidor_editor'; } catch (e) { return false; }
  }

  const $ = (id) => document.getElementById(id);
  const h = (...a) => E.comum.h(...a);
  const fmt = (x, d = 3) => (x === '' || x == null ? '—' : E.comum.fmt(Number(x), d));

  function corpo(...filhos) { $('dialogo-solver-corpo').replaceChildren(h('h4', null, 'Calcular fronteira custo × cobertura'), ...filhos.flat().filter((f) => f != null)); }

  function telaSemServidor() {
    corpo(
      h('p', null, 'O editor foi aberto direto do arquivo (', h('code', null, 'file://'), '), sem acesso ao Python. ',
        'Para calcular a fronteira daqui, feche esta aba e abra o editor pelo servidor local, a partir da raiz do repositório:'),
      h('pre.solver-log', null, 'python scripts/servidor_editor.py'),
      h('p', null, 'Ele abre ', h('code', null, 'http://127.0.0.1:8765/'), ' no navegador. Desenhar, salvar e exportar continuam iguais.'),
      h('p', null, 'Alternativa manual: exporte o JSON e rode ', h('code', null, 'python scripts/rodar_fronteira.py --instancia <arquivo>.json'), '.'));
  }

  function campo(rotulo, el, dica) { return h('label.solver-campo', { title: dica || '' }, h('span', null, rotulo), el); }

  function telaFormulario(aviso) {
    const doc = store.estado().doc;
    const erros = E.validacao.validar(doc).filter((p) => p.nivel === 'erro');
    const sel = h('select.in', { onchange: (ev) => { opcoes.modo = ev.target.value; } },
      MODOS.map(([v, r]) => h('option', { value: v, selected: v === opcoes.modo }, r)));
    const proc = h('input.in', { type: 'number', min: 1, step: 1, value: opcoes.processos, placeholder: 'sequencial',
      oninput: (ev) => { opcoes.processos = ev.target.value; } });
    const lim = h('input.in', { type: 'number', min: 1, step: 1, value: opcoes.limite_tempo, placeholder: 'do solver.yaml',
      oninput: (ev) => { opcoes.limite_tempo = ev.target.value; } });
    corpo(
      aviso ? h('p.solver-erro', null, aviso) : null,
      erros.length ? h('p.solver-erro', null, `${erros.length} erro(s) de validação: corrija antes de calcular (painel Validação). `,
        erros.slice(0, 3).map((p) => `${p.codigo} ${p.mensagem}`).join('; ')) : null,
      h('p', null, 'Instância: ', h('b', null, doc.instancia.nome || 'planta'),
        '. O editor envia o mesmo JSON de "Exportar" ao servidor, que roda ', h('code', null, 'scripts/rodar_fronteira.py'), '.'),
      h('div.solver-form', null,
        campo('Modo', sel, '--modo'),
        campo('Processos', proc, '--processos: orçamentos em paralelo (balanceada). Vazio = sequencial'),
        campo('Limite por PLI (s)', lim, '--limite-tempo: segundos por P(B)/Q. Vazio = configs/solver.yaml')),
      h('div.dialogo-botoes', null,
        h('button.btn.pri', { type: 'button', disabled: erros.length > 0, onclick: iniciar }, '▶ Calcular')));
  }

  async function iniciar() {
    const doc = store.estado().doc;
    let texto;
    try { texto = E.exportar.serializarInstancia(E.exportar.paraInstancia(doc)); }
    catch (e) { return telaFormulario(`Não foi possível gerar a instância: ${e.message}`); }
    const sha256 = E.exportar.sha256(texto);
    const op = { modo: opcoes.modo };
    if (opcoes.processos !== '') op.processos = Number(opcoes.processos);
    if (opcoes.limite_tempo !== '') op.limite_tempo = Number(opcoes.limite_tempo);
    try {
      const t = await api('/api/fronteira', { instancia_texto: texto, sha256, opcoes: op });
      E.arquivos.sessao.ultima_exportacao = { arquivo: t.instancia, sha256_arquivo: t.sha256_instancia };
      mostrar(t); acompanhar();
    } catch (e) { telaFormulario(`Servidor recusou: ${e.message}`); }
  }

  function acompanhar() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!$('dialogo-solver').open) return;          // retoma ao reabrir
      try {
        const { trabalho } = await api('/api/estado');
        mostrar(trabalho);
        if (trabalho && trabalho.estado === 'rodando') acompanhar();
      } catch (e) { corpo(h('p.solver-erro', null, `Sem resposta do servidor: ${e.message}. Ele ainda está rodando?`)); }
    }, POLL_MS);
  }

  function rastreio(t) {
    return h('details.solver-rastreio', null, h('summary', null, 'Reprodução e rastreabilidade'),
      h('p', null, 'Comando equivalente no terminal:'), h('pre.solver-log', null, t.comando),
      h('p', null, 'Instância: ', h('code', null, t.instancia), ' · SHA-256 ', h('code', null, t.sha256_instancia)),
      h('p', null, 'Log: ', h('code', null, t.log_arquivo), ' · início ', t.inicio, ' · código de saída ', String(t.codigo_saida ?? '—')));
  }

  // ---------- resultado: destaques, escolha de ponto, mapa e câmeras por tipo ----------
  const ORDEM_DESTAQUE = ['menor_orcamento', 'balanceada', 'cobertura_alfa', 'maior_cobertura'];
  const rotuloDestaque = (k, r) => (k === 'cobertura_alfa'
    ? `cobertura ≥ ${fmt(100 * (r.alfa_C ?? 0.99), 0)}% da máxima` : ROTULO_DESTAQUE[k] || k);
  const papeis = (p, r) => String(p.destaque || '').split('+').filter(Boolean).map((k) => rotuloDestaque(k, r));
  const pct = (f, d = 1) => `${fmt(100 * Number(f), d)}%`;
  let sel = { id: null, it: null };          // ponto selecionado (por trabalho)

  function tabela(pontos, r, aoClicar) {
    const cab = ['B', 'custo', 'cobertura f1', 'f1 visível', 'câmeras', 'status', 'destaque'];
    return h('table.solver-tabela', null,
      h('thead', null, h('tr', null, cab.map((c) => h('th', null, c)))),
      h('tbody', null, pontos.map((p) => h('tr', {
        class: [p.destaque ? 'destaque' : '', String(p.iteracao) === String(sel.it) ? 'selecionado' : ''].join(' ').trim() || null,
        title: 'Clique para ver o mapa e as câmeras deste ponto', onclick: () => aoClicar(p.iteracao) },
        h('td', null, fmt(p.B, 0)), h('td', null, fmt(p.custo_f2, 0)), h('td', null, fmt(p.cobertura_f1, 4)),
        h('td', null, fmt(p.cobertura_vis_f1vis, 4)), h('td', null, p.n_cameras), h('td', null, p.status_P),
        h('td', null, papeis(p, r).join(' = '))))));
  }

  /** Câmeras de um ponto agrupadas por tipo (nome cadastrado), com posição e ângulo de cada uma. */
  function detalheCameras(r, it) {
    const cams = (r.instalacoes || {})[String(it)] || [];
    const tipos = r.tipos || [];
    const un = r.unidade ? ` ${r.unidade}` : '';
    const nomeTipo = (c) => c.tipo_nome || (tipos[c.tipo] && tipos[c.tipo].nome) || `Tipo ${c.tipo}`;
    const ponto = (c) => (c.ponto ? `(${fmt(c.ponto[0], 2)}; ${fmt(c.ponto[1], 2)})` : `posição #${c.posicao}`);
    // posições com mais de uma câmera (escolhidas + fixas no mesmo ponto não entram: fixas não têm índice de posição)
    const porPos = new Map();
    for (const c of cams) { if (!porPos.has(c.posicao)) porPos.set(c.posicao, []); porPos.get(c.posicao).push(c); }
    const compartilhadas = [...porPos.values()].filter((v) => v.length > 1);
    const grupos = new Map();
    for (const c of cams) { const n = nomeTipo(c); if (!grupos.has(n)) grupos.set(n, { t: c.tipo, cams: [] }); grupos.get(n).cams.push(c); }
    const ordenados = [...grupos.entries()].sort((a, b) => a[1].t - b[1].t);
    const fixas = r.cameras_fixas || [];
    const custoTot = cams.reduce((s, c) => s + (c.custo ?? 0), 0);
    const linhaTab = (c, i) => {
      const outras = porPos.get(c.posicao).filter((o) => o !== c);
      return h('tr', { class: outras.length ? 'compartilhada' : null },
        h('td', null, i + 1), h('td', null, ponto(c) + (c.ponto ? un : '')), h('td', null, c.regiao ?? '—'),
        h('td', null, `${fmt(c.theta, 1)}°`),
        h('td', null, outras.length ? outras.map((o) => `${nomeTipo(o)} a ${fmt(o.theta, 1)}°`).join(', ') : '—'));
    };
    const cabTab = h('thead', null, h('tr', null, ['#', 'ponto (x; y)', 'região', 'ângulo θ', 'outras câmeras no mesmo ponto'].map((c) => h('th', null, c))));
    return h('div.solver-cameras', null,
      h('h5', null, `Câmeras instaladas: ${cams.length}`, fixas.length ? ` + ${fixas.length} fixa(s)` : '',
        cams.length && cams[0].custo != null ? ` · custo das escolhidas ${fmt(custoTot, 0)}` : ''),
      cams.length === 0 ? h('p', null, 'Nenhuma câmera escolhida neste ponto.') : null,
      ordenados.map(([nome, g]) => {
        const tp = tipos[g.t];
        return h('details.solver-tipo', null,
          h('summary', null, h('b', null, nome), ` — ${g.cams.length} câmera(s)`,
            tp ? h('span.solver-suave', null, ` · FOV ${fmt(tp.fov, 0)}° · alcance ${fmt(tp.alcance, 2)}${un} · custo unitário ${fmt(tp.custo, 0)}`) : null),
          h('table.solver-tabela', null, cabTab.cloneNode(true),
            h('tbody', null, g.cams.slice().sort((a, b) => a.posicao - b.posicao || a.theta - b.theta).map(linhaTab))));
      }),
      fixas.length ? h('details.solver-tipo', null,
        h('summary', null, h('b', null, 'Câmeras fixas'), ` — ${fixas.length} (sempre instaladas, fora da otimização)`),
        h('table.solver-tabela', null,
          h('thead', null, h('tr', null, ['id', 'tipo', 'ponto (x; y)', 'ângulo θ'].map((c) => h('th', null, c)))),
          h('tbody', null, fixas.map((f) => h('tr', null, h('td', null, f.id), h('td', null, f.tipo_nome || `Tipo ${f.tipo}`),
            h('td', null, `(${fmt(f.ponto[0], 2)}; ${fmt(f.ponto[1], 2)})${un}`), h('td', null, `${fmt(f.theta, 1)}°`)))))) : null,
      cams.length ? h('p.solver-suave', null, compartilhadas.length
        ? `${compartilhadas.length} ponto(s) com mais de uma câmera: ` + compartilhadas.map((v) => `${ponto(v[0])} → ${v.map((c) => `${nomeTipo(c)} ${fmt(c.theta, 0)}°`).join(' + ')}`).join('; ')
        : 'Nenhum ponto tem mais de uma câmera.') : null,
      h('p.solver-suave', null, 'θ: direção do eixo da câmera em graus, sentido anti-horário a partir do eixo +x da planta. ',
        'Linhas destacadas: câmeras que dividem o ponto com outra.'));
  }

  function telaResultado(t) {
    const r = t.resultado, u = (n) => `${r.url}/${n}?v=${t.id}`;
    const bal = r.pontos.find((p) => String(p.destaque || '').split('+').includes('balanceada'));
    const porIt = new Map(r.pontos.map((p) => [String(p.iteracao), p]));
    const dest = r.destaques || {};
    if (sel.id !== t.id) {
      const padrao = (dest.balanceada || dest.cobertura_alfa || dest.maior_cobertura || {}).iteracao ?? (r.pontos[0] || {}).iteracao;
      sel = { id: t.id, it: padrao == null ? null : String(padrao) };
    }
    const ordenados = r.pontos.slice().sort((a, b) => Number(a.custo_f2) - Number(b.custo_f2) || Number(a.cobertura_f1) - Number(b.cobertura_f1));
    const descr = (p) => `custo ${fmt(p.custo_f2, 0)} · ${pct(p.cobertura_f1)} · ${p.n_cameras} câmera(s)` +
      (papeis(p, r).length ? ` — ${papeis(p, r).join(' = ')}` : '') + (p.status_P === '-' ? ((r.cameras_fixas || []).length ? ' — só as fixas' : ' — sem câmeras') : '');
    const painel = h('div.solver-detalhe#solver-detalhe');

    function escolher(it) {
      sel.it = String(it);
      const p = porIt.get(sel.it);
      for (const tr of document.querySelectorAll('#dialogo-solver-corpo .solver-tabela.pontos tbody tr'))
        tr.classList.toggle('selecionado', tr.dataset.it === sel.it);
      const lista = document.getElementById('solver-lista-pontos');
      if (lista) lista.value = sel.it;
      if (!p) return painel.replaceChildren(h('p', null, 'Selecione um ponto.'));
      const imgBox = h('div.solver-mapa-box', null, h('p.solver-suave', null, 'Gerando o mapa deste ponto…', h('span.solver-girando')));
      painel.replaceChildren(
        h('h4', null, `Ponto ${p.iteracao}: ${descr(p)}`),
        h('div.solver-detalhe-grade', null, imgBox, detalheCameras(r, p.iteracao)));
      const pedido = sel.it;
      api('/api/mapa', { pasta: r.pasta, iteracao: Number(p.iteracao) }).then((m) => {
        if (sel.it !== pedido) return;
        imgBox.replaceChildren(h('a', { href: `${m.url}?v=${t.id}`, target: '_blank' },
          h('img.solver-fig', { src: `${m.url}?v=${t.id}`, alt: `mapa do ponto ${p.iteracao}` })),
        h('p.solver-suave', null, 'Reproduzir: ', h('code', null, m.comando)));
      }).catch((e) => { if (sel.it === pedido) imgBox.replaceChildren(h('p.solver-erro', null, `Mapa indisponível: ${e.message}`)); });
    }

    const lista = h('select.in#solver-lista-pontos', { size: Math.min(8, Math.max(2, ordenados.length)),
      onchange: (ev) => escolher(ev.target.value) },
      ordenados.map((p) => h('option', { value: String(p.iteracao), selected: String(p.iteracao) === sel.it }, descr(p))));
    const botoesDest = ORDEM_DESTAQUE.filter((k) => dest[k]).map((k) => {
      const d = dest[k];
      return h('button.btn.solver-dest', { type: 'button', onclick: () => escolher(d.iteracao),
        title: k === 'cobertura_alfa' ? (r.cobertura_alfa_exato ? 'menor custo provado (fronteira exata ou Q(α·F) ótimo)'
          : 'menor custo entre os pontos avaliados (limite superior: use o modo exato para o mínimo provado)') : '' },
        h('b', null, rotuloDestaque(k, r)), h('br'), `custo ${fmt(d.custo, 0)} · ${pct(d.f1)}`);
    });
    const tab = tabela(r.pontos, r, escolher);
    tab.classList.add('pontos');
    [...tab.querySelectorAll('tbody tr')].forEach((tr, i) => { tr.dataset.it = String(r.pontos[i].iteracao); });
    requestAnimationFrame(() => { if (sel.it != null && document.getElementById('solver-detalhe') === painel) escolher(sel.it); });
    const alfa = dest.cobertura_alfa;
    return [
      h('p.solver-ok', null, `Concluído em ${fmt(t.duracao_s, 1)} s · modo ${r.modo} · ${r.pontos.length} pontos · `,
        r.fronteira_exata ? 'fronteira exata' : 'não é a fronteira completa', ' · hash dos dados ', h('code', null, r.hash_dados)),
      r.modo === 'balanceada' && bal ? h('p.solver-resposta', null, h('b', null, 'Solução balanceada: '),
        `custo ${fmt(bal.custo_f2, 0)}, cobertura ${fmt(100 * bal.cobertura_f1, 1)}% com ${bal.n_cameras} câmera(s). `,
        'Os demais pontos do gráfico e da tabela são só os orçamentos que a busca avaliou para chegar nela; ',
        'para a curva completa, use o modo exato.') : null,
      !r.fronteira_exata && r.modo !== 'balanceada' ? h('p.solver-resposta', null,
        `Modo ${r.modo}: os pontos são os orçamentos avaliados, não a fronteira completa (para ela, use o modo exato).`) : null,
      alfa ? h('p.solver-resposta', null, h('b', null, `Cobertura quase total (≥ ${fmt(100 * (r.alfa_C ?? 0.99), 0)}% da máxima): `),
        `custo ${fmt(alfa.custo, 0)}, cobertura ${pct(alfa.f1)}`,
        dest.maior_cobertura ? ` (a máxima, ${pct(dest.maior_cobertura.f1)}, custa ${fmt(dest.maior_cobertura.custo, 0)})` : '',
        r.cobertura_alfa_exato ? '. Custo mínimo provado.' : '. Menor custo entre os pontos avaliados (limite superior).') : null,
      h('img.solver-fig', { src: u('fronteira.png'), alt: 'fronteira de Pareto' }),
      h('h4', null, 'Opções'),
      h('div.solver-destaques', null, botoesDest),
      h('div.solver-escolha', null,
        h('label', { for: 'solver-lista-pontos' }, `Outros pontos do degrau (${ordenados.length}, por custo):`), lista),
      painel,
      h('details', null, h('summary', null, 'Tabela completa da fronteira'), tab),
      h('p', null, 'Pasta: ', h('code', null, r.pasta), ' · arquivos: ',
        r.arquivos.map((n, i) => [i ? ', ' : '', h('a', { href: u(n), target: '_blank' }, n)])),
    ];
  }

  function mostrar(t) {
    if (!t) return telaFormulario();
    const log = h('pre.solver-log.solver-log-alto', null, (t.log || []).join('\n') || '(aguardando saída do solver…)');
    const botoes = h('div.dialogo-botoes', null,
      t.estado === 'rodando'
        ? h('button.btn', { type: 'button', onclick: async () => { await api('/api/cancelar', {}).catch(() => {}); acompanhar(); } }, '■ Cancelar')
        : h('button.btn.pri', { type: 'button', onclick: () => telaFormulario() }, '↻ Novo cálculo'));
    if (t.estado === 'rodando') {
      corpo(h('p', null, `Calculando… ${fmt(t.duracao_s, 0)} s`, h('span.solver-girando')), log, rastreio(t), botoes);
    } else if (t.estado === 'concluido') {
      corpo(...telaResultado(t), h('details', null, h('summary', null, 'Log do solver'), log), rastreio(t), botoes);
    } else {
      corpo(h('p.solver-erro', null, t.estado === 'cancelado' ? 'Cálculo cancelado.' : `O solver terminou com erro (código ${t.codigo_saida}). Veja o log:`),
        log, rastreio(t), botoes);
    }
    requestAnimationFrame(() => { for (const el of document.querySelectorAll('.solver-log-alto')) el.scrollTop = el.scrollHeight; });
  }

  async function abrir(s) {
    store = s;
    const dlg = $('dialogo-solver');
    corpo(h('p', null, 'Procurando o servidor local…'));
    if (!dlg.open) dlg.showModal();
    if (!(await disponivel())) return telaSemServidor();
    const { trabalho } = await api('/api/estado');
    if (trabalho && trabalho.estado === 'rodando') { mostrar(trabalho); return acompanhar(); }
    // último cálculo só é mostrado se for desta mesma planta (mesmo SHA-256 da instância); senão, formulário
    let sha = null;
    try { sha = E.exportar.sha256(E.exportar.serializarInstancia(E.exportar.paraInstancia(store.estado().doc))); } catch (e) { /* com erro de validação */ }
    mostrar(trabalho && trabalho.sha256_instancia === sha ? trabalho : null);
  }

  E.solver = { abrir, disponivel };
})();
