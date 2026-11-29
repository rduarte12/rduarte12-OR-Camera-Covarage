// Testes do núcleo. Rodar da raiz do repositório: node --test "editor/tests/*.test.js"
// Fixtures douradas: scripts/gerar_fixtures_editor.py: posições ORIGINAIS de gerar_posicoes,
// mesma ordem, erro <= 1e-9.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const N = (m) => require(path.join(__dirname, '..', 'nucleo', `${m}.js`));
const tipos = N('tipos'), geometria = N('geometria'), fronteira = N('fronteira'), snap = N('snap');
const espacamento = N('espacamento'), posicoes = N('posicoes'), documento = N('documento');
const validacao = N('validacao'), exportar = N('exportar');

const TOL = 1e-9;
const FIX = path.join(__dirname, 'fixtures');
const CASOS = ['sala', 'corredor', 'rua', 'diagonal', 'quina', 'pilar_fechado', 'poste', 'teto'];
const fixture = (c) => JSON.parse(fs.readFileSync(path.join(FIX, `${c}.json`), 'utf8'));

function pertoPts(a, b, tol, msg) {
  assert.strictEqual(a.length, b.length, `${msg}: tamanho ${a.length} != ${b.length}`);
  a.forEach((p, i) => {
    const e = Math.max(Math.abs(p[0] - b[i][0]), Math.abs(p[1] - b[i][1]));
    assert.ok(e <= tol, `${msg}[${i}]: ${JSON.stringify(p)} vs ${JSON.stringify(b[i])} (erro ${e})`);
  });
}
/** Igualdade numérica profunda (como validar_instancia.py --comparar: int e float iguais se mesmo valor). */
function igualNumerico(a, b, cam = '$', tol = 0) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (tol === 0) assert.strictEqual(a, b, cam); else assert.ok(Math.abs(a - b) <= tol, `${cam}: ${a} vs ${b}`);
    return;
  }
  assert.strictEqual(Array.isArray(a), Array.isArray(b), cam);
  if (Array.isArray(a)) { assert.strictEqual(a.length, b.length, cam); a.forEach((x, i) => igualNumerico(x, b[i], `${cam}[${i}]`, tol)); return; }
  if (a && typeof a === 'object') {
    assert.deepStrictEqual(Object.keys(a).sort(), Object.keys(b).sort(), cam);
    for (const k of Object.keys(a)) igualNumerico(a[k], b[k], `${cam}.${k}`, tol);
    return;
  }
  assert.strictEqual(a, b, cam);
}

// ---------------------------------------------------------------------------------------------------- fixtures
for (const caso of CASOS) {
  test(`fixture ${caso}: posições, regiões, κ, descartes, área de P, polígonos dos postes`, () => {
    const f = fixture(caso), esp = f.esperado;
    const doc = exportar.deInstancia(f.instancia);
    for (const e of doc.elementos) if (e.tipo === 'parede') assert.ok(e.suporte, `${caso}: parede ${e.id} importada sem suporte`);
    const gp = posicoes.gerarPosicoes(doc);
    pertoPts(gp.posicoes.map((p) => p.ponto), esp.posicoes, TOL, `${caso} posições`);
    assert.deepStrictEqual(gp.posicoes.map((p) => p.regiao), esp.regiao);
    assert.deepStrictEqual(gp.posicoes.map((p) => p.kappa), esp.kappa);
    assert.deepStrictEqual(gp.descartados.map((d) => d.regiao), esp.descartados.map((d) => d.regiao));
    pertoPts(gp.descartados.map((d) => d.ponto), esp.descartados.map((d) => d.ponto), TOL, `${caso} descartados`);
    assert.ok(Math.abs(geometria.areaLivre(doc) - esp.area_P) <= TOL, `${caso} área ${geometria.areaLivre(doc)} vs ${esp.area_P}`);
    for (const [id, anel] of Object.entries(esp.circulos_128)) {
      const e = documento.elemento(doc, id);
      pertoPts(geometria.circuloParaPoligono(e.centro[0], e.centro[1], e.raio), anel, TOL, `${caso} círculo ${id}`);
    }
    assert.deepStrictEqual(validacao.validar(doc).filter((p) => p.nivel === 'erro'), []);
  });

  test(`ida e volta (JS) ${caso}: deInstancia -> paraInstancia = original (numérico)`, () => {
    const inst = fixture(caso).instancia;
    const ex = exportar.paraInstancia(exportar.deInstancia(inst));
    // pontos de parede fora de vértices são recalculados por s: exatos só nos vértices (sala/corredor/rua
    // têm todos os pontos em vértices -> igualdade exata, critério do); nos demais, tol. 1e-12
    igualNumerico(ex, inst, '$', ['sala', 'corredor', 'rua'].includes(caso) ? 0 : 1e-12);
    // posições da instância reexportada = da original (o solver lê a reexportada)
    const a = posicoes.gerarPosicoes(exportar.deInstancia(ex)).posicoes.map((p) => p.ponto);
    pertoPts(a, fixture(caso).esperado.posicoes, 1e-12, `${caso} reexportada`);
  });
}

