/* Editor de plantas — nucleo/exportar.js
 * Documento <-> instância do solver (inclui cameras_fixas) e (de)serialização do projeto.
 * PURO: sem DOM. Dependências: tipos, fronteira, validacao, documento.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./tipos.js'), require('./fronteira.js'), require('./validacao.js'), require('./documento.js'));
  else { const E = (globalThis.Editor = globalThis.Editor || {}); E.exportar = fabrica(E.tipos, E.fronteira, E.validacao, E.documento); }
})(function (tipos, fronteira, validacao, documento) {
  'use strict';
  const clonar = (x) => JSON.parse(JSON.stringify(x));
  const pts = (v) => v.map((p) => [p[0], p[1]]);

  /** paraInstancia(doc) -> Object  instância do solver, com ordem de chaves fixa; lança se validar() tiver erro.
   *  Ordem: nome, perfil_solver, unidade, seed, tipos, discretizacao, contorno, obstaculos, regioes[, cameras_fixas].
   *  Região: id, (polilinha|circulo|retangulo), U, kappa[, grade]. Câmera fixa: id, ponto, tipo, theta[, custo]. */
  function paraInstancia(doc) {
    const erros = validacao.validar(doc).filter((p) => p.nivel === 'erro');
    if (erros.length) throw new Error(`exportação bloqueada por ${erros.length} erro(s): ` + erros.map((p) => `${p.codigo} ${p.mensagem}`).join(' | '));
    const inst = doc.instancia;
    const out = {
      nome: inst.nome, perfil_solver: inst.perfil_solver, unidade: inst.unidade, seed: inst.seed,
      tipos: inst.tipos.map((t) => ({ nome: t.nome, fov: t.fov, alcance: t.alcance, custo: t.custo })),
      discretizacao: { h: inst.discretizacao.h, delta_theta: inst.discretizacao.delta_theta },
      contorno: null, obstaculos: [], regioes: [],
    };
    const fixas = [];
    for (const e of doc.elementos) {
      const r = e.regiao;
      switch (e.tipo) {
        case 'contorno': out.contorno = pts(e.vertices); break;
        case 'obstaculo': out.obstaculos.push(pts(e.vertices)); break;
        case 'poste':
          out.obstaculos.push({ circulo: [e.centro[0], e.centro[1], e.raio] });
          if (r) out.regioes.push({ id: e.id, circulo: [e.centro[0], e.centro[1], e.raio], U: r.U, kappa: r.kappa });
          break;
        case 'parede':
          out.regioes.push({ id: e.id, polilinha: e.suporte ? fronteira.suporteParaPolilinha(doc, e.suporte) : pts(e.polilinha), U: r.U, kappa: r.kappa });
          break;
        case 'teto': {
          const reg = { id: e.id, retangulo: pts(e.retangulo), U: r.U, kappa: r.kappa };
          if (r.grade) reg.grade = [r.grade[0], r.grade[1]];
          out.regioes.push(reg);
          break;
        }
        case 'camera_fixa': {
          const c = { id: e.id, ponto: [e.ponto[0], e.ponto[1]], tipo: e.camera, theta: e.theta };
          if (e.custo !== null && e.custo !== undefined) c.custo = e.custo;
          fixas.push(c);
          break;
        }
        default: break;
      }
    }
    if (fixas.length) out.cameras_fixas = fixas;
    return out;
  }

  /** serializarInstancia(obj) -> string  JSON.stringify(obj, null, 1) + "\n" */
  function serializarInstancia(obj) { return JSON.stringify(obj, null, 1) + '\n'; }

  /** deInstancia(obj) -> Documento "Importar instância".
   *  Ordem dos elementos: contorno; depois obstáculos e regiões intercalados de forma a preservar as duas ordens
   *  (um poste é ao mesmo tempo obstáculo e região); por fim as câmeras fixas. Ids de obstáculo/poste sem região
   *  são gerados (obst_n, poste_n) sem colidir com ids de região. */
  function deInstancia(obj) {
    const doc = documento.novoDocumento();
    doc.instancia = {
      nome: obj.nome, perfil_solver: obj.perfil_solver === undefined ? 'padrao' : obj.perfil_solver,
      seed: obj.seed === undefined ? 0 : obj.seed, unidade: obj.unidade === undefined ? 'm' : obj.unidade,
      tipos: clonar(obj.tipos || []), discretizacao: clonar(obj.discretizacao || {}),
    };
    const regioes = obj.regioes || [];
    const usados = new Set(regioes.map((r) => r.id).concat((obj.cameras_fixas || []).map((c) => c.id), ['contorno']));
    const gerar = (pre) => { let n = 1; while (usados.has(`${pre}_${n}`)) n++; usados.add(`${pre}_${n}`); return `${pre}_${n}`; };
    const regiao = (r, teto) => {
      const out = { U: r.U, kappa: r.kappa === undefined ? 1 : r.kappa };
      if (teto) out.grade = r.grade ? [r.grade[0], r.grade[1]] : null;
      out.espacamento = { modo: 'U' };
      return out;
    };

    const contorno = { id: 'contorno', tipo: 'contorno', vertices: pts(obj.contorno || []) };
    // obstáculos (A) e regiões (B); postes compartilhados entre as duas listas
    const usadasCirc = new Set();
    const A = (obj.obstaculos || []).map((o) => {
      if (Array.isArray(o)) return { id: gerar('obst'), tipo: 'obstaculo', vertices: pts(o) };
      const [cx, cy, r] = o.circulo;
      const reg = regioes.find((x) => x.circulo && !usadasCirc.has(x) && x.circulo[0] === cx && x.circulo[1] === cy && x.circulo[2] === r);
      if (reg) usadasCirc.add(reg);
      return reg ? { id: reg.id, tipo: 'poste', centro: [cx, cy], raio: r, regiao: regiao(reg, false), _reg: reg }
                 : { id: gerar('poste'), tipo: 'poste', centro: [cx, cy], raio: r, regiao: null };
    });
    const aneis = { elementos: [contorno].concat(A.filter((e) => e.tipo === 'obstaculo')) };
    const B = regioes.map((r) => {
      if (r.circulo) {
        const p = A.find((e) => e._reg === r);
        if (p) return p;
        const [cx, cy, raio] = r.circulo;   // círculo sem obstáculo correspondente: vira poste (o export o acrescenta a obstaculos)
        return { id: r.id, tipo: 'poste', centro: [cx, cy], raio, regiao: regiao(r, false) };
      }
      if (r.retangulo) return { id: r.id, tipo: 'teto', retangulo: pts(r.retangulo), regiao: regiao(r, true) };
      const suporte = fronteira.polilinhaParaSuporte(aneis, r.polilinha, tipos.TOL);
      const e = { id: r.id, tipo: 'parede', suporte, regiao: regiao(r, false) };
      if (!suporte) e.polilinha = pts(r.polilinha);
      return e;
    });
    const res = [];
    const pos = new Set();
    const empurrar = (e) => { if (!pos.has(e)) { pos.add(e); res.push(e); } };
    const compart = (e) => e.tipo === 'poste' && e._reg;
    let i = 0, j = 0;
    while (i < A.length || j < B.length) {
      if (i < A.length && (!compart(A[i]) || pos.has(A[i]))) { empurrar(A[i++]); continue; }
      if (j < B.length && (!compart(B[j]) || pos.has(B[j]))) { empurrar(B[j++]); continue; }
      if (i < A.length && j < B.length && A[i] === B[j]) { empurrar(A[i++]); j++; continue; }
      if (i < A.length) empurrar(A[i++]); else empurrar(B[j++]);   // ordens incompatíveis: prevalece a de obstáculos
    }
    for (const e of res) delete e._reg;
    const fixas = (obj.cameras_fixas || []).map((c) => ({
      id: c.id, tipo: 'camera_fixa', ponto: [c.ponto[0], c.ponto[1]], camera: c.tipo, theta: c.theta,
      custo: c.custo === undefined ? null : c.custo,
    }));
    doc.elementos = [contorno].concat(res, fixas);
    return doc;
  }

  /** serializarProjeto(doc) -> string */
  function serializarProjeto(doc) { return JSON.stringify(doc, null, 1) + '\n'; }

  /** lerProjeto(texto) -> Documento  valida formato/versao_formato */
  function lerProjeto(texto) {
    let d;
    try { d = JSON.parse(texto); } catch (e) { throw new Error(`projeto: JSON inválido (${e.message})`); }
    if (!d || d.formato !== 'editor-planta') throw new Error('projeto: não é um arquivo do editor de plantas (formato ≠ "editor-planta")');
    if (!Number.isInteger(d.versao_formato) || d.versao_formato < 1 || d.versao_formato > tipos.VERSAO_FORMATO)
      throw new Error(`projeto: versao_formato ${d.versao_formato} não suportada (este editor lê até ${tipos.VERSAO_FORMATO})`);
    const base = documento.novoDocumento();
    for (const k of Object.keys(base)) if (!(k in d)) d[k] = base[k];
    return d;
  }

  // ---- SHA-256 (FIPS 180-4), JS puro --------------------------------------------------------------------
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
    0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
    0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function _utf8(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    const b = unescape(encodeURIComponent(s)), out = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
    return out;
  }
  /** sha256(texto: string) -> string  hex, UTF-8, JS puro (sem crypto.subtle) */
  function sha256(texto) {
    const msg = _utf8(texto);
    const nBits = msg.length * 8;
    const total = (((msg.length + 9) + 63) >> 6) << 6;
    const buf = new Uint8Array(total);
    buf.set(msg);
    buf[msg.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(total - 8, Math.floor(nBits / 0x100000000));
    dv.setUint32(total - 4, nBits >>> 0);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < total; o += 64) {
      for (let t = 0; t < 16; t++) W[t] = dv.getUint32(o + 4 * t);
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
        const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let t = 0; t < 64; t++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const T1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const T2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + T1) >>> 0; d = c; c = b; b = a; a = (T1 + T2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
  }

  return { paraInstancia, serializarInstancia, deInstancia, serializarProjeto, lerProjeto, sha256 };
});
