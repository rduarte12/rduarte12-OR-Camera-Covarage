// Testes das funções puras dos painéis (ui/painel_comum.js, ui/arquivos.js). Rodar: node --test "editor/tests/*.test.js"
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const C = require('../ui/painel_comum.js');
const A = require('../ui/arquivos.js');

test('comum: lerNumero aceita vírgula/ponto e rejeita lixo', () => {
  assert.strictEqual(C.lerNumero('2,5'), 2.5);
  assert.strictEqual(C.lerNumero(' 2.5 '), 2.5);
  assert.strictEqual(C.lerNumero('1.234,5'), 1234.5);
  assert.strictEqual(C.lerNumero('-0,004123'), -0.004123);
  assert.strictEqual(C.lerNumero('1e-3'), 0.001);
  for (const t of ['', 'abc', '2,5m', '1,2,3', null]) assert.ok(Number.isNaN(C.lerNumero(t)), String(t));
  assert.strictEqual(C.lerInteiro('3'), 3);
  assert.ok(Number.isNaN(C.lerInteiro('3,5')));
});

test('comum: formatação pt-BR e campo sem perda de precisão', () => {
  assert.strictEqual(C.fmt(2), '2,00');
  assert.strictEqual(C.fmt(0.0041234, 6), '0,004123');
  assert.strictEqual(C.fmt(NaN), '—');
  assert.strictEqual(C.fmtMilhar(1766), '1.766');
  assert.strictEqual(C.fmtMilhar(1234567.89, 1), '1.234.567,9');
  assert.strictEqual(C.numParaCampo(0.1 + 0.2), '0,30000000000000004');   // ida e volta exata
  assert.strictEqual(C.lerNumero(C.numParaCampo(0.1 + 0.2)), 0.1 + 0.2);
  assert.strictEqual(C.quantizarMm(1.23456), 1.235);
});

test('comum: grupo e meta dos elementos (árvore do mockup)', () => {
  const reg = { U: 3, kappa: 2, espacamento: { modo: 'U' } };
  const casos = [
    [{ id: 'contorno', tipo: 'contorno', vertices: [[0, 0], [1, 0], [1, 1]] }, 'planta', '3 vért.'],
    [{ id: 'obst_1', tipo: 'obstaculo', vertices: [[0, 0], [1, 0], [1, 1], [0, 1]] }, 'planta', 'pilar'],
    [{ id: 'poste_1', tipo: 'poste', centro: [0, 0], raio: 1, regiao: null }, 'planta', 'pilar'],
    [{ id: 'poste_2', tipo: 'poste', centro: [0, 0], raio: 1, regiao: reg }, 'regioes', 'U 3 · κ 2'],
    [{ id: 'parede_1', tipo: 'parede', suporte: { elemento: 'contorno' }, regiao: reg }, 'regioes', 'U 3 · κ 2'],
    [{ id: 'parede_2', tipo: 'parede', suporte: null, polilinha: [], regiao: reg }, 'regioes', 'solta · U 3'],
    [{ id: 'teto_1', tipo: 'teto', retangulo: [], regiao: reg }, 'regioes', 'U 3 · κ 2'],
    [{ id: 'fixa_1', tipo: 'camera_fixa', ponto: [0, 0], camera: 'padrao', theta: 45, custo: 0 }, 'fixas', 'padrao · 45°'],
  ];
  for (const [el, grupo, meta] of casos) {
    assert.strictEqual(C.grupoElemento(el), grupo, el.id);
    assert.strictEqual(C.metaElemento(el, { obst_1: 'pilar' }), meta, el.id);
  }
});

test('comum: paredes dependentes de um suporte removido', () => {
  const doc = { elementos: [
    { id: 'contorno', tipo: 'contorno' }, { id: 'obst_1', tipo: 'obstaculo' },
    { id: 'parede_1', tipo: 'parede', suporte: { elemento: 'contorno' } },
    { id: 'parede_2', tipo: 'parede', suporte: { elemento: 'obst_1' } },
    { id: 'parede_3', tipo: 'parede', suporte: null },
  ] };
  assert.deepStrictEqual(C.paredesDependentes(doc, ['contorno']), ['parede_1']);
  assert.deepStrictEqual(C.paredesDependentes(doc, ['contorno', 'parede_1']), []);
  assert.deepStrictEqual(C.paredesDependentes(doc, ['obst_1']), ['parede_2']);
});

test('arquivos: sha256Bytes = node:crypto (vazio, blocos-limite, 1 MiB aleatório)', () => {
  const tamanhos = [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 1 << 20];
  let semente = 12345;
  const aleatorio = () => (semente = (semente * 1103515245 + 12345) >>> 0) & 0xff;   // determinístico
  for (const n of tamanhos) {
    const b = Uint8Array.from({ length: n }, aleatorio);
    assert.strictEqual(A.sha256Bytes(b), crypto.createHash('sha256').update(b).digest('hex'), `n=${n}`);
  }
  assert.strictEqual(A.sha256Bytes(new TextEncoder().encode('abc')),
                     'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');   // FIPS 180-2, ex. B.1
});

test('arquivos: nomeBase e classificarJson', () => {
  assert.strictEqual(A.nomeBase('sala01'), 'sala01');
  assert.strictEqual(A.nomeBase('Sala 01 / térreo'), 'Sala_01_t_rreo');
  assert.strictEqual(A.nomeBase('  '), 'planta');
  assert.strictEqual(A.nomeBase('../x'), 'x');
  assert.strictEqual(A.classificarJson({ formato: 'editor-planta' }), 'projeto');
  assert.strictEqual(A.classificarJson({ contorno: [], tipos: [] }), 'instancia');
  assert.strictEqual(A.classificarJson([]), null);
  assert.strictEqual(A.classificarJson({ a: 1 }), null);
});

test('arquivos: instâncias do repositório são reconhecidas como instância', () => {
  const fs = require('node:fs'), path = require('node:path');
  for (const n of ['sala', 'corredor', 'rua']) {
    const obj = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'instancias', `${n}.json`), 'utf8'));
    assert.strictEqual(A.classificarJson(obj), 'instancia', n);
  }
});
