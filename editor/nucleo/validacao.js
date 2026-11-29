/* Editor de plantas — nucleo/validacao.js
 * Espelha instancia.py + gerar_posicoes + câmeras fixas. A autoridade
 * final continua sendo scripts/validar_instancia.py.
 * PURO: sem DOM. Dependências: tipos, geometria, fronteira, posicoes.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./tipos.js'), require('./geometria.js'), require('./fronteira.js'), require('./posicoes.js'));
  else { const E = (globalThis.Editor = globalThis.Editor || {}); E.validacao = fabrica(E.tipos, E.geometria, E.fronteira, E.posicoes); }
})(function (tipos, geometria, fronteira, posicoes) {
  'use strict';
  const inteiro = (x, min) => Number.isInteger(x) && x >= min;
  /** Custo: número com até 2 casas decimais (centavos), como instancia.py::_casas_decimais. */
  const centavos = (x) => Number.isFinite(x) && Math.abs(x * 100 - Math.round(x * 100)) < 1e-6;
  const fmt = (p) => `(${+p[0].toFixed(4)}, ${+p[1].toFixed(4)})`;

  /** Retângulo como em instancia.py::_retangulo (lados > 1e-9, ângulos retos com tol. relativa 1e-6). */
  function _retanguloValido(v) {
    if (!Array.isArray(v)) return false;
    if (v.length === 5 && v[0][0] === v[4][0] && v[0][1] === v[4][1]) v = v.slice(0, 4);
    if (v.length !== 4) return false;
    const L = [0, 1, 2, 3].map((i) => geometria.sub(v[(i + 1) % 4], v[i]));
    const c = L.map(geometria.norma);
    if (Math.min(...c) < 1e-9) return false;
    for (let i = 0; i < 4; i++) {
      const a = L[i], b = L[(i + 1) % 4];
      if (Math.abs(a[0] * b[0] + a[1] * b[1]) > 1e-6 * c[i] * c[(i + 1) % 4]) return false;
    }
    return true;
  }

  /** P.contains estrito (sem tolerância), para V09. */
  function _dentroEstritoP(doc, p, contorno) {
    if (geometria.pontoNoPoligono(p, contorno, 0) !== 'dentro') return false;
    for (const e of doc.elementos) {
      let v = null;
      if (e.tipo === 'obstaculo' && Array.isArray(e.vertices) && e.vertices.length >= 3) v = e.vertices;
      else if (e.tipo === 'poste' && e.centro && e.raio > 0) v = geometria.circuloParaPoligono(e.centro[0], e.centro[1], e.raio).slice(0, -1);
      if (v && geometria.pontoNoPoligono(p, v, 0) !== 'fora') return false;
    }
    return true;
  }

  function _obstaculoCruza(v, c) {
    for (const p of v) if (geometria.pontoNoPoligono(p, c, 0) === 'fora') return true;
    for (let i = 0; i < v.length; i++)
      for (let j = 0; j < c.length; j++)
        if (geometria.segmentosCruzam(v[i], v[(i + 1) % v.length], c[j], c[(j + 1) % c.length])) return true;
    return false;
  }

  /** validar(doc) -> Problema[]; ordem: por código, depois por ordem dos elementos */
  function validar(doc) {
    const out = [];
    const els = doc.elementos || [];
    const ordem = new Map(els.map((e, i) => [e, i]));
    const add = (codigo, nivel, el, mensagem) => out.push({ nivel, codigo, elemento: el ? el.id : undefined, mensagem, _i: el ? ordem.get(el) : -1 });

    // V01, V02, V03, V04 — geometria
    const contornos = els.filter((e) => e.tipo === 'contorno');
    const cont = contornos[0];
    const contornoOk = contornos.length === 1 && Array.isArray(cont.vertices) && cont.vertices.length >= 3;
    if (contornos.length === 0) add('V01', 'erro', null, 'Falta o contorno da planta.');
    else if (contornos.length > 1) contornos.slice(1).forEach((e) => add('V01', 'erro', e, 'Há mais de um contorno; a planta tem exatamente um.'));
    else if (!contornoOk) add('V01', 'erro', cont, 'O contorno precisa de ao menos 3 vértices.');
    let geomOk = contornoOk;
    for (const e of els) {
      if ((e.tipo === 'contorno' && contornoOk) || e.tipo === 'obstaculo') {
        if (!geometria.poligonoSimples(e.vertices)) {
          add('V02', 'erro', e, `${e.tipo === 'contorno' ? 'O contorno' : `O obstáculo ${e.id}`} se cruza ou tem área zero.`);
          geomOk = false;
        }
      } else if (e.tipo === 'poste' && !(e.raio > 0)) { add('V02', 'erro', e, `O poste ${e.id} tem raio <= 0.`); geomOk = false; }
      else if (e.tipo === 'teto' && !_retanguloValido(e.retangulo)) add('V02', 'erro', e, `O teto ${e.id} não é um retângulo válido.`);
    }
    if (contornoOk && geometria.poligonoSimples(cont.vertices)) {
      for (const e of els) {
        if (e.tipo === 'obstaculo' && geometria.poligonoSimples(e.vertices) && _obstaculoCruza(e.vertices, cont.vertices))
          add('V03', 'aviso', e, `O obstáculo ${e.id} sai do contorno (o solver usa só a parte de dentro).`);
        if (e.tipo === 'poste' && e.raio > 0) {
          const v = geometria.circuloParaPoligono(e.centro[0], e.centro[1], e.raio).slice(0, -1);
          if (_obstaculoCruza(v, cont.vertices)) add('V03', 'aviso', e, `O poste ${e.id} sai do contorno.`);
        }
      }
    }
    const area = geomOk ? geometria.areaLivre(doc) : NaN;
    if (geomOk && !(area > 0)) add('V04', 'erro', null, 'A região livre (contorno menos obstáculos) tem área zero.');

    // V05 — ids
    const vistos = new Set();
    for (const e of els) {
      if (typeof e.id !== 'string' || !tipos.RE_ID.test(e.id)) add('V05', 'erro', e, `Id inválido "${e.id}": use só letras minúsculas, dígitos e _.`);
      else if (vistos.has(e.id)) add('V05', 'erro', e, `Id repetido "${e.id}".`);
      vistos.add(e.id);
    }

    // V06 — U, κ, grade
    for (const e of els) {
      const r = e.regiao;
      if (!r || !['parede', 'poste', 'teto'].includes(e.tipo)) continue;
      if (!inteiro(r.U, 0)) add('V06', 'erro', e, `${e.id}: U deve ser inteiro >= 0 (recebido ${r.U}).`);
      if (!inteiro(r.kappa, 1)) add('V06', 'erro', e, `${e.id}: κ deve ser inteiro >= 1 (recebido ${r.kappa}).`);
      if (e.tipo === 'teto' && r.grade != null) {
        const g = r.grade;
        if (!Array.isArray(g) || g.length !== 2 || !inteiro(g[0], 1) || !inteiro(g[1], 1)) add('V06', 'erro', e, `${e.id}: grade deve ser [nx, ny] com inteiros >= 1.`);
        else if (g[0] * g[1] !== r.U) add('V06', 'erro', e, `${e.id}: grade ${g[0]}×${g[1]} = ${g[0] * g[1]} ≠ U = ${r.U}.`);
      }
    }

    // V10 — paredes sem suporte válido (antes de gerar posições)
    for (const e of els) {
      if (e.tipo !== 'parede') continue;
      if (!e.suporte) { add('V10', 'erro', e, `A parede ${e.id} não está sobre a fronteira (importada solta): refaça-a com a ferramenta Parede.`); continue; }
      try {
        if (!(fronteira.comprimentoSuporte(doc, e.suporte) > 0)) add('V10', 'erro', e, `A parede ${e.id} tem comprimento zero.`);
      } catch (err) { add('V10', 'erro', e, `A parede ${e.id} aponta para "${e.suporte.elemento}", que não é contorno nem obstáculo.`); }
    }

    // V07, V08, V09, V11 — posições (como gerar_posicoes)
    let gp = { posicoes: [], descartados: [] };
    if (geomOk) {
      gp = posicoes.gerarPosicoes(doc);
      const fora = new Map();
      for (const p of gp.posicoes) {
        const el = els.find((x) => x.id === p.regiao);
        if (el.tipo === 'parede' && !geometria.pontoNoFechoP(doc, p.ponto)) (fora.get(el) || fora.set(el, []).get(el)).push(p.ponto);
        if (el.tipo === 'poste') {
          const [cx, cy] = el.centro, r = el.raio;
          const u = [(p.ponto[0] - cx) / r, (p.ponto[1] - cy) / r];
          const novo = [cx + (r + tipos.DESLOC) * u[0], cy + (r + tipos.DESLOC) * u[1]];
          if (!_dentroEstritoP(doc, novo, cont.vertices)) add('V09', 'erro', el, `Posição ${fmt(p.ponto)} do poste ${el.id} não tem espaço livre a 1 cm.`);
        }
      }
      for (const [el, pts] of fora) add('V07', 'erro', el, `${pts.length} posição(ões) da parede ${el.id} fora da planta, ex.: ${fmt(pts[0])} (trecho coberto por obstáculo?).`);
      const desc = new Map();
      for (const d of gp.descartados) desc.set(d.regiao, (desc.get(d.regiao) || 0) + 1);
      for (const [id, n] of desc) add('V08', 'aviso', els.find((x) => x.id === id), `Teto ${id}: ${n} ponto(s) da grade dentro de obstáculo serão descartados pelo solver.`);
      if (gp.posicoes.length === 0) {
        // O solver aceita instância só com câmeras fixas (posicoes.py: erro só se não houver fixas)
        if (doc.elementos.some((e) => e.tipo === 'camera_fixa'))
          add('V11', 'aviso', null, 'Nenhuma posição de câmera: só as câmeras fixas serão avaliadas (exige solver >= 0.4.1).');
        else add('V11', 'erro', null, 'Nenhuma posição de câmera: todas as regiões têm U = 0 (ou não há regiões).');
      }
    }

    // V12 — tipos e discretização
    const inst = doc.instancia || {};
    const tiposCam = Array.isArray(inst.tipos) ? inst.tipos : [];
    if (tiposCam.length === 0) add('V12', 'erro', null, 'Defina ao menos um tipo de câmera.');
    const nomes = new Set();
    for (const t of tiposCam) {
      if (typeof t.nome !== 'string' || t.nome === '') add('V12', 'erro', null, 'Tipo de câmera sem nome.');
      else if (nomes.has(t.nome)) add('V12', 'erro', null, `Tipo de câmera repetido: "${t.nome}".`);
      nomes.add(t.nome);
      if (!(t.fov > 0 && t.fov <= 360)) add('V12', 'erro', null, `Tipo ${t.nome}: FOV deve estar em (0, 360].`);
      if (!(t.alcance > 0)) add('V12', 'erro', null, `Tipo ${t.nome}: alcance deve ser > 0.`);
      if (!(centavos(t.custo) && t.custo > 0)) add('V12', 'erro', null, `Tipo ${t.nome}: custo deve ser > 0, com até 2 casas decimais.`);
    }
    const disc = inst.discretizacao || {};
    if (!(disc.h > 0) || !(disc.delta_theta > 0)) add('V12', 'erro', null, 'Discretização: h e Δθ devem ser > 0.');

    // V13 — imagem sem calibração
    if (doc.imagem && !doc.calibracao) add('V13', 'aviso', null, 'A imagem não está calibrada: a escala do desenho pode estar errada.');

    // V14 — câmeras fixas
    for (const e of els) {
      if (e.tipo !== 'camera_fixa') continue;
      if (!tiposCam.some((t) => t.nome === e.camera)) add('V14', 'erro', e, `Câmera fixa ${e.id}: tipo "${e.camera}" não existe.`);
      if (e.custo !== null && e.custo !== undefined && !(centavos(e.custo) && e.custo >= 0)) add('V14', 'erro', e, `Câmera fixa ${e.id}: custo deve ser >= 0, com até 2 casas decimais (ou vazio = custo do tipo).`);
      if (!Number.isFinite(e.theta)) add('V14', 'erro', e, `Câmera fixa ${e.id}: θ inválido.`);
      const p = e.ponto;
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) add('V14', 'erro', e, `Câmera fixa ${e.id}: ponto inválido.`);
      else if (geomOk && !geometria.pontoNoFechoP(doc, p)) add('V14', 'erro', e, `Câmera fixa ${e.id}: ponto ${fmt(p)} fora da planta.`);
    }

    out.sort((a, b) => (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : a._i - b._i));
    return out.map(({ _i, ...p }) => (p.elemento === undefined ? (delete p.elemento, p) : p));
  }

  /** resumo(doc) -> {n_posicoes, soma_U_kappa, area_P, n_quadrados_estimado, n_cameras_fixas, custo_fixo}
   *  soma_U_kappa = Σ κ das posições geradas (= pos.kappa.sum() do Python; descontados os descartes do teto). */
  function resumo(doc) {
    let gp = { posicoes: [] }, area = 0;
    try { area = geometria.areaLivre(doc); gp = posicoes.gerarPosicoes(doc); } catch (e) { /* documento incompleto */ }
    const inst = doc.instancia || {};
    const h = inst.discretizacao && inst.discretizacao.h;
    const fixas = (doc.elementos || []).filter((e) => e.tipo === 'camera_fixa');
    const custo = (e) => {
      if (e.custo !== null && e.custo !== undefined) return e.custo;
      const t = (inst.tipos || []).find((x) => x.nome === e.camera);
      return t ? t.custo : 0;
    };
    return {
      n_posicoes: gp.posicoes.length,
      soma_U_kappa: gp.posicoes.reduce((s, p) => s + p.kappa, 0),
      area_P: area,
      n_quadrados_estimado: h > 0 ? area / (h * h) : 0,
      n_cameras_fixas: fixas.length,
      custo_fixo: fixas.reduce((s, e) => s + custo(e), 0),
    };
  }

  return { validar, resumo };
});