test('fixture escolher_grade', () => {
  const casos = JSON.parse(fs.readFileSync(path.join(FIX, 'escolher_grade.json'), 'utf8'));
  for (const c of casos) assert.deepStrictEqual(posicoes.escolherGrade(c.U, c.Lx, c.Ly), c.grade, JSON.stringify(c));
});

test('exportar: ordem de chaves da e serialização', () => {
  const inst = fixture('teto').instancia;
  const ex = exportar.paraInstancia(exportar.deInstancia(inst));
  assert.deepStrictEqual(Object.keys(ex), ['nome', 'perfil_solver', 'unidade', 'seed', 'tipos', 'discretizacao', 'contorno', 'obstaculos', 'regioes']);
  assert.deepStrictEqual(Object.keys(ex.regioes[1]), ['id', 'retangulo', 'U', 'kappa', 'grade']);
  assert.deepStrictEqual(Object.keys(ex.regioes[0]), ['id', 'retangulo', 'U', 'kappa']);
  const txt = exportar.serializarInstancia(ex);
  assert.ok(txt.endsWith('}\n'));
  assert.deepStrictEqual(JSON.parse(txt), ex);
});

// ---------------------------------------------------------------------------------------------------- fronteira
test('fronteira: vértice exato, volta por s = 0, fechada, sentido −1', () => {
  const doc = exportar.deInstancia(fixture('sala').instancia);
  const a = fronteira.anel(documento.elemento(doc, 'contorno'));
  assert.strictEqual(a.perimetro, 36);
  assert.deepStrictEqual(fronteira.pontoEmS(a, 28), [0, 8]);
  assert.deepStrictEqual(fronteira.pontoEmS(a, 36), [0, 0]);
  assert.deepStrictEqual(fronteira.pontoEmS(a, -1), [0, 1]);
  const s3 = documento.elemento(doc, 'parede_3').suporte;
  assert.deepStrictEqual(s3, { elemento: 'contorno', s_ini: 28, s_fim: 0, sentido: 1, fechada: false });
  assert.deepStrictEqual(fronteira.suporteParaPolilinha(doc, { elemento: 'contorno', s_ini: 5, s_fim: 32, sentido: -1, fechada: false }),
    [[5, 0], [0, 0], [0, 4]]);
  assert.deepStrictEqual(fronteira.suporteParaPolilinha(doc, { elemento: 'contorno', s_ini: 34, s_fim: 34, sentido: 1, fechada: true }),
    [[0, 2], [0, 0], [10, 0], [10, 8], [0, 8], [0, 2]]);
  assert.strictEqual(fronteira.comprimentoSuporte(doc, { elemento: 'contorno', s_ini: 5, s_fim: 32, sentido: -1, fechada: false }), 9);
  // polilinha que "corta caminho" (não segue a fronteira) não vira suporte
  assert.strictEqual(fronteira.polilinhaParaSuporte(doc, [[0, 0], [10, 8]]), null);
  assert.strictEqual(fronteira.polilinhaParaSuporte(doc, [[1, 0], [1, 1]]), null);
  // pontos extras colineares são aceitos
  assert.deepStrictEqual(fronteira.polilinhaParaSuporte(doc, [[2, 0], [3, 0], [10, 0], [10, 1]]),
    { elemento: 'contorno', s_ini: 2, s_fim: 11, sentido: 1, fechada: false });
});

