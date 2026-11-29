/* Editor de plantas — ui/painel_propriedades.js
 * Propriedades do elemento selecionado (lado direito, mockup). Toda alteração vira UM comando,
 * confirmado no Enter/blur: renomear, definir_rotulo, atualizar_elemento, mover/inserir/remover_vertice.
 * Valores digitados são lidos em pt-BR (vírgula ou ponto). Coordenadas digitadas são quantizadas a 1 mm, exceto o ponto da câmera fixa.
 * Em modo "a cada X m" o painel envia U/grade já resolvidos por espacamento.resolverRegiao; o núcleo
 * continua dono do recálculo quando a geometria muda.
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});
  const C = E.comum;
  const { h } = C;

  const NOMES = { contorno: 'contorno', obstaculo: 'obstáculo', poste: 'poste', parede: 'parede', teto: 'teto',
                  camera_fixa: 'câmera fixa' };

  /** "x; y" -> [x, y] (m) ou null. quantizar = 1 mm; câmera fixa NÃO quantiza (pode estar numa aresta diagonal). */
  function lerPar(t, quantizar = true) {
    const p = String(t).split(/\s*[;\s]\s*/).filter(Boolean).map(C.lerNumero);
    if (p.length !== 2 || !p.every(Number.isFinite)) return null;
    return quantizar ? [C.quantizarMm(p[0]), C.quantizarMm(p[1])] : p;
  }
  const txtPar = (p) => `${C.numParaCampo(p[0])}; ${C.numParaCampo(p[1])}`;
  const fmtPonto = (p) => `(${C.fmt(p[0])}; ${C.fmt(p[1])})`;

  function montar(container, store) {
    const desp = (cmd) => {
      const erro = C.despachar(store, cmd);
      if (erro && E.barraStatus) E.barraStatus.mensagem(erro, 'erro');
      return erro || undefined;
    };
    const atualizar = (id, campos) => desp({ tipo: 'atualizar_elemento', id, campos });

    // ---------- blocos ----------
    function blocoIdentidade(el, doc) {
      return [
        C.linha('id', C.campo('id', el.id, (t) => {
          const novo = t.trim();
          if (!E.tipos.RE_ID.test(novo)) return 'use só a–z, 0–9 e _';
          if (doc.elementos.some((x) => x.id === novo && x !== el)) return 'id já usado';
          const erro = desp({ tipo: 'renomear', id: el.id, novo_id: novo });
          if (!erro) store.ui({ selecao: [novo] });
          return erro;
        }, { classe: 'largo' })),
        C.linha('rótulo', C.campo('rotulo', doc.rotulos[el.id] || '', (t) => desp({ tipo: 'definir_rotulo', id: el.id, texto: t.trim() }),
          { classe: 'largo', placeholder: 'texto livre (não exportado)' })),
      ];
    }

    function blocoPoligono(el) {
      const area = C.tentar(() => Math.abs(E.geometria.areaAssinada(el.vertices)));
      const per = C.tentar(() => E.fronteira.anel(el).perimetro);
      const n = el.vertices.length;
      return [
        C.linha('vértices', C.campo('nv', String(n), null, { somenteLeitura: true })),
        C.linha('área', C.campo('area', area === null ? '—' : C.fmt(area) + ' m²', null, { somenteLeitura: true })),
        C.linha('perímetro', C.campo('perim', per === null ? '—' : C.fmt(per) + ' m', null, { somenteLeitura: true })),
        h('table.tabela-vertices', null,
          h('tr', null, h('th', null, '#'), h('th', null, 'x (m)'), h('th', null, 'y (m)'), h('th', null, '')),
          el.vertices.map((v, i) => h('tr', null,
            h('td', null, String(i)),
            h('td', null, C.campo(`v${i}x`, C.numParaCampo(v[0]), (t) => moverV(el, i, 0, t))),
            h('td', null, C.campo(`v${i}y`, C.numParaCampo(v[1]), (t) => moverV(el, i, 1, t))),
            h('td', null,
              h('button.btn-x', { title: `inserir vértice entre ${i} e ${(i + 1) % n}`, onclick: () => {
                const a = v, b = el.vertices[(i + 1) % n];
                desp({ tipo: 'inserir_vertice', id: el.id, indice: i + 1,
                       ponto: [C.quantizarMm((a[0] + b[0]) / 2), C.quantizarMm((a[1] + b[1]) / 2)] });
              } }, '+'),
              h('button.btn-x', { title: 'remover vértice', disabled: n <= 3,
                                  onclick: () => desp({ tipo: 'remover_vertice', id: el.id, indice: i }) }, '×'))))),
      ];
    }
    function moverV(el, i, eixo, t) {
      const v = C.lerNumero(t);
      if (!Number.isFinite(v)) return 'número inválido';
      const p = el.vertices[i].slice(); p[eixo] = C.quantizarMm(v);
      return desp({ tipo: 'mover_vertice', id: el.id, indice: i, ponto: p });
    }

    function blocoPoste(el) {
      return [
        C.linha('centro (x; y)', C.campo('centro', txtPar(el.centro), (t) => {
          const p = lerPar(t); if (!p) return 'use "x; y" em metros';
          return atualizar(el.id, { centro: p });
        })),
        C.linha('raio', C.campo('raio', C.numParaCampo(el.raio), (t) => {
          const r = C.lerNumero(t); if (!(r > 0)) return 'raio deve ser > 0';
          return atualizar(el.id, { raio: C.quantizarMm(r) });
        }), 'm'),
        C.linha('região de câmera', h('input', { type: 'checkbox', checked: !!el.regiao, title: 'desmarcado = só obstáculo circular (pilar)',
          onchange: (ev) => atualizar(el.id, { regiao: ev.target.checked
            ? { U: 4, kappa: 1, espacamento: { modo: 'U' } } : null }) })),
      ];
    }

    function blocoParede(el, doc) {
      if (!el.suporte) {
        return [h('div.note.erro', null, h('b', null, 'Parede solta (V10). '),
          `A polilinha importada (${(el.polilinha || []).length} pontos) não está na fronteira da planta (tol. 1e-9). `,
          'Redesenhe-a com a ferramenta Parede (W) ou corrija o contorno.')];
      }
      const s = el.suporte;
      const comp = C.tentar(() => E.fronteira.comprimentoSuporte(doc, s));
      const desc = s.fechada ? `${s.elemento} · anel inteiro desde s ${C.fmt(s.s_ini)}`
                             : `${s.elemento} · s ${C.fmt(s.s_ini)} → ${C.fmt(s.s_fim)}`;
      return [
        C.linha('suporte', C.campo('suporte', desc, null, { somenteLeitura: true, classe: 'largo suporte',
          title: `elemento=${s.elemento}, s_ini=${s.s_ini}, s_fim=${s.s_fim}, sentido=${s.sentido}, fechada=${s.fechada}` })),
        C.linha('comprimento', C.campo('comp', comp === null ? '—' : C.fmt(comp) + ' m', null, { somenteLeitura: true })),
        C.linha('sentido', h('span.par', null,
          C.campo('sentido', s.sentido === 1 ? '+1' : '−1', null, { somenteLeitura: true, classe: 'pequeno',
            title: s.sentido === 1 ? 'ordem dos vértices guardados' : 'ordem inversa à dos vértices' }),
          h('button.btn.pequeno', { title: 'mesmo trecho, posições na ordem inversa (a ordem de L afeta empates no solver)',
            onclick: () => atualizar(el.id, { suporte: s.fechada ? { ...s, sentido: -s.sentido }
                                                                  : { ...s, s_ini: s.s_fim, s_fim: s.s_ini, sentido: -s.sentido } }) }, '⇄'))),
      ];
    }

    function blocoTeto(el) {
      const r = el.retangulo;
      const x0 = r[0][0], y0 = r[0][1], x1 = r[2][0], y1 = r[2][1];
      const definir = (a, b) => {
        const [xa, xb] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
        const [ya, yb] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
        if (xa === xb || ya === yb) return 'retângulo com lado 0';
        return atualizar(el.id, { retangulo: [[xa, ya], [xb, ya], [xb, yb], [xa, yb]] });
      };
      return [
        C.linha('canto mín. (x; y)', C.campo('c0', txtPar([x0, y0]), (t) => { const p = lerPar(t); return p ? definir(p, [x1, y1]) : 'use "x; y"'; })),
        C.linha('canto máx. (x; y)', C.campo('c1', txtPar([x1, y1]), (t) => { const p = lerPar(t); return p ? definir([x0, y0], p) : 'use "x; y"'; })),
        C.linha('dimensões', C.campo('dim', `${C.fmt(x1 - x0)} × ${C.fmt(y1 - y0)} m`, null, { somenteLeitura: true })),
      ];
    }

    function blocoRegiao(el, doc) {
      const r = el.regiao;
      if (!r) return [];
      const modoX = r.espacamento && r.espacamento.modo === 'distancia';
      const gravar = (nova) => {
        if (nova.espacamento.modo === 'distancia') {
          const res = C.tentar(() => E.espacamento.resolverRegiao(doc, { ...el, regiao: nova }));
          if (res) { nova = { ...nova, U: res.U }; if (el.tipo === 'teto') nova.grade = res.grade; }
        }
        return atualizar(el.id, { regiao: nova });
      };
      const linhas = [
        C.linha('posições', h('div.seg', null,
          h('button' + (modoX ? '' : '.on'), { onclick: () => modoX && gravar({ ...r, espacamento: { modo: 'U' } }) }, 'U direto'),
          h('button' + (modoX ? '.on' : ''), { onclick: () => {
            if (modoX) return;
            const ef = C.tentar(() => E.espacamento.espacamentoEfetivo(doc, el));
            gravar({ ...r, espacamento: { modo: 'distancia', valor_m: ef ? Math.round(ef * 100) / 100 : 2 } });
          } }, 'a cada X m'))),
      ];
      if (modoX) {
        linhas.push(
          C.linha('X (espaçamento máx.)', C.campo('X', C.numParaCampo(r.espacamento.valor_m), (t) => {
            const x = C.lerNumero(t); if (!(x > 0)) return 'X deve ser > 0 (m)';
            return gravar({ ...r, espacamento: { modo: 'distancia', valor_m: x } });
          }), 'metros; garante espaçamento efetivo ≤ X'),
          C.linha('U (calculado)', C.campo('U', String(r.U) + (r.grade ? ` (${r.grade[0]}×${r.grade[1]})` : ''), null,
            { somenteLeitura: true, classe: 'calculado' })));
      } else {
        linhas.push(C.linha('U (nº de posições)', C.campo('U', String(r.U), (t) => {
          const u = C.lerInteiro(t); if (!(u >= 0)) return 'U inteiro ≥ 0';
          const nova = { ...r, U: u };
          if (el.tipo === 'teto' && r.grade && r.grade[0] * r.grade[1] !== u) nova.grade = null;
          return gravar(nova);
        })));
        if (el.tipo === 'teto') {
          linhas.push(C.linha('grade (nx × ny)', C.campo('grade', r.grade ? `${r.grade[0]}x${r.grade[1]}` : 'auto', (t) => {
            const s = t.trim().toLowerCase();
            if (s === '' || s === 'auto') return gravar({ ...r, grade: null });
            const m = /^(\d+)\s*[x×*]\s*(\d+)$/.exec(s);
            if (!m) return 'use "auto" ou "nx x ny"';
            const g = [Number(m[1]), Number(m[2])];
            return gravar({ ...r, grade: g, U: g[0] * g[1] });
          }, { title: '"auto" = escolher_grade do solver; "3x2" fixa nx·ny = U' })));
        }
      }
      linhas.push(C.linha('κ (câmeras por posição)', C.campo('kappa', String(r.kappa), (t) => {
        const k = C.lerInteiro(t); if (!(k >= 1)) return 'κ inteiro ≥ 1';
        return gravar({ ...r, kappa: k });
      })));

      const ef = C.tentar(() => E.espacamento.espacamentoEfetivo(doc, el));
      const pos = C.tentar(() => E.posicoes.gerarPosicoes(doc).posicoes.filter((p) => p.regiao === el.id));
      linhas.push(h('div.note', null,
        ef !== null ? ['Espaçamento efetivo ', h('b', null, C.fmt(ef) + ' m'), ' · '] : null,
        el.tipo === 'parede' && !(el.suporte && el.suporte.fechada) ? 'pontas incluídas · ' : null,
        'máx. da região ', h('b', null, `U·κ = ${r.U * r.kappa}`), ' câmeras.',
        pos ? [h('br'), `Posições (${pos.length}): `,
               h('div.lista-pos', null, pos.map(p => fmtPonto(p.ponto)).join(' · '))]
            : [h('br'), h('span', { style: { color: '#7f8792' } }, 'prévia das posições indisponível (núcleo)')]));
      return linhas;
    }

    function blocoCameraFixa(el, doc) {
      const tipos = doc.instancia.tipos;
      const tipo = tipos.find((t) => t.nome === el.camera);
      const opcoes = tipos.map((t) => h('option', { value: t.nome, selected: t.nome === el.camera }, t.nome));
      if (!tipo) opcoes.unshift(h('option', { value: el.camera, selected: true }, `${el.camera} (inexistente)`));
      return [
        C.linha('ponto (x; y)', C.campo('ponto', txtPar(el.ponto), (t) => {
          const p = lerPar(t, false); if (!p) return 'use "x; y" em metros';
          return atualizar(el.id, { ponto: p });
        })),
        C.linha('tipo', h('select.in', { dataset: { chave: 'camera' }, onchange: (ev) => atualizar(el.id, { camera: ev.target.value }) }, opcoes)),
        C.linha('θ (graus)', C.campo('theta', C.numParaCampo(el.theta), (t) => {
          const v = C.lerNumero(t); if (!Number.isFinite(v)) return 'número em graus';
          return atualizar(el.id, { theta: v });
        }), '0° = +x, anti-horário; setor centrado em θ (não precisa ser múltiplo de Δθ)'),
        C.linha('custo', C.campo('custo', el.custo === null || el.custo === undefined ? '' : String(el.custo), (t) => {
          if (t.trim() === '') return atualizar(el.id, { custo: null });
          const c = C.lerNumero(t); if (!(c >= 0 && Math.abs(c * 100 - Math.round(c * 100)) < 1e-6)) return '≥ 0 com até 2 casas decimais, ou vazio = custo do tipo';
          return atualizar(el.id, { custo: c });
        }, { placeholder: tipo ? `${tipo.custo} (do tipo)` : 'do tipo' }), 'vazio = custo do tipo; 0 = já instalada'),
        h('div.note', null, tipo
          ? ['FOV ', h('b', null, `${C.fmt(tipo.fov, 0)}°`), ' · alcance ', h('b', null, `${C.fmt(tipo.alcance, 1)} m`),
             ' · custo efetivo ', h('b', null, String(el.custo ?? tipo.custo)), h('br'),
             'Sempre instalada: entra em f₁ e f₂; o orçamento B é o total (fixas + escolhidas).']
          : h('b', null, `Tipo "${el.camera}" não existe na tabela de tipos (V14).`)),
      ];
    }

    function blocoProblemas(el, est) {
      const ps = (est.validacao || []).filter((p) => p.elemento === el.id);
      return ps.map((p) => h('div.note.' + p.nivel, null, h('b', null, `${p.codigo} `), p.mensagem));
    }

    // ---------- desenho ----------
    function desenhar() {
      const est = store.estado();
      const { doc, selecao } = est;
      const sel = selecao.map((id) => doc.elementos.find((el) => el.id === id)).filter(Boolean);
      let titulo = null, corpo;
      if (sel.length === 0) {
        corpo = h('div.vazio', null, 'Nenhum elemento selecionado. Clique num elemento no desenho ou na lista à esquerda.');
      } else if (sel.length > 1) {
        titulo = `${sel.length} selecionados`;
        corpo = h('div.prop', null, h('div.note', null, sel.map((el) => el.id).join(', ')),
          h('div.acoes', null, h('button.btn.perigo', { onclick: () => C.removerElementos(store, sel.map((el) => el.id)) }, 'Remover selecionados')));
      } else {
        const el = sel[0];
        titulo = el.id;
        const blocos = { contorno: blocoPoligono, obstaculo: blocoPoligono, poste: blocoPoste, parede: blocoParede,
                         teto: blocoTeto, camera_fixa: blocoCameraFixa }[el.tipo];
        corpo = h('div.prop', null,
          blocoIdentidade(el, doc),
          blocos ? blocos(el, doc) : h('div.note.erro', null, 'tipo desconhecido: ' + el.tipo),
          blocoRegiao(el, doc),
          blocoProblemas(el, est),
          h('div.acoes', null, h('button.btn.perigo', { onclick: () => C.removerElementos(store, [el.id]) }, `Remover ${NOMES[el.tipo] || ''}`)));
      }
      C.redesenhar(container, () => [C.cabecalho('Propriedades', titulo ? h('span.id-sel', null, titulo) : null), corpo]);
    }

    desenhar();
    store.assinar((e, a) => {
      if (e.doc !== a.doc || e.selecao !== a.selecao || e.validacao !== a.validacao) desenhar();
    });
  }

  (E.paineis = E.paineis || {}).propriedades = { montar, lerPar };
})();
