/* Editor de plantas — ui/painel_instancia.js
 * Parâmetros da instância (`instancia`): nome, h, Δθ, perfil do solver, seed e a TABELA DE TIPOS DE
 * CÂMERA (adicionar / editar / remover). Cada alteração = um `definir_instancia{campos}`.
 * Renomear ou remover um tipo usado por câmeras fixas pergunta antes e atualiza/avisa essas câmeras.
 * Restrições exibidas aqui são as de V12 (fov ∈ (0, 360], alcance > 0, custo > 0 com até 2 casas decimais); a validação do
 * núcleo continua sendo a autoridade (e o Python, no fim).
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});
  const C = E.comum;
  const { h } = C;

  /** Perfis em configs/solver.yaml; perfil desconhecido = "padrao" no solver. */
  const PERFIS = ['padrao', 'sala', 'corredor', 'rua', 'sintetico'];

  /** Nome livre "tipo_<n>" (menor n). Puro. */
  function nomeLivre(tipos) {
    const usados = new Set(tipos.map((t) => t.nome));
    for (let n = 1; ; n++) if (!usados.has('tipo_' + n)) return 'tipo_' + n;
  }

  function montar(container, store) {
    const desp = (campos) => {
      const erro = C.despachar(store, { tipo: 'definir_instancia', campos });
      if (erro && E.barraStatus) E.barraStatus.mensagem('Instância: ' + erro, 'erro');
      return erro || undefined;
    };
    const fixasDoTipo = (doc, nome) => doc.elementos.filter((el) => el.tipo === 'camera_fixa' && el.camera === nome);

    function definirTipo(i, campo, texto) {
      const { doc } = store.estado();
      const tipos = doc.instancia.tipos.map((t) => ({ ...t }));
      const t = tipos[i];
      if (campo === 'nome') {
        const nome = texto.trim();
        if (!nome) return 'nome vazio';
        if (tipos.some((x, j) => j !== i && x.nome === nome)) return 'nome repetido';
        const fixas = fixasDoTipo(doc, t.nome);
        if (fixas.length && !window.confirm(`${fixas.length} câmera(s) fixa(s) usam o tipo "${t.nome}" (${fixas.map((f) => f.id).join(', ')}). Renomear e atualizá-las?`)) return 'cancelado';
        const antigo = t.nome; t.nome = nome;
        const erro = desp({ tipos });
        if (!erro) for (const f of fixasDoTipo(store.estado().doc, antigo)) C.despachar(store, { tipo: 'atualizar_elemento', id: f.id, campos: { camera: nome } });
        return erro;
      }
      const v = C.lerNumero(texto);
      if (campo === 'fov' && !(v > 0 && v <= 360)) return 'FOV em (0, 360] graus';
      if (campo === 'alcance' && !(v > 0)) return 'alcance > 0 (m)';
      if (campo === 'custo' && !(v > 0 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6)) return 'custo > 0, até 2 casas decimais';
      t[campo] = v;
      return desp({ tipos });
    }

    function removerTipo(i) {
      const { doc } = store.estado();
      const t = doc.instancia.tipos[i];
      const fixas = fixasDoTipo(doc, t.nome);
      if (doc.instancia.tipos.length === 1 && !window.confirm('Sem tipos de câmera a instância fica inválida (V12). Remover mesmo assim?')) return;
      if (fixas.length && !window.confirm(`As câmeras fixas ${fixas.map((f) => f.id).join(', ')} usam "${t.nome}" e ficarão com erro (V14). Remover?`)) return;
      desp({ tipos: doc.instancia.tipos.filter((_, j) => j !== i) });
    }

    function adicionarTipo() {
      const { doc } = store.estado();
      const base = doc.instancia.tipos.find((t) => t.nome === 'padrao') || { fov: 90, alcance: 8.0, custo: 350 };
      desp({ tipos: doc.instancia.tipos.concat([{ nome: nomeLivre(doc.instancia.tipos), fov: base.fov, alcance: base.alcance, custo: base.custo }]) });
    }

    function desenhar() {
      const { doc } = store.estado();
      const ins = doc.instancia;
      const d = ins.discretizacao;
      const usoFixas = (nome) => fixasDoTipo(doc, nome).length;
      C.redesenhar(container, () => [
        C.cabecalho('Instância'),
        h('div.prop', null,
          C.linha('nome', C.campo('nome', ins.nome, (t) => {
            const n = t.trim(); if (!n) return 'nome vazio';
            return desp({ nome: n });
          }, { classe: 'medio', title: 'nome da instância; também nomeia os arquivos <nome>.json e <nome>.editor.json' })),
          C.linha('h (malha)', C.campo('h', C.numParaCampo(d.h), (t) => {
            const v = C.lerNumero(t); if (!(v > 0)) return 'h > 0 (m)';
            return desp({ discretizacao: { ...d, h: v } });
          }), 'lado do quadrado da malha, em metros'),
          C.linha('Δθ', C.campo('dtheta', C.numParaCampo(d.delta_theta), (t) => {
            const v = C.lerNumero(t); if (!(v > 0 && v <= 360)) return 'Δθ em (0, 360] graus';
            return desp({ discretizacao: { ...d, delta_theta: v } });
          }), 'passo das orientações candidatas, em graus'),
          C.linha('perfil do solver', h('span', null,
            C.campo('perfil', ins.perfil_solver, (t) => desp({ perfil_solver: t.trim() || 'padrao' }),
                    { classe: 'medio', title: 'seção de configs/solver.yaml; desconhecido = padrao' }),
            h('datalist#perfis-solver', null, PERFIS.map((p) => h('option', { value: p }))))),
          C.linha('seed', C.campo('seed', String(ins.seed), (t) => {
            const v = C.lerInteiro(t); if (!(v >= 0)) return 'inteiro ≥ 0';
            return desp({ seed: v });
          })),
          h('table.tabela-tipos', null,
            h('tr', null, h('th', null, 'tipo de câmera'), h('th', null, 'FOV (°)'), h('th', null, 'alc. (m)'), h('th', null, 'custo'), h('th', null, '')),
            ins.tipos.map((t, i) => h('tr', { title: usoFixas(t.nome) ? `usado por ${usoFixas(t.nome)} câmera(s) fixa(s)` : null },
              h('td', null, C.campo(`t${i}nome`, t.nome, (x) => definirTipo(i, 'nome', x))),
              h('td', null, C.campo(`t${i}fov`, C.numParaCampo(t.fov), (x) => definirTipo(i, 'fov', x))),
              h('td', null, C.campo(`t${i}alc`, C.numParaCampo(t.alcance), (x) => definirTipo(i, 'alcance', x))),
              h('td', null, C.campo(`t${i}custo`, String(t.custo), (x) => definirTipo(i, 'custo', x))),
              h('td', null, h('button.btn-x', { title: `remover ${t.nome}`, onclick: () => removerTipo(i) }, '×'))))),
          h('button.btn-link', { onclick: adicionarTipo }, '+ adicionar tipo')),
      ]);
      const inpPerfil = container.querySelector('[data-chave="perfil"]');
      if (inpPerfil) inpPerfil.setAttribute('list', 'perfis-solver');
    }
    desenhar();
    store.assinar((e, a) => {
      if (e.doc.instancia !== a.doc.instancia) desenhar();
      else if (e.doc !== a.doc && e.doc.elementos !== a.doc.elementos) desenhar();   // uso dos tipos por câmeras fixas
    });
  }

  (E.paineis = E.paineis || {}).instancia = { montar, nomeLivre, PERFIS };
})();