test('fronteira: reprojetar suporte (mesmo nº de vértices e nº diferente)', () => {
  const doc = exportar.deInstancia(fixture('sala').instancia);
  const el = documento.elemento(doc, 'contorno');
  const a0 = fronteira.anel(el);
  const a1 = fronteira.anel({ id: 'contorno', vertices: [[0, 0], [20, 0], [20, 8], [0, 8]] });
  const r = fronteira.reprojetarSuporte(a0, a1, { elemento: 'contorno', s_ini: 5, s_fim: 14, sentido: 1, fechada: false });
  assert.deepStrictEqual(r.suporte, { elemento: 'contorno', s_ini: 10, s_fim: 24, sentido: 1, fechada: false });
  assert.strictEqual(r.aviso, null);
  const a2 = fronteira.anel({ id: 'contorno', vertices: [[0, 0], [5, 0], [10, 0], [10, 8], [0, 8]] });
  const r2 = fronteira.reprojetarSuporte(a0, a2, { elemento: 'contorno', s_ini: 5, s_fim: 14, sentido: 1, fechada: false });
  assert.deepStrictEqual([r2.suporte.s_ini, r2.suporte.s_fim], [5, 14]);
  assert.ok(r2.aviso);
});

// ---------------------------------------------------------------------------------------------------- geometria
test('geometria: área com obstáculos sobrepostos e saindo do contorno (faixas)', () => {
  const doc = documento.novoDocumento();
  doc.elementos = [
    { id: 'contorno', tipo: 'contorno', vertices: [[0, 0], [10, 0], [10, 10], [0, 10]] },
    { id: 'obst_1', tipo: 'obstaculo', vertices: [[1, 1], [4, 1], [4, 4], [1, 4]] },
    { id: 'obst_2', tipo: 'obstaculo', vertices: [[3, 3], [6, 3], [6, 6], [3, 6]] },   // sobrepõe 1×1
    { id: 'obst_3', tipo: 'obstaculo', vertices: [[8, 8], [12, 8], [12, 12], [8, 12]] }, // 2×2 dentro
  ];
  assert.ok(Math.abs(geometria.areaLivre(doc) - (100 - 9 - 9 + 1 - 4)) < 1e-12);
  assert.strictEqual(geometria.poligonoSimples([[0, 0], [2, 2], [2, 0], [0, 2]]), false);
  assert.strictEqual(geometria.poligonoSimples([[0, 0], [2, 0], [2, 2]]), true);
  assert.deepStrictEqual(geometria.quantizar([0.1 + 0.2, -0.0004]), [0.3, 0]);
  const v = validacao.validar(doc);
  assert.ok(v.some((p) => p.codigo === 'V03' && p.elemento === 'obst_3'));
});

// ---------------------------------------------------------------------------------------------------- espaçamento
test('espaçamento', () => {
  assert.strictEqual(espacamento.uParede(10, 2.5), 5);
  assert.strictEqual(espacamento.uParede(10, 3), 5);
  assert.strictEqual(espacamento.uParede(1, 3), 2);
  assert.strictEqual(espacamento.uParede(0.3 * 3, 0.3), 4);   // 0.8999.../0.3 sem arredondar para cima
  assert.strictEqual(espacamento.uPerimetro(36, 5), 8);
  assert.strictEqual(espacamento.uPerimetro(0.5, 5), 1);
  assert.deepStrictEqual(espacamento.gradeTeto(5, 2, 2.5), { nx: 3, ny: 2, U: 6 });
  let doc = exportar.deInstancia(fixture('sala').instancia);
  doc = documento.aplicar(doc, { tipo: 'atualizar_elemento', id: 'parede_0', campos: { regiao: { espacamento: { modo: 'distancia', valor_m: 3 } } } });
  const p0 = documento.elemento(doc, 'parede_0');
  assert.strictEqual(p0.regiao.U, 5);
  assert.strictEqual(p0.regiao.kappa, 3);
  assert.strictEqual(espacamento.espacamentoEfetivo(doc, p0), 2.5);
  doc = documento.aplicar(doc, { tipo: 'mover_vertice', id: 'contorno', indice: 1, ponto: [16, 0] });
  assert.strictEqual(documento.elemento(doc, 'parede_0').regiao.U, 7);   // L = 16 -> teto(5.33) + 1
  doc = documento.aplicar(doc, { tipo: 'adicionar_elemento', elemento: { tipo: 'teto', retangulo: [[6, 5], [1, 1]],
    regiao: { U: 1, kappa: 1, espacamento: { modo: 'distancia', valor_m: 2 } } } });
  const t = documento.elemento(doc, 'teto_1');
  assert.deepStrictEqual(t.retangulo, [[1, 1], [6, 1], [6, 5], [1, 5]]);
  assert.deepStrictEqual([t.regiao.U, t.regiao.grade], [12, [4, 3]]);
  assert.strictEqual(espacamento.espacamentoEfetivo(doc, t), 2);   // max(5/3, 4/2)
});

