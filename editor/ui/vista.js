/* Editor de plantas — ui/vista.js
 *
 * Única dona do Konva.Stage e das coordenadas de tela. Ninguém fora daqui usa coordenadas de tela.
 *
 * Convenções (rastreáveis ao):
 *   imagem (px, y ↓) → mundo (m, y ↑):  mundo = ((px − ox)·k, (oy − py)·k),  k = calibracao.m_por_px
 *   sem calibração: identidade 1 px = 1 m  (k = 1, origem (0, 0)) → mundo = (px, −py)
 *   estado.vista = {zoom, pan}:  zoom = px de TELA por px de IMAGEM (zoom 1 = imagem em 100 %);
 *                                pan  = posição na tela (px) da origem do mundo.
 *   escala de tela s = zoom / k  (px de tela por metro);  tela = (pan₀ + x·s, pan₁ − y·s).
 *
 * Camadas, de baixo para cima: imagem < grade < geometria < regioes < previa < ferramenta.
 * Implementadas como Konva.Group dentro de 3 Konva.Layer (fundo = imagem + grade; desenho = geometria + regioes +
 * previa; ferramenta), seguindo o limite recomendado pelo Konva (3–5 Layers, cada Layer é um <canvas>).
 * As 5 primeiras obedecem a estado.camadas; "ferramenta" (fantasma, snap, barra de escala) está sempre visível.
 *
 * Eventos para as ferramentas: ev = {mundo, bruto, snap, shift, ctrl, alt, botao, cliques}
 *   mundo = ponteiro em metros SEM snap; bruto = ponteiro em px de tela; snap = ResultadoSnap com os alvos
 *   padrão (vértice, aresta e, se a grade estiver visível, grade); cliques = 2 num duplo clique (extensão).
 * ctx = {estado, despachar, ui, snap, dica, mundoParaTela, telaParaMundo} + extensões:
 *   mundoParaImagem, imagemParaMundo, raio_m, escala, entrada({titulo, rotulo, valor, em}) -> Promise<string|null>,
 *   escolher({titulo, opcoes, em}) -> Promise<índice|null>.
 * Barra de status: E.vista.status() e E.vista.aoStatus(fn) -> cancelar;
 *   status = {ferramenta, dica, cursor_m, snap, zoom_pct}.
 * Navegação: roda = zoom no cursor; botão do meio ou Espaço + arrastar = mover a vista (com qualquer ferramenta).
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});

  // ------------------------------------------------------------------ constantes visuais (mockup_v1)
  const COR = Object.freeze({
    contorno: '#111', contornoFundo: 'rgba(47,111,222,0.06)', obstaculo: '#333', hachura: '#555',
    parede: '#f08a00', paredeTexto: '#b35f00', teto: '#1f8fff', tetoFundo: 'rgba(31,143,255,0.10)', tetoTexto: '#1565c0',
    posteTexto: '#7a4a00', posicao: '#d62f2f', snap: '#00b894', calibracao: '#c026d3', acento: '#2f6fde',
    fixa: '#7c3aed', fixaFundo: 'rgba(124,58,237,0.10)', grade: 'rgba(154,164,177,0.35)', eixoX: '#e53935', eixoY: '#43a047',
    erro: '#d62f2f', balao: 'rgba(15,23,42,0.92)', balaoTitulo: '#5eead4', balaoTexto: '#e2e8f0',
  });
  const FONTE = 'Inter, "Segoe UI", Roboto, Arial, sans-serif';
  const RAIO_SNAP_PX = 10;                    //
  const ESCALA_MIN = 0.2, ESCALA_MAX = 20000; // limites de s (px/m)
  const PASSOS = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const CAMADAS = ['imagem', 'grade', 'geometria', 'regioes', 'previa', 'ferramenta'];

  // ------------------------------------------------------------------ matemática pura (testada em Node)
  const mat = {
    k: (doc) => (doc && doc.calibracao ? doc.calibracao.m_por_px : 1),
    escala: (vista, k) => vista.zoom / k,
    mundoParaTela: (vista, k, p) => { const s = vista.zoom / k; return [vista.pan[0] + p[0] * s, vista.pan[1] - p[1] * s]; },
    telaParaMundo: (vista, k, q) => { const s = vista.zoom / k; return [(q[0] - vista.pan[0]) / s, (vista.pan[1] - q[1]) / s]; },
    imagemParaMundo: (cal, px) => (cal ? [(px[0] - cal.origem_px[0]) * cal.m_por_px, (cal.origem_px[1] - px[1]) * cal.m_por_px] : [px[0], -px[1]]),
    mundoParaImagem: (cal, p) => (cal ? [p[0] / cal.m_por_px + cal.origem_px[0], cal.origem_px[1] - p[1] / cal.m_por_px] : [p[0], -p[1]]),
    /** zoom por `fator` mantendo fixo o ponto do mundo sob `q` (px de tela); s limitado a [ESCALA_MIN, ESCALA_MAX] */
    zoomEm(vista, k, q, fator) {
      const w = mat.telaParaMundo(vista, k, q);
      const s = Math.min(ESCALA_MAX, Math.max(ESCALA_MIN, (vista.zoom / k) * fator));
      return { zoom: s * k, pan: [q[0] - w[0] * s, q[1] + w[1] * s] };
    },
    /** vista que enquadra a caixa do mundo {min:[x,y], max:[x,y]} numa tela l×a com margem (px) */
    enquadrar(caixa, l, a, k, margem = 64) {
      const w = Math.max(caixa.max[0] - caixa.min[0], 1e-6), h = Math.max(caixa.max[1] - caixa.min[1], 1e-6);
      const s = Math.min(ESCALA_MAX, Math.max(ESCALA_MIN, Math.min((l - 2 * margem) / w, (a - 2 * margem) / h)));
      const cx = (caixa.min[0] + caixa.max[0]) / 2, cy = (caixa.min[1] + caixa.max[1]) / 2;
      return { zoom: s * k, pan: [l / 2 - cx * s, a / 2 + cy * s] };
    },
    /** passo da grade (m): o menor de PASSOS com passo·s ≥ 20 px */
    passoGrade: (s) => PASSOS.find((p) => p * s >= 20) || PASSOS[PASSOS.length - 1],
    /** barra de escala: menor comprimento "redondo" com ≥ 120 px */
    barraEscala(s) {
      for (const L of PASSOS.concat([2000, 5000])) if (L * s >= 120) return { L, px: L * s };
      return { L: 5000, px: 5000 * s };
    },
    raioSnapMetros: (vista, k) => RAIO_SNAP_PX / (vista.zoom / k),
  };

  // ------------------------------------------------------------------ auxiliares para as ferramentas (ui/ferramentas/*)
  const fmt = (x, casas = 2) => (Number.isFinite(x) ? x.toFixed(casas).replace('-', '−').replace('.', ',') : '—');
  const NOME_SNAP = { vertice: 'Vértice', aresta: 'Aresta', grade: 'Grade', ortogonal: 'Ortogonal', nenhum: 'Livre' };
  const aux = {
    COR, FONTE, fmt, NOME_SNAP,
    fmtPonto: (p) => `(${fmt(p[0])}; ${fmt(p[1])})`,
    /** Ponto encaixado em vértice/aresta é mantido exato (fica na fronteira); os demais são quantizados a 1 mm */
    pontoCriacao(snap) {
      if (snap.tipo === 'vertice' || snap.tipo === 'aresta') return snap.ponto.slice();
      return E.geometria.quantizar(snap.ponto, E.tipos.QUANT);
    },
    quantizar: (p) => E.geometria.quantizar(p, E.tipos.QUANT),
    /** projeta p na horizontal ou vertical que passa por o (Shift) */
    ortogonal: (o, p) => (Math.abs(p[0] - o[0]) >= Math.abs(p[1] - o[1]) ? [p[0], o[1]] : [o[0], p[1]]),
    /** ângulo (graus, 0° = +x, anti-horário) de a para b, em [0, 360) */
    angulo(a, b) { const t = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; return ((t % 360) + 360) % 360; },
    arredondarAngulo: (t, passo) => (((Math.round(t / passo) * passo) % 360) + 360) % 360,
    /** "do contorno" / "de obst_1" */
    descElemento: (doc, id) => { const el = doc.elementos.find((e) => e.id === id); return el && el.tipo === 'contorno' ? 'do contorno' : `de ${id}`; },
    novosIds: (antes, depois) => { const a = new Set(antes.elementos.map((e) => e.id)); return depois.elementos.map((e) => e.id).filter((id) => !a.has(id)); },
    /** ids dos elementos que podem suportar parede: contorno e obstáculos poligonais */
    idsAneis: (doc) => doc.elementos.filter((e) => e.tipo === 'contorno' || e.tipo === 'obstaculo').map((e) => e.id),
    /** parâmetros padrão de região na criação (o painel de propriedades ajusta depois) */
    regiaoPadrao: (tipo) => (tipo === 'teto' ? { U: 4, kappa: 1, grade: null, espacamento: { modo: 'U' } }
                                             : { U: tipo === 'poste' ? 4 : 2, kappa: 1, espacamento: { modo: 'U' } }),

    /** alcas(el, doc, s) -> [{tipo, indice?, ponto}]: alças de edição; a mesma lista é desenhada pela vista e
     *  usada no hit-test de Selecionar. s = escala de tela (px/m). */
    alcas(el, doc, s) {
      switch (el.tipo) {
        case 'contorno': case 'obstaculo': return el.vertices.map((p, i) => ({ tipo: 'vertice', indice: i, ponto: p }));
        case 'teto': return el.retangulo.map((p, i) => ({ tipo: 'canto', indice: i, ponto: p }));
        case 'poste': return [{ tipo: 'raio', ponto: [el.centro[0] + el.raio, el.centro[1]] }];
        case 'camera_fixa': {
          const d = 40 / s, t = (el.theta * Math.PI) / 180;
          return [{ tipo: 'direcao', ponto: [el.ponto[0] + d * Math.cos(t), el.ponto[1] + d * Math.sin(t)] }];
        }
        case 'parede': {
          if (!el.suporte || el.suporte.fechada) return [];
          const an = E.fronteira.anel(doc.elementos.find((e) => e.id === el.suporte.elemento));
          return [{ tipo: 'ponta', indice: 0, ponto: E.fronteira.pontoEmS(an, el.suporte.s_ini) },
                  { tipo: 'ponta', indice: 1, ponto: E.fronteira.pontoEmS(an, el.suporte.s_fim) }];
        }
        default: return [];
      }
    },

    // ---- nós Konva reutilizáveis (todos em coordenadas de TELA, via ctx.mundoParaTela)
    linha: (ctx, pts, est = {}) => new Konva.Line({ points: pts.flatMap((p) => ctx.mundoParaTela(p)), listening: false, ...est }),
    marcadorSnap(ctx, snap) {
      if (!snap || snap.tipo === 'nenhum') return [];
      const [x, y] = ctx.mundoParaTela(snap.ponto), out = [];
      const cruz = { stroke: '#222', strokeWidth: 1.2, listening: false };
      out.push(new Konva.Line({ points: [x + 10, y, x + 26, y], ...cruz }), new Konva.Line({ points: [x - 26, y, x - 10, y], ...cruz }),
               new Konva.Line({ points: [x, y - 26, x, y - 10], ...cruz }), new Konva.Line({ points: [x, y + 10, x, y + 26], ...cruz }));
      if (snap.tipo === 'vertice') out.push(new Konva.Rect({ x: x - 7, y: y - 7, width: 14, height: 14, stroke: COR.snap, strokeWidth: 2.4, listening: false }));
      else if (snap.tipo === 'aresta') out.push(new Konva.Rect({ x, y, offsetX: 7, offsetY: 7, width: 14, height: 14, rotation: 45, stroke: COR.snap, strokeWidth: 2.4, listening: false }));
      else out.push(new Konva.Circle({ x, y, radius: 6, stroke: COR.snap, strokeWidth: 2, listening: false }));
      out.push(new Konva.Circle({ x, y, radius: 2, fill: COR.snap, listening: false }));
      return out;
    },
    /** balão escuro do mockup ("◆ Aresta do contorno" / detalhe) ancorado em p (mundo) */
    balao(ctx, p, titulo, texto) {
      const [x, y] = ctx.mundoParaTela(p);
      const larg = Math.max(titulo.length * 6.6, (texto || '').length * 6.0) + 20, alt = texto ? 34 : 20;
      const g = new Konva.Group({ x: x + 16, y: y - 40, listening: false });
      g.add(new Konva.Rect({ width: larg, height: alt, cornerRadius: 5, fill: COR.balao }));
      g.add(new Konva.Text({ x: 9, y: 4, text: titulo, fontFamily: FONTE, fontSize: 11, fontStyle: 'bold', fill: COR.balaoTitulo }));
      if (texto) g.add(new Konva.Text({ x: 9, y: 18, text: texto, fontFamily: FONTE, fontSize: 11, fill: COR.balaoTexto }));
      return [g];
    },
    /** etiqueta colorida (ex.: "calibração: 14,00 m") centrada em q (px de tela) */
    etiqueta(q, texto, cor) {
      const larg = texto.length * 6.4 + 16, g = new Konva.Group({ x: q[0] - larg / 2, y: q[1] - 10, listening: false });
      g.add(new Konva.Rect({ width: larg, height: 20, cornerRadius: 4, fill: cor }));
      g.add(new Konva.Text({ x: 8, y: 4, text: texto, fontFamily: FONTE, fontSize: 11.5, fontStyle: 'bold', fill: '#fff' }));
      return g;
    },
    /** setor de câmera (FOV, alcance) SEM oclusão; theta em graus no mundo */
    setor(ctx, p, theta, fov, alcance, est = {}) {
      const [x, y] = ctx.mundoParaTela(p), r = alcance * ctx.escala;
      const base = { fill: COR.fixaFundo, stroke: COR.fixa, strokeWidth: 1.2, listening: false, ...est };
      if (fov >= 360) return new Konva.Circle({ x, y, radius: r, ...base });
      // mundo anti-horário (y ↑) → tela horária (y ↓): ângulo de tela = −θ; Wedge varre `angle` a partir de `rotation`
      return new Konva.Wedge({ x, y, radius: r, angle: fov, rotation: -theta - fov / 2, ...base });
    },
    tipoCamera: (doc, nome) => doc.instancia.tipos.find((t) => t.nome === nome) || doc.instancia.tipos[0] || { nome, fov: 90, alcance: 5 },

    /** Ponto de desenho livre: snap padrão do evento; com Shift, ortogonal ao ponto anterior. -> {ponto, tipo} */
    pontoDesenho(ev, anterior) {
      if (ev.shift && anterior) return { ponto: aux.quantizar(aux.ortogonal(anterior, ev.snap.tipo === 'nenhum' ? ev.mundo : ev.snap.ponto)), tipo: 'ortogonal' };
      return { ponto: aux.pontoCriacao(ev.snap), tipo: ev.snap.tipo, snap: ev.snap };
    },

    /** Fábrica das ferramentas de polígono (Contorno, Obstáculo). cfg = {id, rotulo, atalho, cor, dicaInicial,
     *  concluir(vertices, ctx), retanguloPorArrasto?: boolean}.  Clique adiciona vértice; clique no 1º vértice,
     *  duplo clique, botão direito ou Enter conclui; Backspace remove o último; Esc cancela. */
    ferramentaPoligono(cfg) {
      let pts = [], cursor = null, arrasto = null;
      const reiniciar = (ctx) => { pts = []; arrasto = null; ctx.dica(cfg.dicaInicial); };
      function concluir(ctx) {
        const v = pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
        if (v.length > 1 && v[0][0] === v[v.length - 1][0] && v[0][1] === v[v.length - 1][1]) v.pop();
        if (v.length < 3) { ctx.dica('são necessários pelo menos 3 vértices'); return; }
        pts = []; cfg.concluir(v, ctx);
      }
      return {
        id: cfg.id, rotulo: cfg.rotulo, atalho: cfg.atalho, cursor: 'crosshair',
        ativar: reiniciar, desativar: (ctx) => { pts = []; arrasto = null; cursor = null; ctx.dica(''); },
        aoPressionar(ev, ctx) {
          if (ev.botao === 2) { concluir(ctx); return; }
          if (ev.botao !== 0) return;
          if (ev.cliques === 2 && pts.length >= 3) { concluir(ctx); return; }
          const q = aux.pontoDesenho(ev, pts[pts.length - 1]);
          if (pts.length >= 3 && Math.hypot(q.ponto[0] - pts[0][0], q.ponto[1] - pts[0][1]) <= ctx.raio_m) { concluir(ctx); return; }
          if (!pts.length && cfg.retanguloPorArrasto) arrasto = { inicio: q.ponto, bruto: ev.bruto };
          pts.push(q.ponto);
          ctx.dica(`${pts.length} vértice(s) · clique no 1º vértice, duplo clique ou Enter conclui · Backspace desfaz · Esc cancela`);
        },
        aoMover(ev) { cursor = { ev, q: aux.pontoDesenho(ev, pts[pts.length - 1]) }; },
        aoSoltar(ev, ctx) {
          const a = arrasto; arrasto = null;
          if (!a || pts.length !== 1 || Math.hypot(ev.bruto[0] - a.bruto[0], ev.bruto[1] - a.bruto[1]) < 6) return;
          const b = aux.pontoCriacao(ev.snap), x0 = Math.min(a.inicio[0], b[0]), x1 = Math.max(a.inicio[0], b[0]);
          const y0 = Math.min(a.inicio[1], b[1]), y1 = Math.max(a.inicio[1], b[1]);
          if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) { reiniciar(ctx); return; }
          pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; concluir(ctx);
        },
        aoTeclar(tecla, ctx) {
          if (tecla === 'Escape') reiniciar(ctx);
          else if (tecla === 'Enter') concluir(ctx);
          else if (tecla === 'Backspace' && pts.length) { pts.pop(); if (!pts.length) reiniciar(ctx); }
        },
        desenharFantasma(ctx) {
          const out = [], c = cursor && cursor.q.ponto;
          if (arrasto && c && pts.length === 1) {
            const a = arrasto.inicio;
            out.push(aux.linha(ctx, [a, [c[0], a[1]], c, [a[0], c[1]]], { closed: true, stroke: cfg.cor, strokeWidth: 1.6, dash: [6, 4] }));
          } else if (pts.length) {
            const cadeia = c ? pts.concat([c]) : pts;
            out.push(aux.linha(ctx, cadeia, { stroke: cfg.cor, strokeWidth: 2, lineJoin: 'round' }));
            if (c && pts.length >= 2) out.push(aux.linha(ctx, [c, pts[0]], { stroke: cfg.cor, strokeWidth: 1, dash: [4, 4], opacity: 0.6 }));
            pts.forEach((p, i) => { const [x, y] = ctx.mundoParaTela(p); out.push(new Konva.Rect({ x: x - 3.5, y: y - 3.5, width: 7, height: 7, fill: i ? '#fff' : cfg.cor, stroke: cfg.cor, strokeWidth: 1.3, listening: false })); });
          }
          if (cursor) {
            out.push(...aux.marcadorSnap(ctx, { ponto: c, tipo: cursor.q.tipo }));
            const ult = pts[pts.length - 1];
            const det = ult ? `lado ${fmt(Math.hypot(c[0] - ult[0], c[1] - ult[1]))} m · ${aux.fmtPonto(c)}` : aux.fmtPonto(c);
            if (cursor.q.tipo !== 'nenhum' || pts.length) out.push(...aux.balao(ctx, c, `◆ ${NOME_SNAP[cursor.q.tipo] || 'Livre'}`, det));
          }
          return out;
        },
      };
    },
  };

  // ------------------------------------------------------------------ estado interno
  let st = null;          // preenchido em criar()
  let storeRef = null;    // store em uso (criar() ou _criarContexto() nos testes)
  const ouvintesStatus = new Set();
  let statusAtual = { ferramenta: '', dica: '', cursor_m: null, snap: 'nenhum', zoom_pct: 100 };
  const avisados = new Set();
  function avisarUmaVez(chave, e) { if (!avisados.has(chave)) { avisados.add(chave); console.warn(`[vista] ${chave}:`, e && e.message ? e.message : e); } }

  const vistaAtual = () => storeRef.estado().vista;
  const kAtual = () => mat.k(storeRef.estado().doc);
  const m2t = (p) => mat.mundoParaTela(vistaAtual(), kAtual(), p);
  const t2m = (q) => mat.telaParaMundo(vistaAtual(), kAtual(), q);
  const escalaAtual = () => mat.escala(vistaAtual(), kAtual());

  function publicarStatus(campos) {
    statusAtual = { ...statusAtual, ...campos };
    for (const fn of ouvintesStatus) { try { fn(statusAtual); } catch (e) { avisarUmaVez('ouvinte de status', e); } }
  }

  function calcSnap(p, op = {}) {
    const est = storeRef.estado();
    const alvos = op.alvos || ['vertice', 'aresta'].concat(est.camadas.grade ? ['grade'] : []);
    try {
      return E.snap.snap(est.doc, p, { raio_m: mat.raioSnapMetros(est.vista, mat.k(est.doc)), passo_grade_m: mat.passoGrade(escalaAtual()), ...op, alvos });
    } catch (e) { avisarUmaVez('snap indisponível (núcleo em stub?)', e); return { ponto: p.slice(), tipo: 'nenhum' }; }
  }

  // ------------------------------------------------------------------ sobreposições HTML (entrada de número, escolha)
  function sobreposicao(em, montar) {
    return new Promise((resolver) => {
      const caixa = document.createElement('div');
      const [x, y] = em ? m2t(em) : [st.stage.width() / 2 - 120, st.stage.height() / 2 - 40];
      Object.assign(caixa.style, { position: 'absolute', left: '0px', top: '0px', visibility: 'hidden', zIndex: 20, background: '#0f172a', color: '#e2e8f0',
        border: '1px solid #334155', borderRadius: '6px', padding: '10px 12px', font: `12px ${FONTE}`, boxShadow: '0 6px 20px rgba(0,0,0,.35)',
        display: 'flex', flexDirection: 'column', gap: '8px', minWidth: '240px' });
      let feito = false;
      const fim = (v) => { if (feito) return; feito = true; caixa.remove(); st.sobreposicao = null; resolver(v); };
      montar(caixa, fim);
      st.container.appendChild(caixa); st.sobreposicao = caixa;
      // posiciona junto ao ponto, sem sair do canvas
      caixa.style.left = `${Math.max(8, Math.min(x + 14, st.stage.width() - caixa.offsetWidth - 8))}px`;
      caixa.style.top = `${Math.max(8, Math.min(y + 14, st.stage.height() - caixa.offsetHeight - 8))}px`;
      caixa.style.visibility = 'visible';
      // foco no campo; nas escolhas, na própria caixa (um Enter remanescente não aciona um botão por engano)
      const inp = caixa.querySelector('input'); caixa.tabIndex = -1; (inp || caixa).focus();
    });
  }
  const estiloBotao = (pri) => `background:${pri ? COR.acento : '#33373e'};color:#fff;border:1px solid ${pri ? COR.acento : '#444a53'};border-radius:5px;padding:4px 10px;font:12px ${FONTE};cursor:pointer`;
  function entrada({ titulo, rotulo, valor = '', em }) {
    return sobreposicao(em, (c, fim) => {
      c.innerHTML = `<b style="color:#fff"></b><label style="display:flex;flex-direction:column;gap:6px"><span style="color:#9aa3ae"></span>
        <input style="flex:1;background:#15171a;border:1px solid #3b4048;border-radius:4px;padding:4px 8px;color:#eef1f4;text-align:right;font:12px inherit"></label>
        <div style="display:flex;gap:6px;justify-content:flex-end"><button data-v="0" style="${estiloBotao(false)}">Cancelar</button><button data-v="1" style="${estiloBotao(true)}">OK</button></div>`;
      c.querySelector('b').textContent = titulo || ''; c.querySelector('label span').textContent = rotulo || '';
      const inp = c.querySelector('input'); inp.value = valor;
      c.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) fim(b.dataset.v === '1' ? inp.value : null); });
      inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); fim(inp.value); } if (ev.key === 'Escape') fim(null); });
      setTimeout(() => inp.select(), 0);
    });
  }
  function escolher({ titulo, opcoes, em }) {
    return sobreposicao(em, (c, fim) => {
      c.innerHTML = '<b style="color:#fff"></b><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"></div>';
      c.querySelector('b').textContent = titulo || '';
      opcoes.forEach((o, i) => { const b = document.createElement('button'); b.textContent = o; b.dataset.i = i; b.style.cssText = estiloBotao(i === 0); c.lastChild.appendChild(b); });
      c.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) fim(Number(b.dataset.i)); });
      c.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Escape') fim(null); });
    });
  }

  // ------------------------------------------------------------------ contexto das ferramentas
  function criarContexto(store) {
    storeRef = store;
    return {
      get estado() { return store.estado(); },
      despachar: (cmd) => store.despachar(cmd),
      ui: (campos) => store.ui(campos),
      snap: (p, op) => calcSnap(p, op),
      dica: (texto) => publicarStatus({ dica: texto || '' }),
      mundoParaTela: m2t, telaParaMundo: t2m,
      mundoParaImagem: (p) => mat.mundoParaImagem(store.estado().doc.calibracao, p),
      imagemParaMundo: (px) => mat.imagemParaMundo(store.estado().doc.calibracao, px),
      get raio_m() { return mat.raioSnapMetros(store.estado().vista, mat.k(store.estado().doc)); },
      get escala() { return escalaAtual(); },
      entrada, escolher,
    };
  }

  // ------------------------------------------------------------------ desenho
  function padraoHachura() {
    const c = document.createElement('canvas'); c.width = c.height = 6;
    const g = c.getContext('2d'); g.strokeStyle = COR.hachura; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(-1, 7); g.lineTo(7, -1); g.moveTo(-1, 1); g.lineTo(1, -1); g.moveTo(5, 7); g.lineTo(7, 5); g.stroke();
    return c;
  }
  const pl = (pts) => pts.flatMap((p) => m2t(p));
  const txt = (x, y, text, fill, est = {}) => new Konva.Text({ x, y, text, fill, fontFamily: FONTE, fontSize: 12, fontStyle: 'bold', listening: false, ...est });
  const brilho = (sel) => (sel ? { shadowColor: COR.acento, shadowBlur: 10, shadowOpacity: 0.9 } : {});
  const alca = (q, cor, quadrada) => (quadrada
    ? new Konva.Rect({ x: q[0] - 4, y: q[1] - 4, width: 8, height: 8, fill: '#fff', stroke: cor, strokeWidth: 1.6, listening: false })
    : new Konva.Circle({ x: q[0], y: q[1], radius: 5, fill: '#fff', stroke: cor, strokeWidth: 2.2, listening: false }));

  function seguro(chave, fn) { try { fn(); } catch (e) { avisarUmaVez(chave, e); } }

  function desenharImagem(camada, doc) {
    camada.destroyChildren();
    const im = doc.imagem;
    if (im && im.dados) {
      if (!st.cacheImagem || st.cacheImagem.dados !== im.dados) {
        const el = new Image(); el.onload = () => redesenhar(); el.src = im.dados;
        st.cacheImagem = { dados: im.dados, el };
      }
      const el = st.cacheImagem.el;
      if (el.complete && el.naturalWidth && im.visivel !== false) {
        // px de imagem → tela: (pan₀ + (px − ox)·zoom, pan₁ + (py − oy)·zoom)  (s = zoom/k)
        const z = vistaAtual().zoom, o = doc.calibracao ? doc.calibracao.origem_px : [0, 0], pan = vistaAtual().pan;
        camada.add(new Konva.Image({ image: el, x: pan[0] - o[0] * z, y: pan[1] - o[1] * z, scaleX: z, scaleY: z,
                                     opacity: im.opacidade ?? 1, listening: false }));
      }
    }
    const cal = doc.calibracao;
    if (cal) {   // linha de calibração (mockup: magenta tracejada + etiqueta)
      const a = m2t(mat.imagemParaMundo(cal, cal.p1_px)), b = m2t(mat.imagemParaMundo(cal, cal.p2_px));
      camada.add(new Konva.Line({ points: [...a, ...b], stroke: COR.calibracao, strokeWidth: 1.6, dash: [4, 3], listening: false }));
      for (const q of [a, b]) camada.add(new Konva.Circle({ x: q[0], y: q[1], radius: 4, fill: COR.calibracao, listening: false }));
      camada.add(aux.etiqueta([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], `calibração: ${fmt(cal.distancia_m)} m`, COR.calibracao));
    }
  }

  function desenharGrade(camada) {
    camada.destroyChildren();
    const L = st.stage.width(), A = st.stage.height(), s = escalaAtual(), passo = mat.passoGrade(s);
    const p0 = t2m([0, A]), p1 = t2m([L, 0]);
    const est = { stroke: COR.grade, strokeWidth: 0.6, listening: false };
    for (let i = Math.ceil(p0[0] / passo); i * passo <= p1[0]; i++) { const x = m2t([i * passo, 0])[0]; camada.add(new Konva.Line({ points: [x, 0, x, A], ...est })); }
    for (let j = Math.ceil(p0[1] / passo); j * passo <= p1[1]; j++) { const y = m2t([0, j * passo])[1]; camada.add(new Konva.Line({ points: [0, y, L, y], ...est })); }
    const [ox, oy] = m2t([0, 0]);   // eixos na origem do mundo
    camada.add(new Konva.Line({ points: [ox, oy, ox + 34, oy], stroke: COR.eixoX, strokeWidth: 2, listening: false }));
    camada.add(new Konva.Line({ points: [ox, oy, ox, oy - 34], stroke: COR.eixoY, strokeWidth: 2, listening: false }));
    camada.add(txt(ox + 30, oy + 4, 'x', COR.eixoX, { fontSize: 10, fontStyle: 'normal' }));
    camada.add(txt(ox - 12, oy - 34, 'y', COR.eixoY, { fontSize: 10, fontStyle: 'normal' }));
  }

  function desenharGeometria(camada, doc, sel) {
    camada.destroyChildren();
    const s = escalaAtual();
    for (const el of doc.elementos) seguro('desenhar ' + el.tipo, () => {
      const eSel = sel.has(el.id);
      if (el.tipo === 'contorno') {
        camada.add(new Konva.Line({ points: pl(el.vertices), closed: true, fill: COR.contornoFundo, stroke: COR.contorno, strokeWidth: 2.2, lineJoin: 'miter', listening: false, ...brilho(eSel) }));
        for (const v of el.vertices) { const [x, y] = m2t(v); camada.add(new Konva.Rect({ x: x - 3.5, y: y - 3.5, width: 7, height: 7, fill: '#fff', stroke: eSel ? COR.acento : COR.contorno, strokeWidth: 1.3, listening: false })); }
      } else if (el.tipo === 'obstaculo') {
        camada.add(new Konva.Line({ points: pl(el.vertices), closed: true, fillPatternImage: st.hachura, fillPatternRepeat: 'repeat', stroke: COR.obstaculo, strokeWidth: 1.6, listening: false, ...brilho(eSel) }));
        if (eSel) for (const v of el.vertices) camada.add(alca(m2t(v), COR.acento, true));
      } else if (el.tipo === 'poste') {
        const [x, y] = m2t(el.centro), r = el.raio * s;
        camada.add(new Konva.Circle({ x, y, radius: r, fillPatternImage: st.hachura, fillPatternRepeat: 'repeat', stroke: COR.obstaculo, strokeWidth: 1.6, listening: false, ...brilho(eSel) }));
        camada.add(txt(x + r + 6, y + r - 2, el.id, COR.posteTexto));
        if (eSel) camada.add(alca(m2t(aux.alcas(el, doc, s)[0].ponto), COR.acento, false));
      } else if (el.tipo === 'camera_fixa') {
        const t = aux.tipoCamera(doc, el.camera), ctx = { mundoParaTela: m2t, escala: s };
        camada.add(aux.setor(ctx, el.ponto, el.theta, t.fov, t.alcance, eSel ? { strokeWidth: 2 } : {}));
        const [x, y] = m2t(el.ponto), [dx, dy] = m2t(aux.alcas(el, doc, s)[0].ponto);
        camada.add(new Konva.Line({ points: [x, y, dx, dy], stroke: COR.fixa, strokeWidth: 2, listening: false }));
        camada.add(new Konva.Rect({ x: x - 6, y: y - 6, width: 12, height: 12, cornerRadius: 2, fill: COR.fixa, stroke: '#fff', strokeWidth: 1.6, listening: false, ...brilho(eSel) }));
        camada.add(txt(x + 9, y + 6, el.id, COR.fixa));
        if (eSel) camada.add(alca([dx, dy], COR.fixa, false));
      }
    });
  }

  function rotuloParede(camada, doc, el, pts) {
    // meio da polilinha (por comprimento), deslocado 16 px para fora da região livre
    let L = 0; const seg = [];
    for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); L += d; }
    let acc = 0, i = 0; while (i < seg.length - 1 && acc + seg[i] < L / 2) acc += seg[i++];
    const a = pts[i], b = pts[i + 1] || pts[i], t = seg[i] ? (L / 2 - acc) / seg[i] : 0;
    const m = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let n = [-(b[1] - a[1]) / d, (b[0] - a[0]) / d];
    const s = escalaAtual(), prova = [m[0] + (n[0] * 6) / s, m[1] + (n[1] * 6) / s];
    const sup = el.suporte && doc.elementos.find((e) => e.id === el.suporte.elemento);
    try {
      const dentro = sup && E.geometria.pontoNoPoligono(prova, sup.vertices) === 'dentro';
      if ((sup && sup.tipo === 'contorno' && dentro) || (sup && sup.tipo === 'obstaculo' && !dentro)) n = [-n[0], -n[1]];
    } catch (e) { avisarUmaVez('rótulo de parede', e); }
    const [x, y] = m2t([m[0] + (n[0] * 16) / s, m[1] + (n[1] * 16) / s]);
    camada.add(txt(x - el.id.length * 3.4, y - 7, el.id, COR.paredeTexto));
  }

  function desenharRegioes(camada, doc, sel) {
    camada.destroyChildren();
    for (const el of doc.elementos) seguro('desenhar ' + el.tipo, () => {
      const eSel = sel.has(el.id);
      if (el.tipo === 'parede') {
        const solta = !el.suporte, pts = solta ? el.polilinha : E.fronteira.suporteParaPolilinha(doc, el.suporte);
        camada.add(new Konva.Line({ points: pl(pts), stroke: solta ? COR.erro : COR.parede, strokeWidth: eSel ? 9 : 7, dash: solta ? [6, 4] : undefined,
                                    lineJoin: 'round', lineCap: 'butt', listening: false, ...brilho(eSel) }));
        rotuloParede(camada, doc, el, pts);
        if (eSel) for (const p of [pts[0], pts[pts.length - 1]]) camada.add(alca(m2t(p), COR.parede, false));
      } else if (el.tipo === 'teto') {
        camada.add(new Konva.Line({ points: pl(el.retangulo), closed: true, fill: COR.tetoFundo, stroke: COR.teto, strokeWidth: eSel ? 2.4 : 1.6, dash: [7, 4], listening: false, ...brilho(eSel) }));
        const v = el.retangulo, Lx = Math.hypot(v[1][0] - v[0][0], v[1][1] - v[0][1]), Ly = Math.hypot(v[3][0] - v[0][0], v[3][1] - v[0][1]);
        let grade = el.regiao.grade;
        if (!grade && el.regiao.U > 0) try { grade = E.posicoes.escolherGrade(el.regiao.U, Lx, Ly); } catch (e) { avisarUmaVez('escolherGrade', e); }
        const [x, y] = m2t(v[3]);
        camada.add(txt(x + 6, y + 6, grade ? `${el.id} · ${grade[0]}×${grade[1]}` : el.id, COR.tetoTexto));
        if (eSel) for (const p of v) camada.add(alca(m2t(p), COR.teto, true));
      }
    });
  }

  function desenharPrevia(camada, doc) {
    camada.destroyChildren();
    if (st.cachePrevia.doc !== doc) {   // gerarPosicoes só quando o documento muda (zoom/pan só reprojetam)
      st.cachePrevia = { doc, r: null };
      try { st.cachePrevia.r = E.posicoes.gerarPosicoes(doc); } catch (e) { avisarUmaVez('prévia das posições', e); }
    }
    const r = st.cachePrevia.r; if (!r) return;
    for (const d of r.descartados || []) {   // ponto da grade do teto descartado (fora de P): × vermelho
      const [x, y] = m2t(d.ponto), e = { stroke: COR.posicao, strokeWidth: 2.4, listening: false };
      camada.add(new Konva.Line({ points: [x - 6, y - 6, x + 6, y + 6], ...e }), new Konva.Line({ points: [x - 6, y + 6, x + 6, y - 6], ...e }));
    }
    for (const p of r.posicoes) {
      const [x, y] = m2t(p.ponto);
      camada.add(new Konva.Circle({ x, y, radius: 5.2, fill: COR.posicao, stroke: '#fff', strokeWidth: 1.6, listening: false }));
      if (p.kappa > 1) {
        camada.add(new Konva.Rect({ x: x + 5, y: y - 17, width: 15 + (p.kappa > 9 ? 6 : 0), height: 13, cornerRadius: 3, fill: COR.posicao, listening: false }));
        camada.add(txt(x + 8, y - 15, `×${p.kappa}`, '#fff', { fontSize: 10 }));
      }
    }
  }

  function desenharHud(grupo) {
    grupo.destroyChildren();
    const s = escalaAtual(), { L, px } = mat.barraEscala(s), seg = px / 5, x0 = 12, y0 = 12;
    grupo.add(new Konva.Rect({ x: x0, y: y0, width: px + 46, height: 28, cornerRadius: 4, fill: 'rgba(255,255,255,0.85)', listening: false }));
    for (let i = 0; i < 5; i++) grupo.add(new Konva.Rect({ x: x0 + 6 + i * seg, y: y0 + 16, width: seg, height: 5, fill: i % 2 ? '#fff' : '#222', stroke: '#222', strokeWidth: 0.8, listening: false }));
    grupo.add(txt(x0 + 3, y0 + 3, '0', '#333', { fontSize: 10.5, fontStyle: 'normal' }));
    grupo.add(txt(x0 + px - 4, y0 + 3, `${fmt(L, L < 1 ? 2 : 0)} m`, '#333', { fontSize: 10.5, fontStyle: 'normal' }));
  }

  function redesenharFantasma() {
    const g = st.grupoFantasma; g.destroyChildren();
    const f = E.ferramentas.obter(storeRef.estado().ferramenta);
    if (f) seguro('fantasma ' + f.id, () => { for (const n of f.desenharFantasma(st.ctx) || []) g.add(n); });
    st.camadas.ferramenta.batchDraw();
  }

  function redesenhar() {
    if (!st) return;
    const est = storeRef.estado(), doc = est.doc, sel = new Set(est.selecao), c = st.camadas;
    for (const nome of CAMADAS.slice(0, 5)) c[nome].visible(est.camadas[nome] !== false);
    seguro('imagem', () => desenharImagem(c.imagem, doc));
    seguro('grade', () => desenharGrade(c.grade));
    desenharGeometria(c.geometria, doc, sel);
    desenharRegioes(c.regioes, doc, sel);
    seguro('previa', () => desenharPrevia(c.previa, doc));
    desenharHud(st.grupoHud);
    for (const l of st.layers) l.batchDraw();
    redesenharFantasma();
    publicarStatus({ zoom_pct: Math.round(est.vista.zoom * 1000) / 10 });
  }

  // ------------------------------------------------------------------ ferramentas e eventos
  function trocarFerramenta(nova, antiga) {
    const fa = antiga && E.ferramentas.obter(antiga), fn = E.ferramentas.obter(nova);
    if (fa) seguro('desativar ' + fa.id, () => fa.desativar(st.ctx));
    publicarStatus({ ferramenta: fn ? fn.rotulo : nova, dica: '' });
    if (fn) seguro('ativar ' + fn.id, () => fn.ativar(st.ctx));
    trocarCursor();
    redesenharFantasma();
  }

  function montarEvento(dom, q) {
    const mundo = t2m(q), snap = calcSnap(mundo);
    return { mundo, bruto: q, snap, shift: !!dom.shiftKey, ctrl: !!(dom.ctrlKey || dom.metaKey), alt: !!dom.altKey,
             botao: dom.button ?? 0, cliques: 1 };
  }
  function encaminhar(metodo, ev) {
    const f = E.ferramentas.obter(storeRef.estado().ferramenta);
    st.ultimoEv = ev;
    if (f) seguro(`${f.id}.${metodo}`, () => f[metodo](ev, st.ctx));
    publicarStatus({ cursor_m: ev.mundo, snap: ev.snap.tipo });
    redesenharFantasma();
  }
  function posTela(dom) { const r = st.container.getBoundingClientRect(); return [dom.clientX - r.left, dom.clientY - r.top]; }

  function ligarEventos() {
    const el = st.container;
    const naSobreposicao = (dom) => st.sobreposicao && st.sobreposicao.contains(dom.target);
    el.addEventListener('contextmenu', (dom) => dom.preventDefault());
    el.addEventListener('pointerdown', (dom) => {
      if (naSobreposicao(dom)) return;
      const q = posTela(dom);
      try { el.setPointerCapture(dom.pointerId); } catch (e) { /* sem captura: segue */ }
      if (dom.button === 1 || st.espaco) { dom.preventDefault(); st.pan = { q0: q, pan0: vistaAtual().pan.slice() }; el.style.cursor = 'grabbing'; return; }
      const ev = montarEvento(dom, q), agora = performance.now(), u = st.ultimoClique;
      if (u && agora - u.t < 350 && Math.hypot(q[0] - u.q[0], q[1] - u.q[1]) < 5) ev.cliques = 2;
      st.ultimoClique = { t: agora, q };
      encaminhar('aoPressionar', ev);
    });
    el.addEventListener('pointermove', (dom) => {
      if (naSobreposicao(dom)) return;
      const q = posTela(dom);
      if (st.pan) { const v = vistaAtual(); storeRef.ui({ vista: { zoom: v.zoom, pan: [st.pan.pan0[0] + q[0] - st.pan.q0[0], st.pan.pan0[1] + q[1] - st.pan.q0[1]] } }); return; }
      encaminhar('aoMover', montarEvento(dom, q));
    });
    el.addEventListener('pointerup', (dom) => {
      if (st.pan) { st.pan = null; trocarCursor(); return; }
      if (naSobreposicao(dom)) return;
      encaminhar('aoSoltar', montarEvento(dom, posTela(dom)));
    });
    el.addEventListener('wheel', (dom) => {
      dom.preventDefault();
      const dy = dom.deltaMode === 1 ? dom.deltaY * 16 : dom.deltaY;
      storeRef.ui({ vista: mat.zoomEm(vistaAtual(), kAtual(), posTela(dom), Math.exp(-dy * 0.0015)) });
    }, { passive: false });

    const ignorar = (dom) => st.sobreposicao || (dom.target && dom.target.closest && dom.target.closest('input, textarea, select, [contenteditable]'));
    window.addEventListener('keydown', (dom) => {
      if (ignorar(dom)) return;
      if (dom.key === ' ') { dom.preventDefault(); if (!st.espaco) { st.espaco = true; trocarCursor(); } return; }
      if (dom.key === 'Alt') dom.preventDefault();
      const f = E.ferramentas.obter(storeRef.estado().ferramenta);
      if (f && !dom.ctrlKey && !dom.metaKey) {
        if (['Backspace', 'Delete', 'Enter', 'Escape'].includes(dom.key)) dom.preventDefault();
        seguro(`${f.id}.aoTeclar`, () => f.aoTeclar(dom.key, st.ctx));
        redesenharFantasma();
      }
      remodificar(dom);
    });
    window.addEventListener('keyup', (dom) => {
      if (dom.key === ' ') { st.espaco = false; trocarCursor(); }
      if (!ignorar(dom)) remodificar(dom);
    });
    new ResizeObserver(() => { st.stage.size({ width: el.clientWidth, height: el.clientHeight }); redesenhar(); }).observe(el);
  }
  /** Shift/Alt/Ctrl mudam o fantasma sem mover o mouse (ex.: Alt inverte o sentido da parede) */
  function remodificar(dom) {
    if (!st.ultimoEv || !['Shift', 'Alt', 'Control', 'Meta'].includes(dom.key)) return;
    encaminhar('aoMover', { ...st.ultimoEv, shift: dom.shiftKey, alt: dom.altKey, ctrl: dom.ctrlKey || dom.metaKey });
  }
  function trocarCursor() {
    const f = E.ferramentas.obter(storeRef.estado().ferramenta);
    st.container.style.cursor = st.espaco ? 'grab' : f ? f.cursor : 'default';
  }

  // ------------------------------------------------------------------ API pública
  function caixaConteudo(doc) {
    const pts = [];
    const c = doc.elementos.find((e) => e.tipo === 'contorno');
    if (c) pts.push(...c.vertices);
    else {
      for (const e of doc.elementos) {
        if (e.vertices) pts.push(...e.vertices);
        if (e.retangulo) pts.push(...e.retangulo);
        if (e.centro) pts.push([e.centro[0] - e.raio, e.centro[1] - e.raio], [e.centro[0] + e.raio, e.centro[1] + e.raio]);
        if (e.ponto) pts.push(e.ponto);
      }
      if (!pts.length && doc.imagem && doc.imagem.largura_px) {
        const cal = doc.calibracao;
        pts.push(mat.imagemParaMundo(cal, [0, 0]), mat.imagemParaMundo(cal, [doc.imagem.largura_px, doc.imagem.altura_px]));
      }
    }
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] };
  }

  E.vista = {
    /** criar(container, store): cria o Stage e as 6 camadas, assina o store e liga os eventos. */
    criar(container, store) {
      if (typeof Konva === 'undefined') throw new Error('Konva não carregado (vendor/konva-10.11.0.min.js)');
      storeRef = store;
      const stage = new Konva.Stage({ container, width: container.clientWidth || 800, height: container.clientHeight || 600 });
      const fundo = new Konva.Layer({ listening: false, name: 'fundo' }), desenho = new Konva.Layer({ listening: false, name: 'desenho' });
      const camadas = { ferramenta: new Konva.Layer({ listening: false, name: 'ferramenta' }) };
      for (const nome of CAMADAS.slice(0, 5)) { camadas[nome] = new Konva.Group({ listening: false, name: nome }); (nome === 'imagem' || nome === 'grade' ? fundo : desenho).add(camadas[nome]); }
      stage.add(fundo, desenho, camadas.ferramenta);
      st = { store, stage, container, camadas, layers: [fundo, desenho, camadas.ferramenta], hachura: padraoHachura(), cachePrevia: { doc: null, r: null }, cacheImagem: null,
             ultimoEv: null, ultimoClique: null, espaco: false, pan: null, sobreposicao: null };
      st.grupoHud = new Konva.Group({ listening: false }); st.grupoFantasma = new Konva.Group({ listening: false });
      camadas.ferramenta.add(st.grupoFantasma, st.grupoHud);
      st.ctx = criarContexto(store);

      const v = store.estado().vista;
      if (v.zoom === 1 && v.pan[0] === 0 && v.pan[1] === 0) {   // vista inicial do store → enquadra; vazio → 50 px/m, origem embaixo à esquerda
        if (!E.vista.enquadrar()) store.ui({ vista: { zoom: 50 * mat.k(store.estado().doc), pan: [60, stage.height() - 60] } });
      }
      store.assinar((novo, ant) => {
        if (novo.ferramenta !== ant.ferramenta) trocarFerramenta(novo.ferramenta, ant.ferramenta);
        const imgNova = novo.doc.imagem && (!ant.doc.imagem || ant.doc.imagem.sha256 !== novo.doc.imagem.sha256);
        if (imgNova && !novo.doc.elementos.length && E.vista.enquadrar()) return;   // enquadrar() publica de novo
        if (novo.doc !== ant.doc || novo.selecao !== ant.selecao || novo.vista !== ant.vista || novo.camadas !== ant.camadas) redesenhar();
      });
      ligarEventos();
      trocarFerramenta(store.estado().ferramenta, null);
      redesenhar();
    },
    /** mundoParaTela([x, y] m) -> [x, y] px da tela */
    mundoParaTela: (p) => m2t(p),
    /** telaParaMundo([x, y] px) -> [x, y] m */
    telaParaMundo: (q) => t2m(q),
    /** imagemParaMundo([px, py]) -> [x, y] m, usando estado.doc.calibracao (identidade 1 px = 1 m, y invertido, se null) */
    imagemParaMundo: (px) => mat.imagemParaMundo(storeRef ? storeRef.estado().doc.calibracao : null, px),
    /** mundoParaImagem([x, y]) -> [px, py] (inversa) */
    mundoParaImagem: (p) => mat.mundoParaImagem(storeRef ? storeRef.estado().doc.calibracao : null, p),
    /** raioSnapMetros() -> número: 10 px de tela convertidos em metros no zoom atual */
    raioSnapMetros: () => mat.raioSnapMetros(vistaAtual(), kAtual()),
    /** enquadrar() -> boolean: zoom para caber o contorno (ou os elementos, ou a imagem); false se não há o que enquadrar */
    enquadrar() {
      if (!st) return false;
      const est = storeRef.estado(), cx = caixaConteudo(est.doc);
      if (!cx) return false;
      storeRef.ui({ vista: mat.enquadrar(cx, st.stage.width(), st.stage.height(), mat.k(est.doc)) });
      return true;
    },
    /** zoomPara(fator): zoom centrado na tela (para botões/atalhos de zoom) */
    zoomPara(fator) { if (st) storeRef.ui({ vista: mat.zoomEm(vistaAtual(), kAtual(), [st.stage.width() / 2, st.stage.height() / 2], fator) }); },
    redesenhar: () => redesenhar(),
    /** status() -> {ferramenta, dica, cursor_m, snap, zoom_pct} (barra de status) */
    status: () => statusAtual,
    /** aoStatus(fn) -> cancelar; fn(status) é chamada já na assinatura e a cada mudança */
    aoStatus(fn) { ouvintesStatus.add(fn); fn(statusAtual); return () => ouvintesStatus.delete(fn); },
    /** só para ui/ferramentas/* e testes */
    aux, _mat: mat, _criarContexto: criarContexto,
  };
})();
