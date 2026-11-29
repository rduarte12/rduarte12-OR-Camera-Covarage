/* Editor de plantas — ui/painel_comum.js
 * Utilitários compartilhados pelos painéis: criação de DOM, números em pt-BR, campos que confirmam no
 * Enter/blur, chamadas tolerantes ao núcleo em stub. Também exporta via module.exports (funções puras
 * testadas em tests/ui_painel_comum.test.js).
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else { const E = (globalThis.Editor = globalThis.Editor || {}); E.comum = fabrica(); }
})(function () {
  'use strict';

  // ---------- números (puro) ----------
  /** Texto do usuário -> número. Aceita vírgula ou ponto decimal; espaços ignorados. NaN se inválido. */
  function lerNumero(texto) {
    if (typeof texto === 'number') return texto;
    let t = String(texto ?? '').trim().replace(/\s+/g, '');
    if (t === '') return NaN;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');   // "1.234,5" -> 1234.5
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return NaN;
    return Number(t);
  }
  /** Inteiro estrito (aceita "3", "3,0"). NaN se não inteiro. */
  function lerInteiro(texto) {
    const v = lerNumero(texto);
    return Number.isInteger(v) ? v : NaN;
  }
  /** Para exibição: casas fixas, vírgula decimal, sem separador de milhar. */
  function fmt(v, casas = 2) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    return v.toFixed(casas).replace('.', ',');
  }
  /** Para exibição com milhar ("1.766"). */
  function fmtMilhar(v, casas = 0) {
    if (!Number.isFinite(v)) return '—';
    const [i, d] = Math.abs(v).toFixed(casas).split('.');
    return (v < 0 ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (d ? ',' + d : '');
  }
  /** Para campos editáveis: representação exata mais curta (não perde precisão ao reeditar). */
  function numParaCampo(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '';
    return String(v).replace('.', ',');
  }
  /** Quantiza a 1 mm sem depender do núcleo. */
  function quantizarMm(v) { return Math.round(v * 1000) / 1000; }

  // ---------- elementos (puro) ----------
  /** Grupo da árvore: "planta" | "regioes" | "fixas". Poste com região é região de câmera (mockup). */
  function grupoElemento(el) {
    if (el.tipo === 'camera_fixa') return 'fixas';
    if (el.tipo === 'parede' || el.tipo === 'teto' || (el.tipo === 'poste' && el.regiao)) return 'regioes';
    return 'planta';
  }
  /** Texto curto à direita do item na árvore. */
  function metaElemento(el, rotulos = {}) {
    const r = el.regiao;
    switch (el.tipo) {
      case 'contorno': return `${el.vertices.length} vért.`;
      case 'obstaculo': return rotulos[el.id] ? curto(rotulos[el.id]) : `${el.vertices.length} vért.`;
      case 'poste': return r ? `U ${r.U} · κ ${r.kappa}` : 'pilar';
      case 'parede': return el.suporte ? `U ${r.U} · κ ${r.kappa}` : `solta · U ${r.U}`;
      case 'teto': return `U ${r.U} · κ ${r.kappa}`;
      case 'camera_fixa': return `${el.camera} · ${fmt(el.theta, 0)}°`;
      default: return '';
    }
  }
  function curto(t, n = 14) { return t.length > n ? t.slice(0, n - 1) + '…' : t; }
  /** Dica (title) do item: tipo + rótulo. */
  function dicaElemento(el, rotulos = {}) {
    const nomes = { contorno: 'Contorno', obstaculo: 'Obstáculo', poste: 'Poste', parede: 'Parede', teto: 'Teto',
                    camera_fixa: 'Câmera fixa' };
    return (nomes[el.tipo] || el.tipo) + (rotulos[el.id] ? ' — ' + rotulos[el.id] : '') + ' · arraste para reordenar';
  }

  // ---------- DOM (navegador) ----------
  /** h('div.classe#id', {atributos/on...}, filhos...) */
  function h(sel, attrs, ...filhos) {
    const m = /^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i.exec(sel);
    const el = document.createElement(m[1] || 'div');
    for (const parte of (m[2] || '').match(/[.#][\w-]+/g) || []) {
      if (parte[0] === '.') el.classList.add(parte.slice(1)); else el.id = parte.slice(1);
    }
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat(Infinity)) {
      if (f === null || f === undefined || f === false) continue;
      el.append(f instanceof Node ? f : document.createTextNode(String(f)));
    }
    return el;
  }

  /**
   * Campo de texto que confirma no Enter ou ao perder o foco (nunca a cada tecla: cada confirmação é um
   * comando no histórico). Esc restaura o valor. `chave` identifica o campo para devolver o foco após redesenho.
   * aoConfirmar(texto) -> string|null|undefined: string = mensagem de erro (campo fica marcado).
   */
  function campo(chave, valor, aoConfirmar, opcoes = {}) {
    const inp = h('input.in', { type: 'text', value: valor, spellcheck: false, dataset: { chave },
                               placeholder: opcoes.placeholder, title: opcoes.title,
                               readOnly: !!opcoes.somenteLeitura });
    if (opcoes.classe) inp.classList.add(...opcoes.classe.split(' '));
    if (opcoes.somenteLeitura) return inp;
    let original = valor;
    const confirmar = () => {
      if (inp.value === original) return;
      const anterior = original;
      original = inp.value;            // antes do callback: o redesenho pode remover o campo e disparar blur
      const erro = aoConfirmar(inp.value);
      if (typeof erro === 'string') { original = anterior; inp.classList.add('invalido'); inp.title = erro; }
      else inp.classList.remove('invalido');
    };
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); confirmar(); }
      else if (ev.key === 'Escape') { inp.value = original; inp.classList.remove('invalido'); inp.blur(); }
    });
    inp.addEventListener('blur', confirmar);
    return inp;
  }

  /** Linha rótulo + controle, no estilo do mockup. */
  function linha(rotulo, controle, dica) {
    return h('div.row', { title: dica }, h('span.rot', null, rotulo), controle);
  }

  /** Redesenha `container` preservando o campo focado (pela data-chave) e a posição de rolagem. */
  function redesenhar(container, construir) {
    const ativo = document.activeElement;
    const chave = ativo && container.contains(ativo) ? ativo.dataset.chave : null;
    const rol = container.scrollTop;
    container.replaceChildren(...[].concat(construir()).filter(Boolean));
    container.scrollTop = rol;
    if (chave) {
      const novo = container.querySelector(`[data-chave="${CSS.escape(chave)}"]`);
      if (novo) { novo.focus(); if (novo.select) novo.select(); }
    }
  }

  /** Chama fn; se o núcleo ainda estiver em stub (lança), devolve `padrao`. */
  function tentar(fn, padrao = null) {
    try { return fn(); } catch (e) { return padrao; }
  }

  /** Despacha e devolve a mensagem de erro do núcleo (string) ou null em caso de sucesso. */
  function despachar(store, cmd) {
    const ok = store.despachar(cmd);
    if (ok === false) return (store.estado().erro_comando || {}).mensagem || 'comando recusado';
    return null;
  }

  /** Paredes cujo suporte está em algum dos ids (são removidas junto,). Puro. */
  function paredesDependentes(doc, ids) {
    const s = new Set(ids);
    return doc.elementos.filter((el) => el.tipo === 'parede' && el.suporte && s.has(el.suporte.elemento) && !s.has(el.id))
      .map((el) => el.id);
  }
  /** Remove elementos (um comando por elemento), confirmando antes se paredes dependentes forem junto. */
  function removerElementos(store, ids) {
    if (!ids.length) return;
    const dep = paredesDependentes(store.estado().doc, ids);
    if (dep.length && !window.confirm(`Remover ${ids.join(', ')} remove também as paredes apoiadas nele(s): ${dep.join(', ')}. Continuar?`)) return;
    const erros = [];
    for (const id of ids) {
      if (!store.estado().doc.elementos.some((el) => el.id === id)) continue;   // já saiu com o suporte
      const e = despachar(store, { tipo: 'remover_elemento', id });
      if (e) erros.push(`${id}: ${e}`);
    }
    store.ui({ selecao: [] });
    if (erros.length && globalThis.Editor.barraStatus) globalThis.Editor.barraStatus.mensagem('Remover: ' + erros.join('; '), 'erro');
  }

  /** Cor da amostra por tipo de elemento. */
  const CORES = { contorno: null, obstaculo: '#777', poste: '#b36b00', parede: '#f08a00', teto: '#1f8fff',
                  camera_fixa: '#c026d3' };

  /** Cabeçalho de seção (h3 do mockup). */
  function cabecalho(titulo, extra) { return h('h3', null, h('span', null, titulo), extra || null); }

  return { lerNumero, lerInteiro, fmt, fmtMilhar, numParaCampo, quantizarMm,
           grupoElemento, metaElemento, dicaElemento,
           h, campo, linha, redesenhar, tentar, despachar, CORES, cabecalho, paredesDependentes, removerElementos };
});