// ---------------------------------------------------------------------------------------------------- snap
test('snap: prioridade e trecho na fronteira', () => {
  const doc = exportar.deInstancia(fixture('diagonal').instancia);
  const op = { raio_m: 0.2, alvos: ['vertice', 'aresta', 'grade', 'ortogonal'], passo_grade_m: 0.5 };
  const v = snap.snap(doc, [9.9, 0.05], op);
  assert.deepStrictEqual([v.tipo, v.ponto, v.indice, v.s], ['vertice', [10, 0], 1, 10]);
  const a = snap.snap(doc, [6.55, 3.5], op);   // perto da diagonal (10,0)-(3,7)
  assert.strictEqual(a.tipo, 'aresta');
  assert.strictEqual(fronteira.polilinhaParaSuporte(doc, [a.ponto, [3, 7]]) !== null, true);
  assert.ok(geometria.pontoNoFechoP(doc, a.ponto));
  assert.deepStrictEqual(snap.snap(doc, [5.13, 1.6], op), { ponto: [5, 1.5], tipo: 'grade' });
  assert.strictEqual(snap.snap(doc, [5.13, 1.6], { raio_m: 0.2, alvos: ['vertice', 'aresta'] }).tipo, 'nenhum');
  assert.deepStrictEqual(snap.snap(doc, [5.1, 3], { raio_m: 0.2, alvos: ['ortogonal'], origem: [5, 1] }).ponto, [5, 3]);
  const sa = snap.snap(doc, [10, 0], op), sb = snap.snap(doc, [3, 7], op);
  const tr = snap.trechoNaFronteira(doc, sa, sb);
  assert.strictEqual(tr.sentido, 1);
  assert.deepStrictEqual(fronteira.suporteParaPolilinha(doc, tr), [[10, 0], [3, 7]]);
  assert.strictEqual(snap.trechoNaFronteira(doc, sa, sb, true).sentido, -1);
  assert.strictEqual(snap.trechoNaFronteira(doc, sa, sa).fechada, true);
});

