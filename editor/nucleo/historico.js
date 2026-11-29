/* Editor de plantas — nucleo/historico.js
 * Desfazer/refazer por snapshots imutáveis de Documento. PURO.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else (globalThis.Editor = globalThis.Editor || {}).historico = fabrica();
})(function () {
  'use strict';
  /** @returns {{passado: object[], atual: object, futuro: object[], limite: number}} */
  function criar(doc, limite = 200) { return { passado: [], atual: doc, futuro: [], limite }; }
  function empilhar(h, doc) {
    if (doc === h.atual) return h;
    const passado = h.passado.concat([h.atual]);
    if (passado.length > h.limite) passado.shift();
    return { passado, atual: doc, futuro: [], limite: h.limite };
  }
  function podeDesfazer(h) { return h.passado.length > 0; }
  function podeRefazer(h) { return h.futuro.length > 0; }
  function desfazer(h) {
    if (!podeDesfazer(h)) return h;
    return { passado: h.passado.slice(0, -1), atual: h.passado[h.passado.length - 1],
             futuro: [h.atual].concat(h.futuro), limite: h.limite };
  }
  function refazer(h) {
    if (!podeRefazer(h)) return h;
    return { passado: h.passado.concat([h.atual]), atual: h.futuro[0], futuro: h.futuro.slice(1), limite: h.limite };
  }
  return { criar, empilhar, desfazer, refazer, podeDesfazer, podeRefazer };
});
