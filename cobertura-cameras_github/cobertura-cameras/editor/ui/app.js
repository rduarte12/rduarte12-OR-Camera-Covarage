/* Editor de plantas — ui/app.js
 * Bootstrap: cria o store, monta a vista e os painéis, a barra de ferramentas, a barra do
 * topo (menus e botões de arquivo), a barra de status e os atalhos globais. Tolera módulos ainda em stub.
 *
 * Ids internos de DOM (os 12 ids de seção do index.html são fixos):
 *   botões  btn-desfazer, btn-refazer, btn-abrir-imagem, btn-abrir-projeto, btn-salvar-projeto,
 *           btn-importar-instancia, btn-exportar-instancia, btn-calcular-fronteira, ferr-<id da ferramenta>
 *   entradas entrada-imagem, entrada-projeto, entrada-instancia, opcao-embutir-imagem
 *   status  status-ferramenta, status-cursor, status-snap, status-zoom, status-mensagem, status-versao
 *   outros  estado-arquivo, menus, dialogo, dialogo-corpo, dialogo-solver, dialogo-solver-corpo (ui/solver.js)
 *
 * Barra de status: assina E.vista.aoStatus ({ferramenta, dica, cursor_m, snap, zoom_pct}).
 * Mensagens para o usuário (qualquer módulo de ui): Editor.barraStatus
 *   .mensagem(texto, nivel = "info" | "ok" | "aviso" | "erro", ms = 6000)
 *   .definir({dica?, cursor?: [x, y] m | null, snap?})   // alternativa a aoStatus; opcional
 */
