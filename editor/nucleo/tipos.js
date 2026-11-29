/* Editor de plantas — nucleo/tipos.js
 * Contrato de dados. PURO: sem DOM.
 * Mudanças aqui = mudança de contrato.
 */
(function (fabrica) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else (globalThis.Editor = globalThis.Editor || {}).tipos = fabrica();
})(function () {
  'use strict';

  /** @typedef {[number, number]} Ponto  Coordenadas do MUNDO, em metros, y para cima. */
  /** @typedef {[number, number]} PontoPx Coordenadas da IMAGEM, em pixels, y para baixo. */

  /**
   * @typedef {Object} Espacamento
   * @property {"U"|"distancia"} modo
   * @property {number} [valor_m]   só em modo "distancia": espaçamento máximo X (m), > 0
   */

  /**
   * @typedef {Object} ParamRegiao
   * @property {number} U               inteiro >= 0 (número de POSIÇÕES)
   * @property {number} kappa           inteiro >= 1 (câmeras por posição)
   * @property {[number, number]|null} [grade]   só teto: [nx, ny], nx·ny = U
   * @property {Espacamento} espacamento
   */

  /**
   * @typedef {Object} Suporte   Trecho da fronteira
   * @property {string} elemento   id de "contorno" ou de um "obstaculo" poligonal
   * @property {number} s_ini      abscissa no anel, em [0, perímetro)
   * @property {number} s_fim
   * @property {1|-1} sentido      +1 = ordem dos vértices guardados
   * @property {boolean} fechada   true = anel inteiro a partir de s_ini
   */

  /**
   * @typedef {(
   *   {id: string, tipo: "contorno",  vertices: Ponto[]} |
   *   {id: string, tipo: "obstaculo", vertices: Ponto[]} |
   *   {id: string, tipo: "poste",     centro: Ponto, raio: number, regiao: ParamRegiao|null} |
   *   {id: string, tipo: "parede",    suporte: Suporte|null, polilinha?: Ponto[], regiao: ParamRegiao} |
   *   {id: string, tipo: "teto",      retangulo: [Ponto, Ponto, Ponto, Ponto], regiao: ParamRegiao} |
   *   {id: string, tipo: "camera_fixa", ponto: Ponto, camera: string, theta: number, custo: number|null}
   * )} Elemento
   * "camera_fixa": camera = nome de um TipoCamera; theta em graus (0° = +x, anti-horário);
   *   custo >= 0 com até 2 casas decimais, ou null = custo do tipo.
   * "parede" com suporte null = parede solta (importada fora da fronteira): exige `polilinha`, gera erro V10.
   * "teto": vértices na ordem (xmin,ymin), (xmax,ymin), (xmax,ymax), (xmin,ymax) → nx ao longo de x.
   */

  /**
   * @typedef {Object} TipoCamera
   * @property {string} nome @property {number} fov  graus, (0, 360]
   * @property {number} alcance  m, > 0  @property {number} custo  > 0, até 2 casas decimais
   */

  /**
   * @typedef {Object} ParamInstancia
   * @property {string} nome @property {string} perfil_solver @property {number} seed
   * @property {"m"} unidade @property {TipoCamera[]} tipos
   * @property {{h: number, delta_theta: number}} discretizacao
   */

  /**
   * @typedef {Object} Imagem
   * @property {string} nome_arquivo @property {string} sha256 @property {number} largura_px
   * @property {number} altura_px @property {string|null} dados  dataURL ou null (não embutida)
   * @property {number} opacidade  [0, 1] @property {boolean} visivel
   */

  /**
   * @typedef {Object} Calibracao   mundo = ((px − ox)·k, (oy − py)·k)
   * @property {PontoPx} p1_px @property {PontoPx} p2_px @property {number} distancia_m
   * @property {number} m_por_px  k @property {PontoPx} origem_px  (ox, oy)
   */

  /**
   * @typedef {Object} Documento   Arquivo <nome>.editor.json
   * @property {"editor-planta"} formato @property {number} versao_formato @property {string} versao_editor
   * @property {ParamInstancia} instancia @property {Imagem|null} imagem
   * @property {Calibracao|null} calibracao
   * @property {Elemento[]} elementos   ordem = ordem de exportação
   * @property {Object<string, string>} rotulos
   * @property {{arquivo: string, sha256_arquivo: string}|null} ultima_exportacao
   */

  /**
   * @typedef {Object} Posicao   posição ORIGINAL (sem o deslocamento de 1 cm), como posicoes.py
   * @property {Ponto} ponto @property {string} regiao  id do elemento @property {number} kappa
   * @property {number} indice  ordem dentro da região
   */

  /**
   * @typedef {Object} ResultadoSnap
   * @property {Ponto} ponto
   * @property {"vertice"|"aresta"|"grade"|"ortogonal"|"nenhum"} tipo
   * @property {string} [elemento] @property {number} [indice] índice do vértice/aresta
   * @property {number} [s]   abscissa no anel do elemento (vertice/aresta)
   */

  /**
   * @typedef {Object} Problema
   * @property {"erro"|"aviso"} nivel @property {string} codigo  "V01".."V14"
   * @property {string} [elemento] @property {string} mensagem  português, para o usuário
   */

  /**
   * @typedef {Object} Comando   lista fechada em COMANDOS
   * @property {string} tipo
   */

  const VERSAO_EDITOR = '0.1.0';
  const VERSAO_FORMATO = 1;
  const TOL = 1e-9;          // mesma tolerância de posicoes.py (Pb = P.buffer(1e-9))
  const QUANT = 1e-3;        // vértices desenhados quantizados a 1 mm
  const DESLOC = 0.01;       // 1 cm (posicoes.py::DESLOC), usado em V09
  const QUAD_SEGS_CIRCULO = 32; // instancia.py: poste vira polígono de 4·32 = 128 vértices

  const TIPOS_ELEMENTO = Object.freeze(['contorno', 'obstaculo', 'poste', 'parede', 'teto', 'camera_fixa']);
  const RE_ID = /^[a-z0-9_]+$/;

  const COMANDOS = Object.freeze([
    'definir_calibracao',   // {calibracao: Calibracao|null, mover_geometria: boolean}
    'definir_imagem',       // {imagem: Imagem|null}
    'adicionar_elemento',   // {elemento: Elemento}  (id ausente → documento gera)
    'atualizar_elemento',   // {id, campos: Partial<Elemento>}
    'remover_elemento',     // {id}  (remove também as paredes com suporte nele)
    'mover_vertice',        // {id, indice, ponto}
    'inserir_vertice',      // {id, indice, ponto}
    'remover_vertice',      // {id, indice}
    'renomear',             // {id, novo_id}  (atualiza suportes e rótulos)
    'reordenar',            // {id, nova_posicao}
    'definir_instancia',    // {campos: Partial<ParamInstancia>}
    'definir_rotulo',       // {id, texto}
    'carregar_documento',   // {doc: Documento}
  ]);

  const CODIGOS = Object.freeze({
    V01: 'sem_contorno', V02: 'poligono_invalido', V03: 'obstaculo_fora', V04: 'regiao_livre_vazia',
    V05: 'id_invalido', V06: 'U_kappa', V07: 'posicao_fora', V08: 'teto_descarta',
    V09: 'poste_sem_folga', V10: 'parede_solta', V11: 'sem_posicoes', V12: 'tipos', V13: 'sem_calibracao', V14: 'camera_fixa',
  });

  /** Valores padrão da instância (iguais a instancias/sala.json). */
  const INSTANCIA_PADRAO = Object.freeze({
    nome: 'planta', perfil_solver: 'padrao', seed: 0, unidade: 'm',
    tipos: [
      { nome: 'grande_angular', fov: 110, alcance: 5.0, custo: 250 },
      { nome: 'padrao', fov: 90, alcance: 8.0, custo: 350 },
      { nome: 'tele', fov: 60, alcance: 12.0, custo: 450 },
    ],
    discretizacao: { h: 0.25, delta_theta: 15 },
  });

  return {
    VERSAO_EDITOR, VERSAO_FORMATO, TOL, QUANT, DESLOC, QUAD_SEGS_CIRCULO,
    TIPOS_ELEMENTO, RE_ID, COMANDOS, CODIGOS, INSTANCIA_PADRAO,
  };
});
