/* Editor de plantas — ui/ferramentas/selecionar.js
 * Clique seleciona (Shift alterna na seleção); clique no vazio limpa. Arrastar:
 *   alça de vértice (contorno/obstáculo) → mover_vertice (snap em vértice/aresta/grade de OUTROS elementos);
 *   canto do teto → redimensiona (canto oposto fixo); alça do poste → raio; alça da câmera fixa → θ (Shift = 15°);
 *   ponta de parede → nova abscissa no mesmo elemento de suporte (sentido mantido);
 *   corpo do elemento → translada (Δ quantizado a 1 mm). Paredes não se arrastam pelo corpo (seguem a fronteira).
 * Duplo clique numa aresta do polígono selecionado → inserir_vertice; Alt+clique num vértice → remover_vertice.
 * Delete/Backspace remove a seleção (pede confirmação se houver paredes apoiadas no elemento). Esc limpa.
 */
(function () {
  'use strict';
  const E = globalThis.Editor, aux = E.vista.aux;
  const [id, rotulo, atalho] = E.ferramentas.ORDEM.find((o) => o[0] === 'selecionar');
  const LIMIAR_PX = 3;
  let arrasto = null;
  const g = () => E.geometria;
  const dicaInicial = 'clique para selecionar · arraste alças ou o elemento · Delete remove · duplo clique na aresta insere vértice';

  // ---------------------------------------------------------------- hit-test (metros)
  function pertoDaCadeia(p, pts, fechada, r) {
    const n = pts.length, m = fechada ? n : n - 1;
    for (let i = 0; i < m; i++) if (g().distPontoSegmento(p, pts[i], pts[(i + 1) % n]) <= r) return i;
    return -1;
  }
  /** elemento sob p, com prioridade: câmera fixa > poste > parede > teto > obstáculo > contorno (só perto da borda) */
  function elementoEm(doc, p, r, s) {
    const ordem = ['camera_fixa', 'poste', 'parede', 'teto', 'obstaculo', 'contorno'];
    for (const tipo of ordem) {
      for (const el of doc.elementos.slice().reverse()) {
        if (el.tipo !== tipo) continue;
        try {
          if (tipo === 'camera_fixa' && g().dist(p, el.ponto) <= r + 4 / s) return el.id;
          if (tipo === 'poste' && g().dist(p, el.centro) <= el.raio + r) return el.id;
          if (tipo === 'parede') {
            const pts = el.suporte ? E.fronteira.suporteParaPolilinha(doc, el.suporte) : el.polilinha;
            if (pertoDaCadeia(p, pts, false, r) >= 0) return el.id;
          }
          if (tipo === 'teto' && g().pontoNoPoligono(p, el.retangulo, r) !== 'fora') return el.id;
          if (tipo === 'obstaculo' && g().pontoNoPoligono(p, el.vertices, r) !== 'fora') return el.id;
          if (tipo === 'contorno' && pertoDaCadeia(p, el.vertices, true, r) >= 0) return el.id;
        } catch (e) { /* elemento inválido no meio da edição: ignora no hit-test */ }
      }
    }
    return null;
  }
  function alcaEm(doc, selecao, p, r, s) {
    for (const idSel of selecao) {
      const el = doc.elementos.find((e) => e.id === idSel); if (!el) continue;
      let lista = []; try { lista = aux.alcas(el, doc, s); } catch (e) { continue; }
      for (const a of lista) if (g().dist(p, a.ponto) <= r) return { el, alca: a };
    }
    return null;
  }

  // ---------------------------------------------------------------- resultado de um arrasto
  const mais = (p, d) => aux.quantizar([p[0] + d[0], p[1] + d[1]]);
  function snapSemProprio(ctx, el, p) {
    const doc = ctx.estado.doc, alvos = ['vertice', 'aresta'].concat(ctx.estado.camadas.grade ? ['grade'] : []);
    return ctx.snap(p, { alvos, elementos: aux.idsAneis(doc).filter((x) => x !== el.id) });
  }
  /** calcula {comando, desenho} do arrasto atual (desenho = pontos/forma provisória para o fantasma) */
  function resultado(ctx, ev) {
    const a = arrasto, el = a.el, doc = ctx.estado.doc;
    if (a.alca) {
      const t = a.alca.tipo;
      if (t === 'vertice') {
        const sn = snapSemProprio(ctx, el, ev.mundo), q = aux.pontoCriacao(sn);
        const v = el.vertices.slice(); v[a.alca.indice] = q;
        return { cmd: { tipo: 'mover_vertice', id: el.id, indice: a.alca.indice, ponto: q }, poligono: v, snap: sn, rotulo: aux.fmtPonto(q) };
      }
      if (t === 'canto') {
        const o = el.retangulo[(a.alca.indice + 2) % 4], q = aux.quantizar(ev.snap.ponto);
        const x0 = Math.min(o[0], q[0]), x1 = Math.max(o[0], q[0]), y0 = Math.min(o[1], q[1]), y1 = Math.max(o[1], q[1]);
        if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return { cmd: null, rotulo: 'sem área' };
        const r = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        return { cmd: { tipo: 'atualizar_elemento', id: el.id, campos: { retangulo: r } }, poligono: r, snap: ev.snap, rotulo: `${aux.fmt(x1 - x0)} × ${aux.fmt(y1 - y0)} m` };
      }
      if (t === 'raio') {
        const raio = Math.round(g().dist(el.centro, ev.mundo) * 1000) / 1000;
        if (raio < 1e-3) return { cmd: null, rotulo: 'raio muito pequeno' };
        return { cmd: { tipo: 'atualizar_elemento', id: el.id, campos: { raio } }, circulo: [el.centro, raio], rotulo: `r = ${aux.fmt(raio, 3)} m` };
      }
      if (t === 'direcao') {
        const ang = aux.angulo(el.ponto, ev.mundo), theta = ev.shift ? aux.arredondarAngulo(ang, 15) : (Math.round(ang * 10) / 10) % 360;
        return { cmd: { tipo: 'atualizar_elemento', id: el.id, campos: { theta } }, setor: { ...el, theta }, rotulo: `θ = ${aux.fmt(theta, 1)}°` };
      }
      if (t === 'ponta') {
        const sup = el.suporte, sn = ctx.snap(ev.mundo, { alvos: ['vertice', 'aresta'], elementos: [sup.elemento] });
        if (sn.tipo !== 'vertice' && sn.tipo !== 'aresta') return { cmd: null, rotulo: 'solte sobre a mesma parede', snap: sn };
        const novo = { ...sup, [a.alca.indice === 0 ? 's_ini' : 's_fim']: sn.s };
        if (Math.abs(novo.s_ini - novo.s_fim) <= 1e-9) return { cmd: null, rotulo: 'trecho vazio', snap: sn };
        let pts = null; try { pts = E.fronteira.suporteParaPolilinha(doc, novo); } catch (e) { /* stub */ }
        return { cmd: { tipo: 'atualizar_elemento', id: el.id, campos: { suporte: novo } }, cadeia: pts, snap: sn,
                 rotulo: `${aux.NOME_SNAP[sn.tipo]} ${aux.descElemento(doc, sup.elemento)} · s = ${aux.fmt(sn.s)}` };
      }
      return { cmd: null };
    }
    // corpo: translação por Δ (1 mm)
    const d = aux.quantizar([ev.mundo[0] - a.inicio[0], ev.mundo[1] - a.inicio[1]]), rot = `Δ (${aux.fmt(d[0])}; ${aux.fmt(d[1])}) m`;
    switch (el.tipo) {
      case 'contorno': case 'obstaculo': { const v = el.vertices.map((p) => mais(p, d)); return { cmd: { tipo: 'atualizar_elemento', id: el.id, campos: { vertices: v } }, poligono: v, rotulo: rot }; }
      case 'teto': { const r = el.retangulo.map((p) => mais(p, d)); return { cmd: { tipo: 'atualizar_elemento', id: el.id, campos: { retangulo: r } }, poligono: r, rotulo: rot }; }
      case 'poste': { const c = mais(el.centro, d); return { cmd: { tipo: 'atualizar_elemento', id: el.id, campos: { centro: c } }, circulo: [c, el.raio], rotulo: rot }; }
      case 'camera_fixa': {
        const sn = ev.snap, p = sn.tipo === 'nenhum' ? mais(el.ponto, d) : aux.pontoCriacao(sn);
        return { cmd: { tipo: 'atualizar_elemento', id: el.id, campos: { ponto: p } }, setor: { ...el, ponto: p }, snap: sn, rotulo: aux.fmtPonto(p) };
      }
      default: return { cmd: null, rotulo: 'a parede segue a fronteira: arraste as pontas' };
    }
  }

  // ---------------------------------------------------------------- remoção
  async function removerSelecao(ctx) {
    const doc = ctx.estado.doc, ids = ctx.estado.selecao.filter((x) => doc.elementos.some((e) => e.id === x));
    if (!ids.length) return;
    const dependentes = doc.elementos.filter((e) => e.tipo === 'parede' && e.suporte && ids.includes(e.suporte.elemento) && !ids.includes(e.id));
    if (dependentes.length) {
      const i = await ctx.escolher({ titulo: `Remover também ${dependentes.length} parede(s) apoiada(s): ${dependentes.map((e) => e.id).join(', ')}?`,
                                     opcoes: ['Remover tudo', 'Cancelar'] });
      if (i !== 0) return;
    }
    for (const x of ids) if (ctx.estado.doc.elementos.some((e) => e.id === x)) ctx.despachar({ tipo: 'remover_elemento', id: x });
    ctx.ui({ selecao: [] });
    ctx.dica(`${ids.length} elemento(s) removido(s)`);
  }

  E.ferramentas.registrar({
    id, rotulo, atalho, cursor: 'default',
    ativar: (ctx) => { arrasto = null; ctx.dica(dicaInicial); },
    desativar: () => { arrasto = null; },
    aoPressionar(ev, ctx) {
      if (ev.botao !== 0) return;
      const est = ctx.estado, doc = est.doc, r = ctx.raio_m, s = ctx.escala, p = ev.mundo;
      const ha = alcaEm(doc, est.selecao, p, r, s);
      if (ha && ev.alt && ha.alca.tipo === 'vertice') { ctx.despachar({ tipo: 'remover_vertice', id: ha.el.id, indice: ha.alca.indice }); return; }
      if (ha) { arrasto = { el: ha.el, alca: ha.alca, inicio: p, bruto: ev.bruto }; return; }
      if (ev.cliques === 2) {
        for (const idSel of est.selecao) {
          const el = doc.elementos.find((e) => e.id === idSel);
          if (!el || (el.tipo !== 'contorno' && el.tipo !== 'obstaculo')) continue;
          const i = pertoDaCadeia(p, el.vertices, true, r);
          if (i >= 0) { ctx.despachar({ tipo: 'inserir_vertice', id: el.id, indice: i + 1, ponto: aux.quantizar(g().projetarNoSegmento(p, el.vertices[i], el.vertices[(i + 1) % el.vertices.length]).ponto) }); return; }
        }
      }
      const alvo = elementoEm(doc, p, r, s);
      if (ev.shift) {
        if (alvo) ctx.ui({ selecao: est.selecao.includes(alvo) ? est.selecao.filter((x) => x !== alvo) : est.selecao.concat([alvo]) });
        return;
      }
      if (!alvo) { if (est.selecao.length) ctx.ui({ selecao: [] }); return; }
      if (!est.selecao.includes(alvo)) ctx.ui({ selecao: [alvo] });
      arrasto = { el: doc.elementos.find((e) => e.id === alvo), alca: null, inicio: p, bruto: ev.bruto };
    },
    aoMover(ev) { if (arrasto) arrasto.ev = ev; },
    aoSoltar(ev, ctx) {
      const a = arrasto; arrasto = null;
      if (!a || Math.hypot(ev.bruto[0] - a.bruto[0], ev.bruto[1] - a.bruto[1]) < LIMIAR_PX) return;
      arrasto = a; const r = resultado(ctx, ev); arrasto = null;
      if (r.cmd) ctx.despachar(r.cmd); else if (r.rotulo) ctx.dica(r.rotulo);
    },
    aoTeclar(tecla, ctx) {
      if (tecla === 'Escape') { if (arrasto) arrasto = null; else ctx.ui({ selecao: [] }); }
      else if (tecla === 'Delete' || tecla === 'Backspace') removerSelecao(ctx);
    },
    desenharFantasma(ctx) {
      if (!arrasto || !arrasto.ev || Math.hypot(arrasto.ev.bruto[0] - arrasto.bruto[0], arrasto.ev.bruto[1] - arrasto.bruto[1]) < LIMIAR_PX) return [];
      const r = resultado(ctx, arrasto.ev), out = [], C = aux.COR, doc = ctx.estado.doc;
      const est = { stroke: C.acento, strokeWidth: 1.8, dash: [6, 4] };
      if (r.poligono) out.push(aux.linha(ctx, r.poligono, { closed: true, ...est }));
      if (r.cadeia) out.push(aux.linha(ctx, r.cadeia, { stroke: C.parede, strokeWidth: 7, opacity: 0.55, dash: [9, 5] }));
      if (r.circulo) { const [x, y] = ctx.mundoParaTela(r.circulo[0]); out.push(new Konva.Circle({ x, y, radius: r.circulo[1] * ctx.escala, ...est, listening: false })); }
      if (r.setor) { const t = aux.tipoCamera(doc, r.setor.camera); out.push(aux.setor(ctx, r.setor.ponto, r.setor.theta, t.fov, t.alcance, { dash: [6, 4] })); }
      if (r.snap) out.push(...aux.marcadorSnap(ctx, r.snap));
      if (r.rotulo) out.push(...aux.balao(ctx, arrasto.ev.mundo, arrasto.el.id, r.rotulo));
      return out;
    },
  });
  aux._selecionar = { elementoEm, alcaEm };   // exposto só para testes
})();