// ---------------------------------------------------------------------------------------------------- documento
test('documento: comandos, pureza, ids, reprojeção, cascata', () => {
  const d0 = documento.novoDocumento({ nome: 'teste' });
  assert.strictEqual(d0.instancia.nome, 'teste');
  assert.strictEqual(d0.instancia.discretizacao.h, 0.25);
  let d = documento.aplicar(d0, { tipo: 'adicionar_elemento', elemento: { tipo: 'contorno', vertices: [[0, 0], [10.00049, 0], [10, 8], [0, 8]] } });
  assert.strictEqual(d0.elementos.length, 0, 'aplicar não pode mutar o documento de entrada');
  assert.deepStrictEqual(documento.elemento(d, 'contorno').vertices[1], [10, 0]);   // quantizado a 1 mm
  assert.throws(() => documento.aplicar(d, { tipo: 'adicionar_elemento', elemento: { tipo: 'contorno', vertices: [[0, 0], [1, 0], [0, 1]] } }), documento.ErroComando);
  d = documento.aplicar(d, { tipo: 'adicionar_elemento', elemento: { tipo: 'obstaculo', vertices: [[4, 3], [6, 3], [6, 5], [4, 5]] } });
  d = documento.aplicar(d, { tipo: 'adicionar_elemento', elemento: { tipo: 'parede', suporte: { elemento: 'obst_1', s_ini: 0, s_fim: 0, sentido: 1, fechada: true }, regiao: { U: 6, kappa: 1 } } });
  d = documento.aplicar(d, { tipo: 'adicionar_elemento', elemento: { tipo: 'parede', suporte: { elemento: 'contorno', s_ini: 8, s_fim: 13, sentido: 1, fechada: false }, regiao: { U: 3, kappa: 2 } } });
  assert.deepStrictEqual(d.elementos.map((e) => e.id), ['contorno', 'obst_1', 'parede_1', 'parede_2']);
  assert.strictEqual(documento.novoId(d, 'parede'), 'parede_3');
  assert.deepStrictEqual(documento.elemento(d, 'parede_1').regiao, { U: 6, kappa: 1, espacamento: { modo: 'U' } });
  // mesmas posições do caso pilar_fechado
  const pil = posicoes.gerarPosicoes(d).posicoes.filter((p) => p.regiao === 'parede_1').map((p) => p.ponto);
  pertoPts(pil, fixture('pilar_fechado').esperado.posicoes, TOL, 'pilar');
  // mover vértice do contorno: as pontas da parede_2 mantêm aresta e fração (3/8 da aresta (10,0)-(10,8))
  d = documento.aplicar(d, { tipo: 'mover_vertice', id: 'contorno', indice: 2, ponto: [10, 10] });
  assert.deepStrictEqual(exportar.paraInstancia(d).regioes[1].polilinha, [[8, 0], [10, 0], [10, 3.75]]);
  // inserir vértice: projeção das pontas
  d = documento.aplicar(d, { tipo: 'inserir_vertice', id: 'contorno', indice: 2, ponto: [10, 2] });
  assert.deepStrictEqual(exportar.paraInstancia(d).regioes[1].polilinha, [[8, 0], [10, 0], [10, 2], [10, 3.75]]);
  assert.throws(() => documento.aplicar(d, { tipo: 'renomear', id: 'parede_1', novo_id: 'Parede' }), /id inválido/);
  d = documento.aplicar(d, { tipo: 'renomear', id: 'obst_1', novo_id: 'pilar' });
  assert.strictEqual(documento.elemento(d, 'parede_1').suporte.elemento, 'pilar');
  d = documento.aplicar(d, { tipo: 'definir_rotulo', id: 'parede_1', texto: 'faces do pilar' });
  d = documento.aplicar(d, { tipo: 'reordenar', id: 'parede_2', nova_posicao: 0 });
  assert.strictEqual(d.elementos[0].id, 'parede_2');
  d = documento.aplicar(d, { tipo: 'remover_elemento', id: 'pilar' });   // remove a parede apoiada nele
  assert.deepStrictEqual(d.elementos.map((e) => e.id), ['parede_2', 'contorno']);
  assert.deepStrictEqual(d.rotulos, {});
  d = documento.aplicar(d, { tipo: 'definir_instancia', campos: { discretizacao: { h: 0.5 } } });
  assert.deepStrictEqual(d.instancia.discretizacao, { h: 0.5, delta_theta: 15 });
  assert.throws(() => documento.aplicar(d, { tipo: 'nao_existe' }), documento.ErroComando);
  assert.strictEqual(documento.elemento(d, 'contorno').vertices.length, 5);
  d = documento.aplicar(d, { tipo: 'remover_vertice', id: 'contorno', indice: 2 });
  d = documento.aplicar(d, { tipo: 'remover_vertice', id: 'contorno', indice: 3 });
  assert.throws(() => documento.aplicar(d, { tipo: 'remover_vertice', id: 'contorno', indice: 0 }), /ao menos 3/);
});