(function () {
  'use strict';
  const E = globalThis.Editor;

  const ICONES = { selecionar: '↖', mover_vista: '✋', calibrar: '📏', contorno: '⬠', obstaculo: '▨', poste: '◉',
                   parede: '▬', teto: '▦', camera_fixa: '◭', medir: '↔' };
  const SEPARAR_DEPOIS = new Set(['calibrar', 'camera_fixa']);
  /** Dica padrão por ferramenta (a vista pode trocar por Editor.barraStatus.definir({dica})). */
  const DICAS = {
    selecionar: 'clique para selecionar · Ctrl/Shift soma à seleção · Del remove',
    mover_vista: 'arraste para mover · roda do mouse = zoom',
    calibrar: 'clique nas duas pontas de uma cota conhecida e informe a distância',
    contorno: 'clique os vértices · Enter conclui · Backspace desfaz o último · Esc cancela',
    obstaculo: 'clique os vértices · Enter conclui · Esc cancela',
    poste: 'clique no centro e arraste o raio · Esc cancela',
    parede: 'clique sobre uma parede (snap em aresta/vértice) e no 2º ponto da mesma parede · Alt inverte · Esc cancela',
    teto: 'arraste um retângulo · Esc cancela',
    camera_fixa: 'clique no ponto e arraste para θ · Shift = múltiplos de 15° · Esc cancela',
    medir: 'clique em dois pontos para medir a distância',
  };

  function docInicial() {
    try { return E.documento.novoDocumento(); }
    catch (e) {
      console.warn('[editor] documento em stub; usando documento vazio literal:', e.message);
      return { formato: 'editor-planta', versao_formato: E.tipos.VERSAO_FORMATO, versao_editor: E.tipos.VERSAO_EDITOR,
               instancia: JSON.parse(JSON.stringify(E.tipos.INSTANCIA_PADRAO)), imagem: null, calibracao: null,
               elementos: [], rotulos: {}, ultima_exportacao: null };
    }
  }
  function tentar(rotulo, fn) { try { return fn(); } catch (e) { console.warn(`[editor] ${rotulo}:`, e.message); return undefined; } }

  window.addEventListener('DOMContentLoaded', () => {
    const $ = (id) => document.getElementById(id);
    const { h } = E.comum;
    const store = E.criarStore(docInicial());
    E.store = store;
    const sessao = E.arquivos.sessao;
    sessao.doc_salvo = store.estado().doc;          // documento novo = nada a salvar

    // ---------- barra de status ----------
    const status = { dica: null, cursor: null, snap: null, zoom_pct: null };
    let timerMsg = null;
    function desenharStatus() {
      const est = store.estado();
      const f = E.ferramentas.obter(est.ferramenta);
      const rot = f ? f.rotulo : (E.ferramentas.ORDEM.find((x) => x[0] === est.ferramenta) || [, est.ferramenta])[1];
      $('status-ferramenta').replaceChildren('Ferramenta: ', h('b', null, rot), ' — ' + (status.dica || DICAS[est.ferramenta] || ''));
      $('status-cursor').textContent = status.cursor ? `cursor (${E.comum.fmt(status.cursor[0])}; ${E.comum.fmt(status.cursor[1])}) m` : '';
      $('status-snap').textContent = status.snap ? `snap: ${status.snap}` : '';
      // zoom da vista = px de tela por px de imagem (ui/vista.js); zoom_pct vem de E.vista.aoStatus
      $('status-zoom').textContent = Number.isFinite(status.zoom_pct) ? `zoom ${E.comum.fmt(status.zoom_pct, 0)}%` : '';
    }
    E.barraStatus = {
      definir(campos) {
        for (const k of ['dica', 'cursor', 'snap']) if (k in campos) status[k] = campos[k];
        desenharStatus();
      },
      mensagem(texto, nivel = 'info', ms = 6000) {
        const el = $('status-mensagem');
        el.textContent = texto; el.className = nivel; el.title = texto;
        clearTimeout(timerMsg);
        if (ms > 0) timerMsg = setTimeout(() => { el.textContent = ''; el.className = ''; el.title = ''; }, ms);
        (nivel === 'erro' ? console.warn : console.info)('[editor]', texto);
      },
    };
    $('versao-editor').textContent = E.tipos.VERSAO_EDITOR;

    // ---------- vista e painéis ----------
    tentar('vista', () => E.vista.criar($('canvas'), store));
    for (const [nome, id] of [['elementos', 'painel-elementos'], ['camadas', 'painel-camadas'], ['escala', 'painel-escala'],
                              ['propriedades', 'painel-propriedades'], ['instancia', 'painel-instancia'],
                              ['validacao', 'painel-validacao']]) {
      tentar('painel ' + nome, () => E.paineis[nome].montar($(id), store));
    }

    // status publicado pela vista: {ferramenta, dica, cursor_m, snap, zoom_pct}
    tentar('status da vista', () => E.vista.aoStatus((sv) => {
      status.dica = sv.dica || null; status.cursor = sv.cursor_m || null;
      status.snap = sv.snap && sv.snap !== 'nenhum' ? sv.snap : null; status.zoom_pct = sv.zoom_pct;
      desenharStatus();
    }));

    // ---------- barra de ferramentas ----------
    function desenharFerramentas() {
      const atual = store.estado().ferramenta;
      const nav = $('ferramentas');
      nav.replaceChildren(...E.ferramentas.ORDEM.flatMap(([id, rotulo, atalho]) => {
        const registrada = !!E.ferramentas.obter(id);
        const b = h('button.ferr', { id: 'ferr-' + id, type: 'button', disabled: !registrada,
          title: `${rotulo} (${atalho})` + (registrada ? '' : ' — ainda não disponível'),
          onclick: () => store.ui({ ferramenta: id }) },
          h('span.ic', null, ICONES[id] || '?'), h('span.k', null, atalho));
        if (id === atual) b.classList.add('ativa');
        return SEPARAR_DEPOIS.has(id) ? [b, h('div.ferr-sep')] : [b];
      }));
    }

    // ---------- topo: estado do arquivo, desfazer/refazer, exportar ----------
    function hora(d) { return d.toTimeString().slice(0, 5); }
    function desenharTopo() {
      const est = store.estado();
      const alterado = est.doc !== sessao.doc_salvo;
      const ea = $('estado-arquivo');
      ea.textContent = `${sessao.arquivo_projeto || 'sem título'} · ${sessao.salvo_em ? 'salvo ' + hora(sessao.salvo_em) : (sessao.arquivo_projeto ? 'aberto' : 'não salvo')}`;
      ea.classList.toggle('alterado', alterado);
      ea.title = (alterado ? 'há alterações não salvas' : 'sem alterações desde o último salvar/abrir')
        + (sessao.ultima_exportacao ? `\núltima exportação: ${sessao.ultima_exportacao.arquivo} · sha256 ${sessao.ultima_exportacao.sha256_arquivo}` : '');
      $('btn-desfazer').disabled = !store.podeDesfazer();
      $('btn-refazer').disabled = !store.podeRefazer();
      const erros = (est.validacao || []).filter((p) => p.nivel === 'erro').length;
      const bx = $('btn-exportar-instancia');
      bx.classList.toggle('bloqueado', erros > 0);
      bx.title = erros ? `${erros} erro(s) de validação: corrija antes de exportar` : 'baixa <nome>.json no formato do solver';
      for (const b of document.querySelectorAll('[data-acao^="camada:"]')) {
        const ligada = !!est.camadas[b.dataset.acao.slice(7)];
        b.classList.toggle('marcado', ligada); b.classList.toggle('desmarcado', !ligada);
      }
      document.querySelector('.menu-itens [data-acao="desfazer"]').disabled = !store.podeDesfazer();
      document.querySelector('.menu-itens [data-acao="refazer"]').disabled = !store.podeRefazer();
      document.querySelector('.menu-itens [data-acao="remover_selecao"]').disabled = est.selecao.length === 0;
    }

    store.assinar((e, a) => {
      if (e.ferramenta !== a.ferramenta) { status.dica = null; desenharFerramentas(); }
      if (e.erro_comando && e.erro_comando !== a.erro_comando)
        E.barraStatus.mensagem(`${e.erro_comando.comando}: ${e.erro_comando.mensagem}`, 'erro');
      desenharTopo(); desenharStatus();
    });

    // ---------- arquivos ----------
    const alterado = () => store.estado().doc !== sessao.doc_salvo && store.estado().doc.elementos.length > 0;
    const confirmarDescarte = (acao) => !alterado() || window.confirm(`Há alterações não salvas. ${acao} mesmo assim?`);

    function carregar(doc, origem) {
      if (!store.despachar({ tipo: 'carregar_documento', doc })) return false;
      if (origem === 'projeto' || origem === 'novo') sessao.doc_salvo = store.estado().doc;
      store.ui({ selecao: [] });
      tentar('enquadrar', () => E.vista.enquadrar());
      desenharTopo();
      return true;
    }
    async function executar(rotulo, fn) {
      try { await fn(); } catch (e) { E.barraStatus.mensagem(`${rotulo}: ${e.message}`, 'erro', 12000); }
    }
    const acoesArquivo = {
      imagem: (file) => executar('Abrir imagem', async () => {
        const img = await E.arquivos.abrirImagem(file);
        const atual = store.estado().doc.imagem;
        const mesma = atual && atual.sha256 === img.sha256;
        const nova = mesma ? { ...img, opacidade: atual.opacidade, visivel: atual.visivel } : img;
        if (!store.despachar({ tipo: 'definir_imagem', imagem: nova })) return;
        if (!mesma && store.estado().doc.calibracao)
          E.barraStatus.mensagem('Imagem diferente da calibrada (SHA-256 mudou): confira a escala (K).', 'aviso', 10000);
        else E.barraStatus.mensagem(`Imagem ${img.nome_arquivo} (${img.largura_px}×${img.altura_px} px)${mesma ? ' — mesma do projeto' : ''}`, 'ok');
        if (!mesma) tentar('enquadrar', () => E.vista.enquadrar());
      }),
      projeto: (file) => executar('Abrir projeto', async () => {
        if (!confirmarDescarte('Abrir outro projeto')) return;
        const doc = await E.arquivos.abrirProjeto(file);
        if (carregar(doc, 'projeto')) {
          const semImg = doc.imagem && !doc.imagem.dados;
          E.barraStatus.mensagem(`Projeto ${file.name} aberto` + (semImg ? ` · imagem não embutida: abra ${doc.imagem.nome_arquivo} (o SHA-256 é conferido)` : ''),
                                 semImg ? 'aviso' : 'ok', semImg ? 15000 : 6000);
        }
      }),
      instancia: (file) => executar('Importar instância', async () => {
        if (!confirmarDescarte('Importar instância')) return;
        const doc = await E.arquivos.importarInstancia(file);
        if (carregar(doc, 'instancia')) E.barraStatus.mensagem(`Instância ${file.name} importada (${doc.elementos.length} elementos)`, 'ok');
      }),
    };
    for (const [entrada, tipo] of [['entrada-imagem', 'imagem'], ['entrada-projeto', 'projeto'], ['entrada-instancia', 'instancia']]) {
      $(entrada).addEventListener('change', (ev) => {
        const f = ev.target.files[0]; ev.target.value = '';
        if (f) acoesArquivo[tipo](f);
      });
    }

    function dialogo(titulo, ...conteudo) {
      $('dialogo-corpo').replaceChildren(h('h4', null, titulo), ...conteudo);
      $('dialogo').showModal();
    }

    const ACOES = {
      abrir_imagem: () => $('entrada-imagem').click(),
      abrir_projeto: () => $('entrada-projeto').click(),
      importar_instancia: () => $('entrada-instancia').click(),
      salvar_projeto: () => executar('Salvar projeto', async () => {
        const r = await E.arquivos.salvarProjeto(store.estado().doc, { embutirImagem: $('opcao-embutir-imagem').checked });
        E.barraStatus.mensagem(`Projeto salvo: ${r.arquivo} (${E.comum.fmtMilhar(r.bytes / 1024, 0)} KiB)`, 'ok');
        desenharTopo();
      }),
      exportar_instancia: () => executar('Exportar', async () => {
        const r = await E.arquivos.exportarInstancia(store.estado().doc);
        E.barraStatus.mensagem(`Exportado ${r.arquivo} · sha256 ${r.sha256_arquivo.slice(0, 12)}… · confira com python scripts/validar_instancia.py ${r.arquivo}`, 'ok', 15000);
        desenharTopo();
      }),
      calcular_fronteira: () => executar('Calcular fronteira', () => E.solver.abrir(store)),
      novo_documento: () => {
        if (!confirmarDescarte('Começar um documento novo')) return;
        Object.assign(sessao, { arquivo_projeto: null, salvo_em: null, ultima_exportacao: null });
        carregar(docInicial(), 'novo');
      },
      desfazer: () => store.desfazer(),
      refazer: () => store.refazer(),
      remover_selecao: () => E.comum.removerElementos(store, store.estado().selecao),
      limpar_selecao: () => store.ui({ selecao: [] }),
      enquadrar: () => tentar('enquadrar', () => E.vista.enquadrar()),
      atalhos: () => dialogo('Atalhos de teclado', h('table', null,
        E.ferramentas.ORDEM.map(([id, rot, k]) => h('tr', null, h('td', null, h('code', null, k)), h('td', null, rot))),
        [['Ctrl+Z / Ctrl+Y', 'desfazer / refazer'], ['Ctrl+S', 'salvar projeto'], ['Ctrl+O', 'abrir projeto'],
         ['Ctrl+E', 'exportar JSON do solver'], ['Ctrl+Enter', 'calcular fronteira (servidor local)'], ['Del', 'remover selecionados'], ['Home', 'enquadrar planta'],
         ['Enter / Esc / Backspace', 'concluir / cancelar / desfazer último vértice (ferramentas)'], ['?', 'esta ajuda']]
          .map(([k, t]) => h('tr', null, h('td', null, h('code', null, k)), h('td', null, t))))),
      sobre: () => dialogo('Arquivos, validação e solver', h('ul', null,
        h('li', null, h('b', null, 'Projeto'), ' (', h('code', null, '<nome>.editor.json'), '): reabre a edição; guarda imagem (opcional), calibração, elementos e rótulos.'),
        h('li', null, h('b', null, 'Instância'), ' (', h('code', null, '<nome>.json'), '): formato do solver, sem campos extras. O SHA-256 do arquivo exportado é registrado no projeto ao salvar.'),
        h('li', null, 'A exportação é bloqueada enquanto houver erro de validação (V01–V14).'),
        h('li', null, 'Autoridade final: ', h('code', null, 'python scripts/validar_instancia.py <arquivo>.json'), '. O hash da instância (cache do solver) vem desse script.'),
        h('li', null, h('b', null, 'Calcular fronteira'), ': com o editor aberto por ', h('code', null, 'python scripts/servidor_editor.py'), ', roda o solver e mostra a fronteira e os mapas aqui mesmo.'),
        h('li', null, 'Também é possível arrastar imagem, projeto ou instância para a janela.'))),
    };
    function acao(nome) {
      if (nome.startsWith('camada:')) {
        const c = store.estado().camadas, k = nome.slice(7);
        store.ui({ camadas: { ...c, [k]: !c[k] } }); return;
      }
      if (ACOES[nome]) ACOES[nome]();
    }

    // menus e botões (delegação)
    $('barra-topo').addEventListener('click', (ev) => {
      const titulo = ev.target.closest('.menu-titulo');
      if (titulo) {
        const m = titulo.parentElement, aberto = m.classList.contains('aberto');
        document.querySelectorAll('.menu.aberto').forEach((x) => x.classList.remove('aberto'));
        if (!aberto) m.classList.add('aberto');
        return;
      }
      const b = ev.target.closest('[data-acao]');
      if (b && !b.disabled) { document.querySelectorAll('.menu.aberto').forEach((x) => x.classList.remove('aberto')); acao(b.dataset.acao); }
    });
    $('barra-topo').addEventListener('mouseover', (ev) => {      // com um menu aberto, passar o mouse troca de menu
      const t = ev.target.closest('.menu-titulo');
      if (t && document.querySelector('.menu.aberto') && !t.parentElement.classList.contains('aberto')) {
        document.querySelectorAll('.menu.aberto').forEach((x) => x.classList.remove('aberto'));
        t.parentElement.classList.add('aberto');
      }
    });
    document.addEventListener('mousedown', (ev) => {
      if (!ev.target.closest('.menu')) document.querySelectorAll('.menu.aberto').forEach((x) => x.classList.remove('aberto'));
    });

    // arrastar arquivos para a janela
    let profundidade = 0;
    window.addEventListener('dragenter', (ev) => { if (ev.dataTransfer.types.includes('Files')) { profundidade++; $('canvas').classList.add('soltar'); } });
    window.addEventListener('dragleave', (ev) => { if (ev.dataTransfer.types.includes('Files') && --profundidade <= 0) { profundidade = 0; $('canvas').classList.remove('soltar'); } });
    window.addEventListener('dragover', (ev) => { if (ev.dataTransfer.types.includes('Files')) ev.preventDefault(); });
    window.addEventListener('drop', (ev) => {
      if (!ev.dataTransfer.types.includes('Files')) return;
      ev.preventDefault(); profundidade = 0; $('canvas').classList.remove('soltar');
      const f = ev.dataTransfer.files[0];
      if (f) executar('Abrir', async () => acoesArquivo[await E.arquivos.tipoDoArquivo(f)](f));
    });

    // ---------- teclado ----------
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && document.querySelector('.menu.aberto')) {
        document.querySelectorAll('.menu.aberto').forEach((x) => x.classList.remove('aberto')); return;
      }
      if (ev.target.closest('input, textarea, select') || $('dialogo').open || $('dialogo-solver').open) return;
      const k = ev.key.toLowerCase(), mod = ev.ctrlKey || ev.metaKey;
      if (mod && k === 'z') { ev.preventDefault(); ev.shiftKey ? store.refazer() : store.desfazer(); return; }
      if (mod && k === 'y') { ev.preventDefault(); store.refazer(); return; }
      if (mod && k === 's') { ev.preventDefault(); acao('salvar_projeto'); return; }
      if (mod && k === 'o') { ev.preventDefault(); acao('abrir_projeto'); return; }
      if (mod && k === 'e') { ev.preventDefault(); acao('exportar_instancia'); return; }
      if (mod && ev.key === 'Enter') { ev.preventDefault(); acao('calcular_fronteira'); return; }
      if (mod || ev.altKey) return;
      if (ev.key === 'Delete') { ev.preventDefault(); acao('remover_selecao'); return; }
      if (ev.key === 'Home') { ev.preventDefault(); acao('enquadrar'); return; }
      if (ev.key === '?') { acao('atalhos'); return; }
      const f = E.ferramentas.lista().find((x) => x.atalho.toLowerCase() === k);
      if (f) store.ui({ ferramenta: f.id });
    });

    window.addEventListener('beforeunload', (ev) => { if (alterado()) { ev.preventDefault(); ev.returnValue = ''; } });

    desenharFerramentas(); desenharTopo(); desenharStatus();
    console.info('[editor] pronto', E.tipos.VERSAO_EDITOR);
  });
})();
