/* Editor de plantas — ui/store.js
 * Único lugar que guarda o estado. Ferramentas e painéis só leem estado() e chamam despachar()/ui().
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});

  /**
   * @param {object} doc Documento inicial
   * @returns {{estado, despachar, ui, assinar, desfazer, refazer, podeDesfazer, podeRefazer}}
   */
  function criarStore(doc) {
    let hist = E.historico.criar(doc);
    let estado = {
      doc, selecao: [], ferramenta: 'selecionar', vista: { zoom: 1, pan: [0, 0] },
      camadas: { imagem: true, grade: true, geometria: true, regioes: true, previa: true },
      validacao: [], erro_comando: null,
    };
    const ouvintes = new Set();

    function revalidar(d) {
      try { return E.validacao.validar(d); }
      catch (e) { return [{ nivel: 'aviso', codigo: 'V00', mensagem: 'validação indisponível: ' + e.message }]; }
    }
    function publicar(novo) {
      const anterior = estado; estado = novo;
      for (const fn of ouvintes) fn(estado, anterior);
    }
    function trocarDoc(d) {
      const ids = new Set(d.elementos.map((el) => el.id));
      publicar({ ...estado, doc: d, selecao: estado.selecao.filter((id) => ids.has(id)),
                 validacao: revalidar(d), erro_comando: null });
    }
    estado.validacao = revalidar(doc);

    return {
      estado: () => estado,
      /** Aplica um comando. Em ErroComando, não muda o doc e publica erro_comando. */
      despachar(cmd) {
        let d;
        try { d = E.documento.aplicar(estado.doc, cmd); }
        catch (e) { publicar({ ...estado, erro_comando: { comando: cmd.tipo, mensagem: e.message } }); return false; }
        hist = E.historico.empilhar(hist, d); trocarDoc(d); return true;
      },
      /** Estado de interface (fora do histórico): selecao, ferramenta, vista, camadas. */
      ui(campos) {
        const permitidos = ['selecao', 'ferramenta', 'vista', 'camadas'];
        for (const k of Object.keys(campos)) if (!permitidos.includes(k)) throw new Error('campo de ui inválido: ' + k);
        publicar({ ...estado, ...campos });
      },
      assinar(fn) { ouvintes.add(fn); return () => ouvintes.delete(fn); },
      desfazer() { if (E.historico.podeDesfazer(hist)) { hist = E.historico.desfazer(hist); trocarDoc(hist.atual); } },
      refazer() { if (E.historico.podeRefazer(hist)) { hist = E.historico.refazer(hist); trocarDoc(hist.atual); } },
      podeDesfazer: () => E.historico.podeDesfazer(hist),
      podeRefazer: () => E.historico.podeRefazer(hist),
    };
  }
  E.criarStore = criarStore;
})();
