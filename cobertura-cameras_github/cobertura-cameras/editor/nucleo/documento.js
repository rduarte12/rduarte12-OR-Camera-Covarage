/* Editor de plantas — nucleo/documento.js
 * Documento do projeto e comandos. aplicar() é PURA: copia o documento e devolve a cópia alterada.
 * PURO: sem DOM. Dependências: tipos, geometria, fronteira, espacamento.
 *
 * Normalizações feitas aqui: vértices de contorno/obstáculo, cantos de teto alinhado aos eixos e centro de
 * poste são quantizados a 1 mm ao criar/editar. NÃO são quantizados: ponto de câmera fixa (pode estar numa
 * aresta diagonal), abscissas de parede e documentos importados/carregados.
 * Após cada comando: paredes apoiadas num elemento editado são reprojetadas e regiões em modo
 * "distancia" têm U (e a grade do teto) recalculados.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./tipos.js'), require('./geometria.js'), require('./fronteira.js'), require('./espacamento.js'));
  else { const E = (globalThis.Editor = globalThis.Editor || {}); E.documento = fabrica(E.tipos, E.geometria, E.fronteira, E.espacamento); }
})(function (tipos, geometria, fronteira, espacamento) {
  'use strict';
  class ErroComando extends Error { constructor(msg) { super(msg); this.name = 'ErroComando'; } }

  const PREFIXO = { contorno: 'contorno', obstaculo: 'obst', poste: 'poste', parede: 'parede', teto: 'teto', camera_fixa: 'fixa' };
  const CAMPOS_INSTANCIA = ['nome', 'perfil_solver', 'seed', 'unidade', 'tipos', 'discretizacao'];
  const clonar = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const q = (p) => geometria.quantizar(p);

  /** novoDocumento(instancia?: Partial<ParamInstancia>) -> Documento */
  function novoDocumento(instancia) {
    const inst = clonar(tipos.INSTANCIA_PADRAO);
    const extra = clonar(instancia || {});
    if (extra.discretizacao) { Object.assign(inst.discretizacao, extra.discretizacao); delete extra.discretizacao; }
    Object.assign(inst, extra);
    return {
      formato: 'editor-planta', versao_formato: tipos.VERSAO_FORMATO, versao_editor: tipos.VERSAO_EDITOR,
      instancia: inst, imagem: null, calibracao: null, elementos: [], rotulos: {}, ultima_exportacao: null,
    };
  }

  /** novoId(doc, tipo) -> string  <prefixo>_<menor n livre>; prefixos: contorno, obst, poste, parede, teto, fixa.
   *  O contorno (único) recebe "contorno" quando livre. */
  function novoId(doc, tipo) {
    const pre = PREFIXO[tipo];
    if (!pre) throw new ErroComando(`tipo de elemento desconhecido: "${tipo}"`);
    const usados = new Set((doc.elementos || []).map((e) => e.id));
    if (tipo === 'contorno' && !usados.has('contorno')) return 'contorno';
    let n = 1;
    while (usados.has(`${pre}_${n}`)) n++;
    return `${pre}_${n}`;
  }

  /** elemento(doc, id) -> Elemento|undefined */
  function elemento(doc, id) { return (doc.elementos || []).find((e) => e.id === id); }

  // ---- auxiliares -----------------------------------------------------------------------------------------
  function _exigir(d, id) {
    const e = elemento(d, id);
    if (!e) throw new ErroComando(`elemento "${id}" não existe`);
    return e;
  }
  function _checarId(d, id, ignorar) {
    if (typeof id !== 'string' || !tipos.RE_ID.test(id)) throw new ErroComando(`id inválido "${id}": use só letras minúsculas, dígitos e _`);
    if ((d.elementos || []).some((e) => e.id === id && e !== ignorar)) throw new ErroComando(`id "${id}" já existe`);
  }
  function _ponto(p, nome) {
    if (!Array.isArray(p) || p.length !== 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) throw new ErroComando(`${nome}: ponto inválido`);
    return [p[0], p[1]];
  }
  function _ehAnel(e) { return e.tipo === 'contorno' || e.tipo === 'obstaculo'; }
  function _alinhado(v) {
    const xs = new Set(v.map((p) => p[0])), ys = new Set(v.map((p) => p[1]));
    return xs.size === 2 && ys.size === 2;
  }
  /** Retângulo de teto alinhado aos eixos: ordem canônica (xmin,ymin),(xmax,ymin),(xmax,ymax),(xmin,ymax), 1 mm. */
  function _canonico(v) {
    const pts = v.map(q);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  }
  function _retangulo(v) {
    if (!Array.isArray(v) || (v.length !== 4 && v.length !== 2)) throw new ErroComando('teto: informe 4 cantos (ou 2 opostos)');
    v = v.map((p) => _ponto(p, 'teto'));
    if (v.length === 2 || _alinhado(v)) return _canonico(v);
    return v;   // girado (só por importação/edição manual): mantido como está
  }
  function _regiao(r, tipo) {
    if (r === null) return null;
    const out = Object.assign({ U: 1, kappa: 1 }, clonar(r || {}));
    if (!out.espacamento) out.espacamento = { modo: 'U' };
    if (tipo === 'teto') { if (!('grade' in out)) out.grade = null; } else delete out.grade;
    return out;
  }
  function _normalizarSuporte(d, s) {
    if (s === null) return null;
    const alvo = elemento(d, s.elemento);
    if (!alvo || !_ehAnel(alvo)) throw new ErroComando(`parede: o suporte "${s.elemento}" não é contorno nem obstáculo poligonal`);
    const a = fronteira.anel(alvo);
    const m = (x) => { let r = x % a.perimetro; if (r < 0) r += a.perimetro; return r >= a.perimetro ? 0 : r; };
    if (!Number.isFinite(s.s_ini) || (!s.fechada && !Number.isFinite(s.s_fim))) throw new ErroComando('parede: abscissas inválidas');
    const sentido = s.sentido === -1 ? -1 : 1;
    const s_ini = m(s.s_ini);
    return { elemento: s.elemento, s_ini, s_fim: s.fechada ? s_ini : m(s.s_fim), sentido, fechada: !!s.fechada };
  }

  /** Normaliza um elemento novo (ou com campos atualizados). */
  function _normalizar(d, el) {
    switch (el.tipo) {
      case 'contorno': case 'obstaculo':
        if (!Array.isArray(el.vertices) || el.vertices.length < 3) throw new ErroComando(`${el.tipo}: são necessários ao menos 3 vértices`);
        el.vertices = el.vertices.map((p) => q(_ponto(p, el.tipo)));
        break;
      case 'poste':
        el.centro = q(_ponto(el.centro, 'poste'));
        if (!(el.raio > 0)) throw new ErroComando('poste: raio deve ser > 0');
        el.regiao = _regiao(el.regiao === undefined ? null : el.regiao, 'poste');
        break;
      case 'parede':
        if (el.suporte === undefined) el.suporte = null;
        el.suporte = _normalizarSuporte(d, el.suporte);
        if (el.suporte) delete el.polilinha;
        else if (!Array.isArray(el.polilinha) || el.polilinha.length < 2) throw new ErroComando('parede: informe um suporte na fronteira');
        el.regiao = _regiao(el.regiao, 'parede');
        break;
      case 'teto':
        el.retangulo = _retangulo(el.retangulo);
        el.regiao = _regiao(el.regiao, 'teto');
        break;
      case 'camera_fixa':
        el.ponto = _ponto(el.ponto, 'câmera fixa');
        if (el.camera === undefined) el.camera = (d.instancia.tipos[0] || {}).nome || '';
        if (el.theta === undefined) el.theta = 0;
        if (!Number.isFinite(el.theta)) throw new ErroComando('câmera fixa: θ inválido');
        if (el.custo === undefined) el.custo = null;
        break;
      default:
        throw new ErroComando(`tipo de elemento desconhecido: "${el.tipo}"`);
    }
    return el;
  }

  /** Troca os vértices de um anel e reprojeta as paredes apoiadas nele. */
  function _trocarVertices(d, el, novos) {
    const antigo = fronteira.anel(el);
    el.vertices = novos;
    const novo = fronteira.anel(el);
    for (const p of d.elementos)
      if (p.tipo === 'parede' && p.suporte && p.suporte.elemento === el.id && antigo.perimetro > 0 && novo.perimetro > 0)
        p.suporte = fronteira.reprojetarSuporte(antigo, novo, p.suporte).suporte;
  }

  function _sincronizar(d) {
    for (const el of d.elementos) {
      if (!el.regiao || !el.regiao.espacamento || el.regiao.espacamento.modo !== 'distancia') continue;
      const r = espacamento.resolverRegiao(d, el);
      if (!r) continue;
      el.regiao.U = r.U;
      if (el.tipo === 'teto') el.regiao.grade = r.grade;
    }
    return d;
  }

  function _transformar(d, c0, c1) {   // mundo -> px (calibração antiga) -> mundo (nova)
    const k0 = c0.m_por_px, k1 = c1.m_por_px;
    const [ox0, oy0] = c0.origem_px, [ox1, oy1] = c1.origem_px;
    const f = k1 / k0;
    const T = (p) => [((p[0] / k0 + ox0) - ox1) * k1, (oy1 - (oy0 - p[1] / k0)) * k1];
    for (const e of d.elementos) {
      if (e.vertices) e.vertices = e.vertices.map(T);
      if (e.centro) { e.centro = T(e.centro); e.raio *= f; }
      if (e.retangulo) e.retangulo = e.retangulo.map(T);
      if (e.ponto) e.ponto = T(e.ponto);
      if (e.polilinha) e.polilinha = e.polilinha.map(T);
      if (e.suporte) { e.suporte.s_ini *= f; e.suporte.s_fim *= f; }
    }
  }

  // ---- comandos -------------------------------------------------------------------------------------------
  const EXEC = {
    definir_calibracao(d, c) {
      const nova = c.calibracao === undefined ? null : clonar(c.calibracao);
      if (nova && !(nova.m_por_px > 0)) throw new ErroComando('calibração: m_por_px deve ser > 0');
      if (c.mover_geometria && d.calibracao && nova) _transformar(d, d.calibracao, nova);
      d.calibracao = nova;
    },
    definir_imagem(d, c) { d.imagem = c.imagem == null ? null : clonar(c.imagem); },
    adicionar_elemento(d, c) {
      const el = clonar(c.elemento);
      if (!el || typeof el !== 'object') throw new ErroComando('adicionar_elemento: elemento ausente');
      if (!tipos.TIPOS_ELEMENTO.includes(el.tipo)) throw new ErroComando(`tipo de elemento desconhecido: "${el.tipo}"`);
      if (el.tipo === 'contorno' && d.elementos.some((e) => e.tipo === 'contorno')) throw new ErroComando('já existe um contorno (edite-o ou remova-o)');
      if (el.id === undefined || el.id === null || el.id === '') el.id = novoId(d, el.tipo);
      _checarId(d, el.id);
      d.elementos.push(_normalizar(d, el));
    },
    atualizar_elemento(d, c) {
      const el = _exigir(d, c.id);
      const campos = clonar(c.campos || {});
      if ('id' in campos && campos.id !== el.id) throw new ErroComando('para mudar o id use "renomear"');
      if ('tipo' in campos && campos.tipo !== el.tipo) throw new ErroComando('não é possível mudar o tipo de um elemento');
      delete campos.id; delete campos.tipo;
      const novo = Object.assign(clonar(el), campos);
      for (const k of ['regiao', 'suporte'])
        if (campos[k] && el[k] && typeof campos[k] === 'object') novo[k] = Object.assign(clonar(el[k]), campos[k]);
      if (novo.tipo === 'parede' && 'polilinha' in campos && !('suporte' in campos)) novo.suporte = null;
      _normalizar(d, novo);
      const i = d.elementos.indexOf(el);
      if (_ehAnel(el)) {
        const vs = novo.vertices;
        novo.vertices = el.vertices;
        d.elementos[i] = novo;
        _trocarVertices(d, novo, vs);
      } else d.elementos[i] = novo;
    },
    remover_elemento(d, c) {
      _exigir(d, c.id);
      const sai = new Set([c.id]);
      for (const e of d.elementos) if (e.tipo === 'parede' && e.suporte && e.suporte.elemento === c.id) sai.add(e.id);
      d.elementos = d.elementos.filter((e) => !sai.has(e.id));
      for (const id of sai) delete d.rotulos[id];
    },
    mover_vertice(d, c) {
      const el = _exigir(d, c.id);
      const p = _ponto(c.ponto, 'mover_vertice');
      if (_ehAnel(el)) {
        if (!(Number.isInteger(c.indice) && c.indice >= 0 && c.indice < el.vertices.length)) throw new ErroComando('mover_vertice: índice fora do polígono');
        const vs = el.vertices.slice();
        vs[c.indice] = q(p);
        _trocarVertices(d, el, vs);
      } else if (el.tipo === 'teto') {
        if (!(Number.isInteger(c.indice) && c.indice >= 0 && c.indice < 4)) throw new ErroComando('mover_vertice: o teto tem 4 cantos (0 a 3)');
        el.retangulo = _canonico([p, el.retangulo[(c.indice + 2) % 4]]);
      } else throw new ErroComando(`mover_vertice: "${el.tipo}" não tem vértices`);
    },
    inserir_vertice(d, c) {
      const el = _exigir(d, c.id);
      if (!_ehAnel(el)) throw new ErroComando(`inserir_vertice: "${el.tipo}" não é polígono`);
      if (!(Number.isInteger(c.indice) && c.indice >= 0 && c.indice <= el.vertices.length)) throw new ErroComando('inserir_vertice: índice inválido');
      const vs = el.vertices.slice();
      vs.splice(c.indice, 0, q(_ponto(c.ponto, 'inserir_vertice')));
      _trocarVertices(d, el, vs);
    },
    remover_vertice(d, c) {
      const el = _exigir(d, c.id);
      if (!_ehAnel(el)) throw new ErroComando(`remover_vertice: "${el.tipo}" não é polígono`);
      if (el.vertices.length <= 3) throw new ErroComando('um polígono precisa de ao menos 3 vértices');
      if (!(Number.isInteger(c.indice) && c.indice >= 0 && c.indice < el.vertices.length)) throw new ErroComando('remover_vertice: índice inválido');
      const vs = el.vertices.slice();
      vs.splice(c.indice, 1);
      _trocarVertices(d, el, vs);
    },
    renomear(d, c) {
      const el = _exigir(d, c.id);
      if (c.novo_id === c.id) return;
      _checarId(d, c.novo_id, el);
      el.id = c.novo_id;
      for (const p of d.elementos) if (p.tipo === 'parede' && p.suporte && p.suporte.elemento === c.id) p.suporte.elemento = c.novo_id;
      if (c.id in d.rotulos) { d.rotulos[c.novo_id] = d.rotulos[c.id]; delete d.rotulos[c.id]; }
    },
    reordenar(d, c) {
      const el = _exigir(d, c.id);
      if (!Number.isInteger(c.nova_posicao)) throw new ErroComando('reordenar: posição inválida');
      const resto = d.elementos.filter((e) => e !== el);
      const i = Math.max(0, Math.min(resto.length, c.nova_posicao));
      resto.splice(i, 0, el);
      d.elementos = resto;
    },
    definir_instancia(d, c) {
      const campos = clonar(c.campos || {});
      for (const k of Object.keys(campos)) if (!CAMPOS_INSTANCIA.includes(k)) throw new ErroComando(`campo de instância desconhecido: "${k}"`);
      if (campos.discretizacao) { campos.discretizacao = Object.assign(clonar(d.instancia.discretizacao), campos.discretizacao); }
      Object.assign(d.instancia, campos);
    },
    definir_rotulo(d, c) {
      _exigir(d, c.id);
      if (c.texto == null || c.texto === '') delete d.rotulos[c.id];
      else d.rotulos[c.id] = String(c.texto);
    },
    carregar_documento(d, c) {
      const novo = clonar(c.doc);
      if (!novo || novo.formato !== 'editor-planta') throw new ErroComando('documento inválido (formato diferente de "editor-planta")');
      return novo;
    },
  };

  /** aplicar(doc, cmd: Comando) -> Documento  PURA, não muta doc; lança ErroComando */
  function aplicar(doc, cmd) {
    if (!cmd || !tipos.COMANDOS.includes(cmd.tipo)) throw new ErroComando(`comando desconhecido: "${cmd && cmd.tipo}"`);
    let d = clonar(doc);
    if (!d.rotulos) d.rotulos = {};
    if (!d.elementos) d.elementos = [];
    const r = EXEC[cmd.tipo](d, cmd);
    if (r) d = r;
    return _sincronizar(d);
  }

  return { novoDocumento, novoId, elemento, aplicar, ErroComando };
});
