/* Editor de plantas — tests/ui/nucleo_mock.js
 *
 * Implementação mínima do núcleo para a vista e as ferramentas funcionarem enquanto `nucleo/*`
 * está em stub. Substitui APENAS as funções que ainda lançam "não implementado": quando o núcleo real estiver
 * pronto, este arquivo vira no-op e os testes das ferramentas passam a rodar contra o núcleo real.
 * Não é referência numérica (as fixtures douradas do são); semântica segue o docstring de cada stub.
 *
 * Uso: navegador → carregar depois de nucleo/*.js; Node → require() depois de preencher globalThis.Editor.
 */
(function () {
  'use strict';
  const E = globalThis.Editor;
  const TOL = 1e-9;
  const substituidas = [];

  function ehStub(fn) {
    if (typeof fn !== 'function') return true;
    try { fn(); } catch (e) { return /não implementado/.test(String(e && e.message)); }
    return false;
  }
  function preencher(modulo, impl) {
    E[modulo] = E[modulo] || {};
    for (const [nome, fn] of Object.entries(impl)) {
      if (ehStub(E[modulo][nome])) { E[modulo][nome] = fn; substituidas.push(`${modulo}.${nome}`); }
    }
  }

  // ---------------------------------------------------------------- geometria
  const g = {
    sub: (a, b) => [a[0] - b[0], a[1] - b[1]],
    soma: (a, b) => [a[0] + b[0], a[1] + b[1]],
    escala: (a, k) => [a[0] * k, a[1] * k],
    norma: (a) => Math.hypot(a[0], a[1]),
    dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]),
    quantizar: (p, passo = 1e-3) => p.map((x) => { const q = Math.round(x / passo); return passo === 1e-3 ? q / 1000 : q * passo; }),
    projetarNoSegmento(p, a, b) {
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      let t = l2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
      t = Math.max(0, Math.min(1, t));
      const q = t === 0 ? [a[0], a[1]] : t === 1 ? [b[0], b[1]] : [a[0] + t * dx, a[1] + t * dy];
      return { ponto: q, t, distancia: Math.hypot(p[0] - q[0], p[1] - q[1]) };
    },
    distPontoSegmento: (p, a, b) => g.projetarNoSegmento(p, a, b).distancia,
    areaAssinada(v) { let s = 0; for (let i = 0; i < v.length; i++) { const a = v[i], b = v[(i + 1) % v.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; },
    pontoNoPoligono(p, v, tol = TOL) {
      for (let i = 0; i < v.length; i++) if (g.distPontoSegmento(p, v[i], v[(i + 1) % v.length]) <= tol) return 'fronteira';
      let dentro = false;
      for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
        const [xi, yi] = v[i], [xj, yj] = v[j];
        if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) dentro = !dentro;
      }
      return dentro ? 'dentro' : 'fora';
    },
    segmentosCruzam(a, b, c, d) {
      const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
      return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
    },
    poligonoSimples(v) {
      if (v.length < 3 || Math.abs(g.areaAssinada(v)) <= 0) return false;
      const n = v.length;
      for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        if (g.segmentosCruzam(v[i], v[(i + 1) % n], v[j], v[(j + 1) % n])) return false;
      }
      return true;
    },
    circuloParaPoligono(cx, cy, r, q = 32) {
      const n = 4 * q, out = [];
      for (let i = 0; i < n; i++) out.push([cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);
      return out;
    },
    pontoNoFechoP(doc, p, tol = TOL) {
      const c = doc.elementos.find((e) => e.tipo === 'contorno');
      if (!c || g.pontoNoPoligono(p, c.vertices, tol) === 'fora') return false;
      for (const e of doc.elementos) {
        if (e.tipo === 'obstaculo' && g.pontoNoPoligono(p, e.vertices, tol) === 'dentro') return false;
        if (e.tipo === 'poste' && g.dist(p, e.centro) < e.raio - tol) return false;
      }
      return true;
    },
    areaLivre(doc) {
      const c = doc.elementos.find((e) => e.tipo === 'contorno'); if (!c) return 0;
      let a = Math.abs(g.areaAssinada(c.vertices));
      for (const e of doc.elementos) {
        if (e.tipo === 'obstaculo') a -= Math.abs(g.areaAssinada(e.vertices));
        if (e.tipo === 'poste') a -= Math.PI * e.raio * e.raio;
      }
      return a;
    },
  };
  preencher('geometria', g);

  // ---------------------------------------------------------------- fronteira
  const f = {
    anel(el) {
      const v = el.vertices, s = [0];
      for (let i = 1; i < v.length; i++) s.push(s[i - 1] + g.dist(v[i - 1], v[i]));
      return { id: el.id, vertices: v, s, perimetro: s[v.length - 1] + g.dist(v[v.length - 1], v[0]) };
    },
    aneis(doc) {
      const m = new Map();
      for (const e of doc.elementos) if (e.tipo === 'contorno' || e.tipo === 'obstaculo') m.set(e.id, f.anel(e));
      return m;
    },
    pontoEmS(an, s) {
      const P = an.perimetro, n = an.vertices.length;
      s = ((s % P) + P) % P;
      for (let i = 0; i < n; i++) {
        if (Math.abs(s - an.s[i]) <= 1e-12) return an.vertices[i].slice();
        const fim = i + 1 < n ? an.s[i + 1] : P;
        if (s < fim) {
          const a = an.vertices[i], b = an.vertices[(i + 1) % n], t = (s - an.s[i]) / (fim - an.s[i]);
          return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
        }
      }
      return an.vertices[0].slice();
    },
    abscissa(an, p) {
      let melhor = { s: 0, distancia: Infinity, aresta: 0 };
      const n = an.vertices.length;
      for (let i = 0; i < n; i++) {
        const a = an.vertices[i], b = an.vertices[(i + 1) % n], pr = g.projetarNoSegmento(p, a, b);
        if (pr.distancia < melhor.distancia) {
          let s = an.s[i] + pr.t * g.dist(a, b); if (s >= an.perimetro) s -= an.perimetro;
          melhor = { s, distancia: pr.distancia, aresta: i };
        }
      }
      return melhor;
    },
    suporteParaPolilinha(doc, sup) {
      const el = doc.elementos.find((e) => e.id === sup.elemento);
      const an = f.anel(el), P = an.perimetro, n = an.vertices.length;
      const comp = sup.fechada ? P : f.comprimentoSuporte(doc, sup);
      const pts = [f.pontoEmS(an, sup.s_ini)];
      const vs = an.s.map((s, i) => ({ i, d: sup.sentido > 0 ? (((s - sup.s_ini) % P) + P) % P : (((sup.s_ini - s) % P) + P) % P }))
        .filter((o) => o.d > 1e-12 && o.d < comp - 1e-12).sort((a, b) => a.d - b.d);
      for (const o of vs) pts.push(an.vertices[o.i].slice());
      pts.push(sup.fechada ? pts[0].slice() : f.pontoEmS(an, sup.s_fim));
      void n; return pts;
    },
    polilinhaParaSuporte: () => null,
    comprimentoSuporte(doc, sup) {
      const el = doc.elementos.find((e) => e.id === sup.elemento), P = f.anel(el).perimetro;
      if (sup.fechada) return P;
      const d = sup.sentido > 0 ? sup.s_fim - sup.s_ini : sup.s_ini - sup.s_fim;
      return ((d % P) + P) % P;
    },
    reprojetarSuporte: (a, b, sup) => ({ suporte: sup, aviso: null }),
  };
  preencher('fronteira', f);

  // ---------------------------------------------------------------- snap
  const sn = {
    snap(doc, p, op = {}) {
      const raio = op.raio_m ?? 0.1, alvos = op.alvos || ['vertice', 'aresta'];
      const filtro = op.elementos ? new Set(op.elementos) : null;
      const aneis = [...f.aneis(doc).values()].filter((a) => !filtro || filtro.has(a.id));
      if (alvos.includes('vertice')) {
        let m = null;
        for (const a of aneis) a.vertices.forEach((v, i) => { const d = g.dist(p, v); if (d <= raio && (!m || d < m.d)) m = { d, r: { ponto: v.slice(), tipo: 'vertice', elemento: a.id, indice: i, s: a.s[i] } }; });
        if (m) return m.r;
      }
      if (alvos.includes('aresta')) {
        let m = null;
        for (const a of aneis) { const ab = f.abscissa(a, p); if (ab.distancia <= raio && (!m || ab.distancia < m.d)) m = { d: ab.distancia, r: { ponto: f.pontoEmS(a, ab.s), tipo: 'aresta', elemento: a.id, indice: ab.aresta, s: ab.s } }; }
        if (m) return m.r;
      }
      if (alvos.includes('ortogonal') && op.origem) {
        const o = op.origem, h = [p[0], o[1]], v = [o[0], p[1]];
        const q = Math.abs(p[1] - o[1]) <= Math.abs(p[0] - o[0]) ? h : v;
        if (g.dist(p, q) <= raio) return { ponto: q, tipo: 'ortogonal' };
      }
      if (alvos.includes('grade')) {
        const k = op.passo_grade_m || 1, q = [Math.round(p[0] / k) * k, Math.round(p[1] / k) * k];
        if (g.dist(p, q) <= raio) return { ponto: q, tipo: 'grade' };
      }
      return { ponto: p.slice(), tipo: 'nenhum' };
    },
    trechoNaFronteira(doc, a, b, inverter = false) {
      if (!a.elemento || a.elemento !== b.elemento) return null;
      const el = doc.elementos.find((e) => e.id === a.elemento), P = f.anel(el).perimetro;
      const fw = (((b.s - a.s) % P) + P) % P;
      let sentido = fw <= P - fw ? 1 : -1; if (inverter) sentido = -sentido;
      return { elemento: a.elemento, s_ini: a.s, s_fim: b.s, sentido, fechada: false };
    },
  };
  preencher('snap', sn);

  // ---------------------------------------------------------------- espacamento
  const teto = (x) => Math.ceil(x - 1e-9);
  const es = {
    uParede: (L, X) => teto(L / X) + 1,
    uPerimetro: (p, X) => Math.max(1, teto(p / X)),
    gradeTeto: (Lx, Ly, X) => { const nx = teto(Lx / X) + 1, ny = teto(Ly / X) + 1; return { nx, ny, U: nx * ny }; },
    espacamentoEfetivo: () => null,
    resolverRegiao: (doc, el) => ({ U: el.regiao.U, grade: el.regiao.grade ?? null }),
  };
  preencher('espacamento', es);

  // ---------------------------------------------------------------- posicoes
  const po = {
    pontosPolilinha(pts, U) {
      if (U === 0) return [];
      const fechada = pts.length > 2 && g.dist(pts[0], pts[pts.length - 1]) === 0;
      const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + g.dist(pts[i - 1], pts[i]));
      const L = cum[cum.length - 1];
      const ds = fechada ? [...Array(U).keys()].map((i) => (i * L) / U) : U === 1 ? [L / 2] : [...Array(U).keys()].map((i) => (i * L) / (U - 1));
      return ds.map((d) => {
        for (let i = 1; i < pts.length; i++) if (d <= cum[i] + 1e-15) {
          const t = cum[i] === cum[i - 1] ? 0 : (d - cum[i - 1]) / (cum[i] - cum[i - 1]);
          return [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])];
        }
        return pts[pts.length - 1].slice();
      });
    },
    pontosCirculo: (cx, cy, r, U) => [...Array(U).keys()].map((k) => [cx + r * Math.cos((2 * Math.PI * k) / U), cy + r * Math.sin((2 * Math.PI * k) / U)]),
    escolherGrade(U, Lx, Ly) {
      const alvo = Math.log(Lx / Ly); let m = null;
      for (let nx = 1; nx <= U; nx++) if (U % nx === 0) {
        const c = [Math.round(Math.abs(Math.log(nx / (U / nx)) - alvo) * 1e12) / 1e12, -nx];
        if (!m || c[0] < m.c[0] || (c[0] === m.c[0] && c[1] < m.c[1])) m = { c, p: [nx, U / nx] };
      }
      return m.p;
    },
    pontosRetangulo(v, U, grade) {
      if (U === 0) return [];
      const ex = g.sub(v[1], v[0]), ey = g.sub(v[3], v[0]);
      const [nx, ny] = grade || po.escolherGrade(U, g.norma(ex), g.norma(ey));
      const fr = (n) => (n === 1 ? [0.5] : [...Array(n).keys()].map((i) => i / (n - 1)));
      const out = [];
      for (const sy of fr(ny)) for (const sx of fr(nx)) out.push([v[0][0] + sx * ex[0] + sy * ey[0], v[0][1] + sx * ex[1] + sy * ey[1]]);
      return out;
    },
    gerarPosicoes(doc) {
      const posicoes = [], descartados = [];
      for (const el of doc.elementos) {
        if (!el.regiao) continue;
        let pts = [];
        if (el.tipo === 'parede') pts = po.pontosPolilinha(el.suporte ? f.suporteParaPolilinha(doc, el.suporte) : el.polilinha, el.regiao.U);
        else if (el.tipo === 'poste') pts = po.pontosCirculo(el.centro[0], el.centro[1], el.raio, el.regiao.U);
        else if (el.tipo === 'teto') {
          for (const q of po.pontosRetangulo(el.retangulo, el.regiao.U, el.regiao.grade)) {
            if (g.pontoNoFechoP(doc, q)) pts.push(q); else descartados.push({ regiao: el.id, ponto: q });
          }
        }
        pts.forEach((q, i) => posicoes.push({ ponto: q, regiao: el.id, kappa: el.regiao.kappa, indice: i }));
      }
      return { posicoes, descartados };
    },
  };
  preencher('posicoes', po);

  // ---------------------------------------------------------------- documento
  class ErroComando extends Error { constructor(m) { super(m); this.name = 'ErroComando'; } }
  const PREFIXO = { contorno: 'contorno', obstaculo: 'obst', poste: 'poste', parede: 'parede', teto: 'teto', camera_fixa: 'fixa' };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const doc_ = {
    novoDocumento: (inst = {}) => ({
      formato: 'editor-planta', versao_formato: 1, versao_editor: '0.1.0',
      instancia: { ...clone(E.tipos.INSTANCIA_PADRAO), ...inst }, imagem: null, calibracao: null,
      elementos: [], rotulos: {}, ultima_exportacao: null,
    }),
    novoId(doc, tipo) {
      if (tipo === 'contorno') return 'contorno';
      const ids = new Set(doc.elementos.map((e) => e.id));
      for (let n = 1; ; n++) if (!ids.has(`${PREFIXO[tipo]}_${n}`)) return `${PREFIXO[tipo]}_${n}`;
    },
    elemento: (doc, id) => doc.elementos.find((e) => e.id === id),
    aplicar(doc, cmd) {
      const d = clone(doc), idx = (id) => { const i = d.elementos.findIndex((e) => e.id === id); if (i < 0) throw new ErroComando('elemento inexistente: ' + id); return i; };
      switch (cmd.tipo) {
        case 'adicionar_elemento': {
          const el = clone(cmd.elemento);
          if (el.tipo === 'contorno' && d.elementos.some((e) => e.tipo === 'contorno')) throw new ErroComando('já existe um contorno');
          if (!el.id) el.id = doc_.novoId(d, el.tipo);
          if (d.elementos.some((e) => e.id === el.id)) throw new ErroComando('id repetido: ' + el.id);
          d.elementos.push(el); return d;
        }
        case 'atualizar_elemento': { const i = idx(cmd.id); d.elementos[i] = { ...d.elementos[i], ...clone(cmd.campos), id: cmd.id }; return d; }
        case 'remover_elemento': idx(cmd.id); d.elementos = d.elementos.filter((e) => e.id !== cmd.id && !(e.tipo === 'parede' && e.suporte && e.suporte.elemento === cmd.id)); return d;
        case 'mover_vertice': d.elementos[idx(cmd.id)].vertices[cmd.indice] = cmd.ponto.slice(); return d;
        case 'inserir_vertice': d.elementos[idx(cmd.id)].vertices.splice(cmd.indice, 0, cmd.ponto.slice()); return d;
        case 'remover_vertice': { const v = d.elementos[idx(cmd.id)].vertices; if (v.length <= 3) throw new ErroComando('polígono precisa de 3 vértices'); v.splice(cmd.indice, 1); return d; }
        case 'renomear': d.elementos[idx(cmd.id)].id = cmd.novo_id; return d;
        case 'reordenar': { const i = idx(cmd.id), [el] = d.elementos.splice(i, 1); d.elementos.splice(cmd.nova_posicao, 0, el); return d; }
        case 'definir_instancia': d.instancia = { ...d.instancia, ...clone(cmd.campos) }; return d;
        case 'definir_rotulo': d.rotulos[cmd.id] = cmd.texto; return d;
        case 'definir_calibracao': d.calibracao = clone(cmd.calibracao); return d;
        case 'definir_imagem': d.imagem = clone(cmd.imagem); return d;
        case 'carregar_documento': return clone(cmd.doc);
        default: throw new ErroComando('comando desconhecido: ' + cmd.tipo);
      }
    },
    ErroComando,
  };
  preencher('documento', doc_);
  preencher('validacao', { validar: () => [], resumo: () => ({}) });

  E._mock_nucleo = { substituidas };
  if (substituidas.length && typeof console !== 'undefined' && !globalThis.__MOCK_SILENCIOSO__) {
    console.warn(`[nucleo_mock] ${substituidas.length} funções do núcleo em stub substituídas por mock (só testes)`);
  }
})();
