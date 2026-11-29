/* Editor de plantas — ui/ferramentas/registro.js
 * Cada ferramenta chama Editor.ferramentas.registrar({...}). A vista encaminha os eventos para a ativa.
 */
(function () {
  'use strict';
  const E = (globalThis.Editor = globalThis.Editor || {});
  const lista = [];
  const OBRIGATORIOS = ['id', 'rotulo', 'atalho', 'cursor', 'ativar', 'desativar', 'aoPressionar', 'aoMover',
                        'aoSoltar', 'aoTeclar', 'desenharFantasma'];
  E.ferramentas = {
    /** ferramenta: {id, rotulo, atalho, cursor, ativar(ctx), desativar(ctx), aoPressionar(ev, ctx), aoMover(ev, ctx),
     *  aoSoltar(ev, ctx), aoTeclar(tecla, ctx), desenharFantasma(ctx) -> Konva.Node[]}
     *  ev = {mundo, bruto, snap: ResultadoSnap, shift, ctrl, alt, botao}
     *  ctx = {estado, despachar, ui, snap(pontoMundo, opcoes), dica(texto), mundoParaTela, telaParaMundo} */
    registrar(f) {
      for (const k of OBRIGATORIOS) if (!(k in f)) throw new Error(`ferramenta ${f.id}: falta '${k}'`);
      if (lista.some((g) => g.id === f.id)) throw new Error('ferramenta repetida: ' + f.id);
      lista.push(f);
    },
    obter: (id) => lista.find((f) => f.id === id),
    lista: () => lista.slice(),
  };
  /** Ordem e atalhos da barra de ferramentas (um arquivo por id). */
  E.ferramentas.ORDEM = [
    ['selecionar', 'Selecionar', 'V'], ['mover_vista', 'Mover vista', 'H'], ['calibrar', 'Calibrar escala', 'K'],
    ['contorno', 'Contorno', 'C'], ['obstaculo', 'Obstáculo', 'O'], ['poste', 'Poste', 'P'],
    ['parede', 'Parede (snap)', 'W'], ['teto', 'Teto', 'T'], ['camera_fixa', 'Câmera fixa', 'F'], ['medir', 'Medir', 'M'],
  ];
})();