test('documento: recalibrar movendo a geometria (semelhança)', () => {
  let d = exportar.deInstancia(fixture('sala').instancia);
  d.calibracao = { p1_px: [0, 0], p2_px: [100, 0], distancia_m: 10, m_por_px: 0.1, origem_px: [0, 800] };
  d = documento.aplicar(d, { tipo: 'definir_calibracao', mover_geometria: true,
    calibracao: { p1_px: [0, 0], p2_px: [100, 0], distancia_m: 20, m_por_px: 0.2, origem_px: [0, 800] } });
  assert.deepStrictEqual(documento.elemento(d, 'contorno').vertices, [[0, 0], [20, 0], [20, 16], [0, 16]]);
  assert.deepStrictEqual(exportar.paraInstancia(d).regioes[3].polilinha, [[0, 16], [0, 0]]);
});

// ---------------------------------------------------------------------------------------------------- câmeras fixas
test('câmera fixa: documento, exportação, importação e V14', () => {
  let d = exportar.deInstancia(fixture('diagonal').instancia);
  const pt = fronteira.pontoEmS(fronteira.anel(documento.elemento(d, 'contorno')), 13.5);   // sobre a diagonal
  d = documento.aplicar(d, { tipo: 'adicionar_elemento', elemento: { tipo: 'camera_fixa', ponto: pt, camera: 'padrao', theta: 135 } });
  d = documento.aplicar(d, { tipo: 'adicionar_elemento', elemento: { tipo: 'camera_fixa', ponto: [5, 1], camera: 'padrao', theta: 90, custo: 0 } });
  assert.deepStrictEqual(documento.elemento(d, 'fixa_1').ponto, pt, 'ponto de câmera fixa não é quantizado');
  assert.deepStrictEqual(validacao.validar(d).filter((p) => p.nivel === 'erro'), []);
  const ex = exportar.paraInstancia(d);
  assert.deepStrictEqual(ex.cameras_fixas, [
    { id: 'fixa_1', ponto: pt, tipo: 'padrao', theta: 135 },
    { id: 'fixa_2', ponto: [5, 1], tipo: 'padrao', theta: 90, custo: 0 }]);
  assert.strictEqual(Object.keys(ex).pop(), 'cameras_fixas');
  igualNumerico(exportar.paraInstancia(exportar.deInstancia(ex)), ex);
  assert.deepStrictEqual(validacao.resumo(d).n_cameras_fixas, 2);
  assert.deepStrictEqual(validacao.resumo(d).custo_fixo, 350);
  // V14
  let r = documento.aplicar(d, { tipo: 'atualizar_elemento', id: 'fixa_1', campos: { camera: 'nao_existe' } });
  r = documento.aplicar(r, { tipo: 'atualizar_elemento', id: 'fixa_2', campos: { custo: -1 } });
  r = documento.aplicar(r, { tipo: 'adicionar_elemento', elemento: { tipo: 'camera_fixa', ponto: [9, 9], camera: 'padrao', theta: 0, custo: 2.505 } });
  const v14 = validacao.validar(r).filter((p) => p.codigo === 'V14');
  assert.deepStrictEqual(v14.map((p) => p.elemento), ['fixa_1', 'fixa_2', 'fixa_3', 'fixa_3']);
  assert.throws(() => exportar.paraInstancia(r), /V14/);
  // id repetido entre região e câmera fixa (V05)
  const rep = JSON.parse(JSON.stringify(d));
  rep.elementos.find((e) => e.id === 'fixa_2').id = 'parede_diag';
  assert.ok(validacao.validar(rep).some((p) => p.codigo === 'V05'));
  // sem câmeras fixas a chave não é escrita
  assert.ok(!('cameras_fixas' in exportar.paraInstancia(exportar.deInstancia(fixture('sala').instancia))));
});

