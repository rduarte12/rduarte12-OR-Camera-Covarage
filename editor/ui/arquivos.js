/* Editor de plantas — ui/arquivos.js
 * Sem servidor: leitura por <input type=file>/FileReader, gravação por download (Blob + <a download>).
 * Funciona em file:// (Chrome/Firefox). Não usa crypto.subtle (indisponível em alguns contextos file://):
 * o SHA-256 dos bytes da imagem é calculado em JS puro (sha256Bytes, abaixo).
 *
 * Rastreabilidade da exportação: exportarInstancia devolve {arquivo, sha256_arquivo} (SHA-256 dos bytes
 * baixados, UTF-8). Esse registro fica em E.arquivos.sessao.ultima_exportacao e é gravado no campo
 * `ultima_exportacao` do projeto no próximo "Salvar projeto" (não passa pelo histórico de desfazer).
 *
 * Funções puras (sha256Bytes, nomeBase, classificarJson) também saem por module.exports para os testes.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else { const E = (globalThis.Editor = globalThis.Editor || {}); E.arquivos = fabrica(E); }
})(function (E) {
  'use strict';

  // ---------- puro ----------
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

  /** SHA-256 (FIPS 180-4) de bytes. sha256Bytes(Uint8Array) -> hex minúsculo. */
  function sha256Bytes(bytes) {
    const n = bytes.length;
    const total = Math.ceil((n + 9) / 64) * 64;
    const m = new Uint8Array(total);
    m.set(bytes); m[n] = 0x80;
    const dv = new DataView(m.buffer);
    dv.setUint32(total - 8, Math.floor(n / 0x20000000));      // bits = n·8 (64 bits, big-endian)
    dv.setUint32(total - 4, (n << 3) >>> 0);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    const rotr = (x, r) => (x >>> r) | (x << (32 - r));
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + 4 * i);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
  }

  /** Nome da instância -> base de nome de arquivo segura (sem extensão). */
  function nomeBase(nome) {
    const s = String(nome || '').trim().replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[._]+|_+$/g, '');
    return s || 'planta';
  }

  /** Objeto JSON lido -> "projeto" | "instancia" | null. */
  function classificarJson(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    if (obj.formato === 'editor-planta') return 'projeto';
    if (Array.isArray(obj.contorno) && Array.isArray(obj.tipos)) return 'instancia';
    return null;
  }

  const puro = { sha256Bytes, nomeBase, classificarJson };
  if (!E) return puro;          // Node (testes)

  // ---------- navegador ----------
  const sessao = { arquivo_projeto: null, salvo_em: null, doc_salvo: null, ultima_exportacao: null };

  function lerTexto(file) { return file.text(); }
  function lerDataURL(file) {
    return new Promise((ok, falha) => {
      const fr = new FileReader();
      fr.onload = () => ok(fr.result);
      fr.onerror = () => falha(new Error(`não foi possível ler ${file.name}`));
      fr.readAsDataURL(file);
    });
  }
  function dimensoes(url) {
    return new Promise((ok, falha) => {
      const img = new Image();
      img.onload = () => ok([img.naturalWidth, img.naturalHeight]);
      img.onerror = () => falha(new Error('o arquivo não é uma imagem que o navegador consiga abrir'));
      img.src = url;
    });
  }
  function lerJson(texto, nome) {
    try { return JSON.parse(texto); } catch (e) { throw new Error(`${nome} não é JSON válido: ${e.message}`); }
  }
  function baixar(nome, texto) {
    const url = URL.createObjectURL(new Blob([texto], { type: 'application/json;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: nome });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  /** SHA-256 do texto em UTF-8: usa o do núcleo e confere com o local; sem núcleo, usa o local. */
  function shaTexto(texto) {
    const local = sha256Bytes(new TextEncoder().encode(texto));
    let nucleo = null;
    try { nucleo = E.exportar.sha256(texto); } catch (e) { /* núcleo em stub */ }
    if (nucleo !== null && nucleo !== local) throw new Error(`SHA-256 divergente (núcleo ${nucleo} ≠ local ${local})`);
    return local;
  }

  /** abrirImagem(file: File) -> Promise<Imagem>  (sha256 dos bytes, largura/altura, dados = dataURL) */
  async function abrirImagem(file) {
    if (file.type && !file.type.startsWith('image/')) throw new Error(`${file.name} não é imagem (${file.type})`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dados = await lerDataURL(file);
    const [largura_px, altura_px] = await dimensoes(dados);
    return { nome_arquivo: file.name, sha256: sha256Bytes(bytes), largura_px, altura_px, dados, opacidade: 0.55, visivel: true };
  }

  /** abrirProjeto(file) -> Promise<Documento>  via exportar.lerProjeto */
  async function abrirProjeto(file) {
    const texto = await lerTexto(file);
    const obj = lerJson(texto, file.name);
    if (classificarJson(obj) === 'instancia') throw new Error(`${file.name} é uma instância do solver: use "Importar instância"`);
    const doc = E.exportar.lerProjeto(texto);
    sessao.arquivo_projeto = file.name; sessao.salvo_em = null; sessao.doc_salvo = doc;
    sessao.ultima_exportacao = doc.ultima_exportacao || null;
    return doc;
  }

  /** salvarProjeto(doc, {embutirImagem}) -> Promise<{arquivo}>  baixa <nome>.editor.json */
  async function salvarProjeto(doc, { embutirImagem = true } = {}) {
    let copia = doc;
    if (doc.imagem && !embutirImagem) copia = { ...copia, imagem: { ...doc.imagem, dados: null } };
    if (sessao.ultima_exportacao && copia.ultima_exportacao !== sessao.ultima_exportacao)
      copia = { ...copia, ultima_exportacao: sessao.ultima_exportacao };
    const texto = E.exportar.serializarProjeto(copia);
    const arquivo = nomeBase(doc.instancia.nome) + '.editor.json';
    baixar(arquivo, texto);
    sessao.arquivo_projeto = arquivo; sessao.salvo_em = new Date(); sessao.doc_salvo = doc;
    return { arquivo, bytes: new TextEncoder().encode(texto).length };
  }

  /** importarInstancia(file) -> Promise<Documento>  via exportar.deInstancia */
  async function importarInstancia(file) {
    const obj = lerJson(await lerTexto(file), file.name);
    const cls = classificarJson(obj);
    if (cls === 'projeto') throw new Error(`${file.name} é um projeto do editor: use "Abrir projeto"`);
    if (cls !== 'instancia') throw new Error(`${file.name} não parece uma instância do solver (faltam "contorno"/"tipos")`);
    const doc = E.exportar.deInstancia(obj);
    sessao.arquivo_projeto = null; sessao.salvo_em = null; sessao.doc_salvo = null; sessao.ultima_exportacao = null;
    return doc;
  }

  /** exportarInstancia(doc) -> Promise<{arquivo, sha256_arquivo}>  baixa <nome>.json; recusa se houver erro */
  async function exportarInstancia(doc) {
    const erros = E.validacao.validar(doc).filter((p) => p.nivel === 'erro');
    if (erros.length) {
      const e = new Error(`${erros.length} erro(s) de validação: ` + erros.slice(0, 3).map((p) => `${p.codigo} ${p.mensagem}`).join('; ')
                          + (erros.length > 3 ? '; …' : ''));
      e.problemas = erros; throw e;
    }
    const texto = E.exportar.serializarInstancia(E.exportar.paraInstancia(doc));
    const arquivo = nomeBase(doc.instancia.nome) + '.json';
    const sha256_arquivo = shaTexto(texto);
    baixar(arquivo, texto);
    sessao.ultima_exportacao = { arquivo, sha256_arquivo };
    return { arquivo, sha256_arquivo };
  }

  /** Classifica um arquivo solto na janela: "imagem" | "projeto" | "instancia" (lendo o JSON). */
  async function tipoDoArquivo(file) {
    if ((file.type || '').startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(file.name)) return 'imagem';
    const cls = classificarJson(lerJson(await lerTexto(file), file.name));
    if (!cls) throw new Error(`${file.name}: não é imagem, projeto do editor nem instância do solver`);
    return cls;
  }

  return { ...puro, abrirImagem, abrirProjeto, salvarProjeto, importarInstancia, exportarInstancia, tipoDoArquivo, sessao };
});
