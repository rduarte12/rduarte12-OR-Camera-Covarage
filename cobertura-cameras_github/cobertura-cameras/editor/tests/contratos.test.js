// Teste de contrato: os módulos do núcleo expõem exatamente as funções esperadas.
// Mudar esta lista = mudança de contrato. Rodar: node --test "editor/tests/*.test.js"
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const CONTRATO = {
  tipos: ['VERSAO_EDITOR', 'VERSAO_FORMATO', 'TOL', 'QUANT', 'DESLOC', 'QUAD_SEGS_CIRCULO', 'TIPOS_ELEMENTO', 'RE_ID',
          'COMANDOS', 'CODIGOS', 'INSTANCIA_PADRAO'],
  geometria: ['sub', 'soma', 'escala', 'norma', 'dist', 'quantizar', 'projetarNoSegmento', 'distPontoSegmento',
              'areaAssinada', 'pontoNoPoligono', 'poligonoSimples', 'segmentosCruzam', 'circuloParaPoligono',
              'pontoNoFechoP', 'areaLivre'],
  fronteira: ['anel', 'aneis', 'pontoEmS', 'abscissa', 'suporteParaPolilinha', 'polilinhaParaSuporte',
              'comprimentoSuporte', 'reprojetarSuporte'],
  snap: ['snap', 'trechoNaFronteira'],
  espacamento: ['uParede', 'uPerimetro', 'gradeTeto', 'espacamentoEfetivo', 'resolverRegiao'],
  posicoes: ['pontosPolilinha', 'pontosCirculo', 'escolherGrade', 'pontosRetangulo', 'gerarPosicoes'],
  documento: ['novoDocumento', 'novoId', 'elemento', 'aplicar', 'ErroComando'],
  historico: ['criar', 'empilhar', 'desfazer', 'refazer', 'podeDesfazer', 'podeRefazer'],
  validacao: ['validar', 'resumo'],
  exportar: ['paraInstancia', 'serializarInstancia', 'deInstancia', 'serializarProjeto', 'lerProjeto', 'sha256'],
};

for (const [mod, nomes] of Object.entries(CONTRATO)) {
  test(`contrato: nucleo/${mod}.js`, () => {
    const m = require(path.join(__dirname, '..', 'nucleo', `${mod}.js`));
    assert.deepStrictEqual(Object.keys(m).sort(), nomes.slice().sort());
  });
}

test('historico: desfazer/refazer', () => {
  const h = require('../nucleo/historico.js');
  let x = h.criar('a'); x = h.empilhar(x, 'b'); x = h.empilhar(x, 'c');
  x = h.desfazer(x); assert.strictEqual(x.atual, 'b');
  x = h.refazer(x); assert.strictEqual(x.atual, 'c');
  x = h.desfazer(h.desfazer(x)); x = h.empilhar(x, 'd');
  assert.strictEqual(x.atual, 'd'); assert.strictEqual(h.podeRefazer(x), false);
});

test('fixtures presentes', () => {
  const fs = require('node:fs');
  const dir = path.join(__dirname, 'fixtures');
  for (const c of ['sala', 'corredor', 'rua', 'diagonal', 'quina', 'pilar_fechado', 'poste', 'teto', 'escolher_grade'])
    assert.ok(fs.existsSync(path.join(dir, `${c}.json`)), c);
});