// ---------------------------------------------------------------------------------------------------- validação
test('validação: V07, V08, V09, V10, V11, V12, V13 e ordem', () => {
  // V10: polilinha importada fora da fronteira
  const inst = JSON.parse(JSON.stringify(fixture('sala').instancia));
  inst.regioes.push({ id: 'solta', polilinha: [[1, 1], [2, 2]], U: 2, kappa: 1 });
  let d = exportar.deInstancia(inst);
  assert.strictEqual(documento.elemento(d, 'solta').suporte, null);
  let v = validacao.validar(d);
  assert.deepStrictEqual(v.filter((p) => p.nivel === 'erro').map((p) => [p.codigo, p.elemento]), [['V10', 'solta']]);
  // V07: parede sobre trecho do contorno coberto por obstáculo
  d = exportar.deInstancia(fixture('sala').instancia);
  d = documento.aplicar(d, { tipo: 'adicionar_elemento', elemento: { tipo: 'obstaculo', vertices: [[4, -1], [6, -1], [6, 1], [4, 1]] } });
  assert.ok(validacao.validar(d).some((p) => p.codigo === 'V07' && p.elemento === 'parede_0'));
  // V08 (aviso) no caso teto
  v = validacao.validar(exportar.deInstancia(fixture('teto').instancia));
  assert.deepStrictEqual(v.map((p) => [p.codigo, p.nivel, p.elemento]), [['V08', 'aviso', 'teto_auto']]);
  // V09: poste encostado na parede
  d = exportar.deInstancia(fixture('poste').instancia);
  d = documento.aplicar(d, { tipo: 'atualizar_elemento', id: 'poste_2', campos: { centro: [9.85, 2.5] } });
  assert.ok(validacao.validar(d).some((p) => p.codigo === 'V09' && p.elemento === 'poste_2'));
  // V11, V12, V13 + ordenação por código
  d = documento.novoDocumento();
  d = documento.aplicar(d, { tipo: 'adicionar_elemento', elemento: { tipo: 'contorno', vertices: [[0, 0], [4, 0], [4, 4], [0, 4]] } });
  d = documento.aplicar(d, { tipo: 'definir_instancia', campos: { tipos: [{ nome: 'x', fov: 400, alcance: 0, custo: 0 }] } });
  d = documento.aplicar(d, { tipo: 'definir_imagem', imagem: { nome_arquivo: 'a.png', sha256: '', largura_px: 1, altura_px: 1, dados: null, opacidade: 1, visivel: true } });
  v = validacao.validar(d);
  assert.deepStrictEqual(v.map((p) => p.codigo), ['V11', 'V12', 'V12', 'V12', 'V13']);
  const r = validacao.resumo(exportar.deInstancia(fixture('poste').instancia));
  assert.strictEqual(r.n_posicoes, 6);
  assert.strictEqual(r.soma_U_kappa, 11);
  assert.ok(Math.abs(r.area_P - fixture('poste').esperado.area_P) < 1e-12);
});

// ---------------------------------------------------------------------------------------------------- projeto e sha256
test('projeto: serializar/ler e sha256', () => {
  const d = exportar.deInstancia(fixture('corredor').instancia);
  const d2 = exportar.lerProjeto(exportar.serializarProjeto(d));
  assert.deepStrictEqual(d2, d);
  assert.throws(() => exportar.lerProjeto('{"formato":"outro"}'), /editor de plantas/);
  assert.throws(() => exportar.lerProjeto('{"formato":"editor-planta","versao_formato":99}'), /não suportada/);
  assert.strictEqual(exportar.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.strictEqual(exportar.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const crypto = require('node:crypto');
  for (const s of ['ç ã é', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(1000), exportar.serializarProjeto(d)])
    assert.strictEqual(exportar.sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'));
});

// Snap em aresta arredonda a distância ao longo da aresta a 1 mm, mantendo o ponto sobre a aresta
test('snap: aresta quantizada a 1 mm e ponto sobre a fronteira (diagonal incluída)', () => {
  const N = require('../nucleo/documento.js'), S = require('../nucleo/snap.js'), G = require('../nucleo/geometria.js');
  let d = N.novoDocumento();
  d = N.aplicar(d, { tipo: 'adicionar_elemento', elemento: { tipo: 'contorno', vertices: [[0, 0], [10, 0], [3, 7]] } });
  const r1 = S.snap(d, [1.9999994, 0.0003], { raio_m: 0.1, alvos: ['aresta'] });
  assert.deepStrictEqual(r1.ponto, [2, 0]); assert.strictEqual(r1.s, 2);
  const r2 = S.snap(d, [6.5004, 3.5], { raio_m: 0.1, alvos: ['aresta'] });     // aresta diagonal (10,0)->(3,7)
  const u = r2.s - 10;
  assert.strictEqual(Math.round(u * 1000) / 1000, u);
  assert.ok(G.distPontoSegmento(r2.ponto, [10, 0], [3, 7]) < 1e-12);
});
