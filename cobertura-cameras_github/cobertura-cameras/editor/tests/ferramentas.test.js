// Testes da vista e das ferramentas sem navegador: Konva falso, store real (ui/store.js), núcleo real
// onde já implementado e tests/ui/nucleo_mock.js onde ainda em stub. Rodar: node --test "editor/tests/*.test.js"
// Verificam os COMANDOS despachados e a matemática de coordenadas da vista; o desenho é conferido
// visualmente em tests/ui/harness_vista.html.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

// ---- ambiente: Konva falso (registra atributos), Editor global com o núcleo
globalThis.Konva = new Proxy({}, { get: (_, tipo) => class { constructor(a) { this.tipo = tipo; this.attrs = a || {}; this.filhos = []; } add(...n) { this.filhos.push(...n); return this; } } });
globalThis.__MOCK_SILENCIOSO__ = true;
const raiz = path.join(__dirname, '..');
const E = (globalThis.Editor = {});
for (const m of ['tipos', 'geometria', 'fronteira', 'snap', 'espacamento', 'posicoes', 'documento', 'historico', 'validacao', 'exportar']) {
  E[m] = require(path.join(raiz, 'nucleo', `${m}.js`));
}
require('./ui/nucleo_mock.js');
for (const f of ['ui/store.js', 'ui/vista.js', 'ui/ferramentas/registro.js']) require(path.join(raiz, f));
for (const [id] of E.ferramentas.ORDEM) require(path.join(raiz, 'ui', 'ferramentas', `${id}.js`));

// ---- utilitários
const SALA = [[0, 0], [14, 0], [14, 9], [5, 9], [5, 6], [0, 6]];   // forma do mockup_v1
function montar(elementos = [], extra = {}) {
  const doc = { ...E.documento.novoDocumento(), elementos: JSON.parse(JSON.stringify(elementos)), ...extra };
  const store = E.criarStore(doc);
  store.ui({ vista: { zoom: 50, pan: [100, 600] }, camadas: { ...store.estado().camadas, grade: false } });  // s = 50 px/m
  const ctx = E.vista._criarContexto(store);
  const cmds = [], desp = ctx.despachar;
  ctx.despachar = (c) => { cmds.push(c); return desp(c); };
  ctx.dicas = []; ctx.dica = (t) => ctx.dicas.push(t);
  ctx.escolher = async () => 0; ctx.entrada = async () => '10';
  return { store, ctx, cmds };
}
/** evento a partir de um ponto do MUNDO, com o snap padrão da vista */
function ev(ctx, p, extra = {}) {
  const mundo = p.slice();
  const snap = ctx.snap(mundo, extra.alvos ? { alvos: extra.alvos } : undefined);
  return { mundo, bruto: ctx.mundoParaTela(mundo), snap, shift: false, ctrl: false, alt: false, botao: 0, cliques: 1, ...extra };
}
function clicar(f, ctx, p, extra) { const e = ev(ctx, p, extra); f.aoMover(e, ctx); f.aoPressionar(e, ctx); f.aoSoltar(e, ctx); }
function arrastar(f, ctx, a, b, extra = {}) {
  const ea = ev(ctx, a, extra), eb = ev(ctx, b, extra);
  f.aoMover(ea, ctx); f.aoPressionar(ea, ctx); f.aoMover(eb, ctx); f.aoSoltar(eb, ctx);
}
const fer = (id) => { const f = E.ferramentas.obter(id); return f; };
const ativar = (id, ctx) => { const f = fer(id); f.ativar(ctx); return f; };
const espera = () => new Promise((r) => setImmediate(r));
const CONTORNO = { id: 'contorno', tipo: 'contorno', vertices: SALA };

// ---------------------------------------------------------------- vista:
test('vista: mundo↔tela e imagem↔mundo são inversas', () => {
  const m = E.vista._mat, vista = { zoom: 2, pan: [300, 400] }, k = 0.004123;
  const cal = { p1_px: [412, 1388], p2_px: [3807, 1388], distancia_m: 14, m_por_px: 0.004123, origem_px: [412, 1388] };
  for (const p of [[0, 0], [14, 9], [-3.5, 2.25]]) {
    const q = m.mundoParaTela(vista, k, p), r = m.telaParaMundo(vista, k, q);
    assert.ok(Math.abs(r[0] - p[0]) < 1e-12 && Math.abs(r[1] - p[1]) < 1e-12);
    const px = m.mundoParaImagem(cal, p), w = m.imagemParaMundo(cal, px);
    assert.ok(Math.abs(w[0] - p[0]) < 1e-12 && Math.abs(w[1] - p[1]) < 1e-12);
  }
  assert.deepStrictEqual(m.imagemParaMundo(cal, [412, 1388]), [0, 0]);                 // origem
  assert.deepStrictEqual(m.imagemParaMundo(null, [10, 20]), [10, -20]);                // sem calibração: 1 px = 1 m, y ↑
  assert.deepStrictEqual(m.mundoParaTela(vista, k, [0, 1]).map(Math.round), [300, Math.round(400 - 2 / k)]);   // y ↑ no mundo = ↑ na tela
});

test('vista: zoom no cursor mantém o ponto do mundo; enquadrar centraliza a caixa', () => {
  const m = E.vista._mat, v = { zoom: 50, pan: [100, 600] }, q = [432, 217];
  const w0 = m.telaParaMundo(v, 1, q), v2 = m.zoomEm(v, 1, q, 1.7), w1 = m.telaParaMundo(v2, 1, q);
  assert.ok(Math.abs(w0[0] - w1[0]) < 1e-9 && Math.abs(w0[1] - w1[1]) < 1e-9);
  assert.ok(Math.abs(v2.zoom - 85) < 1e-9);
  const e = m.enquadrar({ min: [0, 0], max: [14, 9] }, 966, 778, 0.004123);
  const c = m.mundoParaTela(e, 0.004123, [7, 4.5]);
  assert.ok(Math.abs(c[0] - 483) < 1e-9 && Math.abs(c[1] - 389) < 1e-9);
  assert.strictEqual(m.raioSnapMetros({ zoom: 50, pan: [0, 0] }, 1), 0.2);           // 10 px a 50 px/m
  assert.strictEqual(m.passoGrade(55), 0.5); assert.strictEqual(m.passoGrade(15), 2);
});

test('registro: as 10 ferramentas da ORDEM estão registradas com o atalho do mockup', () => {
  assert.deepStrictEqual(E.ferramentas.lista().map((f) => [f.id, f.atalho]).sort(), E.ferramentas.ORDEM.map((o) => [o[0], o[2]]).sort());
});

// ---------------------------------------------------------------- polígonos
test('contorno: cliques + Enter → adicionar_elemento com vértices quantizados a 1 mm', () => {
  const { ctx, cmds, store } = montar();
  const f = ativar('contorno', ctx);
  for (const p of [[0.00049, 0], [10.0004, 0.0001], [10, 8]]) clicar(f, ctx, p);
  f.aoTeclar('Backspace', ctx); clicar(f, ctx, [10, 7.9996]); clicar(f, ctx, [0, 8]);
  f.aoTeclar('Enter', ctx);
  assert.strictEqual(cmds.length, 1);
  assert.deepStrictEqual(cmds[0], { tipo: 'adicionar_elemento', elemento: { tipo: 'contorno', vertices: [[0, 0], [10, 0], [10, 8], [0, 8]] } });
  assert.deepStrictEqual(store.estado().selecao, ['contorno']);
});

test('contorno: clicar no 1º vértice conclui; Shift = ortogonal; já existente → atualizar_elemento após confirmação', async () => {
  const { ctx, cmds } = montar([CONTORNO]);
  const f = ativar('contorno', ctx);
  clicar(f, ctx, [20, 20]); clicar(f, ctx, [24, 20.3], { shift: true }); clicar(f, ctx, [24, 23]); clicar(f, ctx, [20.05, 20.02]);
  await espera();
  assert.deepStrictEqual(cmds, [{ tipo: 'atualizar_elemento', id: 'contorno', campos: { vertices: [[20, 20], [24, 20], [24, 23]] } }]);
});

test('obstáculo: arrastar desenha retângulo; Esc cancela polígono em construção', () => {
  const { ctx, cmds, store } = montar([CONTORNO]);
  const f = ativar('obstaculo', ctx);
  arrastar(f, ctx, [8.6, 3.1], [9.2, 3.7]);
  assert.deepStrictEqual(cmds[0].elemento, { tipo: 'obstaculo', vertices: [[8.6, 3.1], [9.2, 3.1], [9.2, 3.7], [8.6, 3.7]] });
  assert.deepStrictEqual(store.estado().selecao, ['obst_1']);
  clicar(f, ctx, [1, 1]); clicar(f, ctx, [2, 1]); f.aoTeclar('Escape', ctx); f.aoTeclar('Enter', ctx);
  assert.strictEqual(cmds.length, 1);
});

// ---------------------------------------------------------------- parede
test('parede: dois cliques na mesma fronteira → suporte (sentido mais curto); Alt inverte', () => {
  const { ctx, cmds } = montar([CONTORNO]);
  const f = ativar('parede', ctx);
  clicar(f, ctx, [12, 0.05]); clicar(f, ctx, [14.04, 2]);   // aresta inferior → aresta direita, passando pela quina (14,0)
  const s = cmds[0].elemento.suporte;
  assert.strictEqual(cmds[0].elemento.tipo, 'parede');
  assert.deepStrictEqual({ ...s, s_ini: +s.s_ini.toFixed(9), s_fim: +s.s_fim.toFixed(9) }, { elemento: 'contorno', s_ini: 12, s_fim: 16, sentido: 1, fechada: false });
  assert.deepStrictEqual(cmds[0].elemento.regiao, { U: 2, kappa: 1, espacamento: { modo: 'U' } });
  clicar(f, ctx, [12, 0]); clicar(f, ctx, [14, 2], { alt: true });
  assert.strictEqual(cmds[1].elemento.suporte.sentido, -1);
});

test('parede: clique fora da fronteira é ignorado com dica; 2º ponto em outro elemento é recusado', () => {
  const obst = { id: 'obst_1', tipo: 'obstaculo', vertices: [[8, 3], [9, 3], [9, 4], [8, 4]] };
  const { ctx, cmds } = montar([CONTORNO, obst]);
  const f = ativar('parede', ctx);
  clicar(f, ctx, [3, 3]);
  assert.match(ctx.dicas.at(-1), /clique sobre uma parede/);
  clicar(f, ctx, [8.5, 3]); clicar(f, ctx, [7, 0]);
  assert.match(ctx.dicas.at(-1), /mesma parede/);
  clicar(f, ctx, [8.5, 3]);   // mesmo ponto do 1º clique → anel inteiro
  assert.strictEqual(cmds.length, 1);
  assert.deepStrictEqual(cmds[0].elemento.suporte, { elemento: 'obst_1', s_ini: 0.5, s_fim: 0.5, sentido: 1, fechada: true });
});

// ---------------------------------------------------------------- teto, poste, câmera fixa
test('teto: arraste → retângulo na ordem (xmin,ymin),(xmax,ymin),(xmax,ymax),(xmin,ymax)', () => {
  const { ctx, cmds } = montar([CONTORNO]);
  const f = ativar('teto', ctx);
  arrastar(f, ctx, [11, 2], [6.5, 7.0004]);
  assert.deepStrictEqual(cmds[0].elemento, { tipo: 'teto', retangulo: [[6.5, 2], [11, 2], [11, 7], [6.5, 7]], regiao: { U: 4, kappa: 1, grade: null, espacamento: { modo: 'U' } } });
});

test('poste: arraste define raio (1 mm); clique simples usa 0,15 m; Alt = sem região', () => {
  const { ctx, cmds } = montar([CONTORNO]);
  const f = ativar('poste', ctx);
  arrastar(f, ctx, [3, 3], [3.3001, 3]);
  assert.deepStrictEqual(cmds[0].elemento, { tipo: 'poste', centro: [3, 3], raio: 0.3, regiao: { U: 4, kappa: 1, espacamento: { modo: 'U' } } });
  clicar(f, ctx, [2, 2], { alt: true });
  assert.deepStrictEqual(cmds[1].elemento, { tipo: 'poste', centro: [2, 2], raio: 0.15, regiao: null });
});

test('câmera fixa: ponto exato na aresta, θ pelo arraste, Shift = 15°, tipo padrao, custo null', () => {
  const { ctx, cmds } = montar([CONTORNO]);
  const f = ativar('camera_fixa', ctx);
  arrastar(f, ctx, [14.03, 4.0004], [12, 6]);              // snap na aresta x = 14; abscissa quantizada a 1 mm
  const el = cmds[0].elemento;
  assert.strictEqual(el.ponto[0], 14); assert.strictEqual(el.ponto[1], 4);
  assert.deepStrictEqual({ ...el, ponto: null }, { tipo: 'camera_fixa', ponto: null, camera: 'padrao', theta: 135, custo: null });
  arrastar(f, ctx, [7, 3], [9, 3.9], { shift: true });     // atan2(0.9, 2) = 24,2° → 30° com Shift
  assert.strictEqual(cmds[1].elemento.theta, 30);
  arrastar(f, ctx, [7, 3], [9, 3.9]);
  assert.strictEqual(cmds[2].elemento.theta, 24.2);
});

// ---------------------------------------------------------------- calibrar
test('calibrar: 2 cliques + distância → definir_calibracao com k = d/|p2−p1| e origem no 1º ponto', async () => {
  const { ctx, cmds, store } = montar([], { imagem: { nome_arquivo: 'p.png', sha256: 'x', largura_px: 4000, altura_px: 3000, dados: null, opacidade: 0.55, visivel: true } });
  const f = ativar('calibrar', ctx);
  ctx.entrada = async () => '14,00';
  const w = (px) => E.vista._mat.imagemParaMundo(null, px);   // sem calibração: 1 px = 1 m
  clicar(f, ctx, w([412, 1388])); clicar(f, ctx, w([3807, 1390]), { shift: true });
  await espera(); await espera();
  assert.deepStrictEqual(cmds[0], { tipo: 'definir_calibracao', mover_geometria: false,
    calibracao: { p1_px: [412, 1388], p2_px: [3807, 1388], distancia_m: 14, m_por_px: 14 / 3395, origem_px: [412, 1388] } });
  // Alt+clique move a origem; com geometria, pergunta (escolha 1 = só a imagem)
  store.despachar({ tipo: 'adicionar_elemento', elemento: CONTORNO });
  ctx.escolher = async () => 1;
  const k = 14 / 3395, alvo = E.vista._mat.imagemParaMundo(store.estado().doc.calibracao, [500, 1400]);
  clicar(f, ctx, alvo, { alt: true });
  await espera(); await espera();
  const ult = cmds.at(-1);
  assert.strictEqual(ult.tipo, 'definir_calibracao'); assert.strictEqual(ult.mover_geometria, false);
  assert.deepStrictEqual(ult.calibracao.origem_px, [500, 1400]); assert.strictEqual(ult.calibracao.m_por_px, k);
});

// ---------------------------------------------------------------- selecionar
test('selecionar: clique seleciona por prioridade; vazio limpa; Shift alterna', () => {
  const poste = { id: 'poste_1', tipo: 'poste', centro: [3, 3], raio: 0.3, regiao: null };
  const { ctx, store } = montar([CONTORNO, poste]);
  const f = ativar('selecionar', ctx);
  clicar(f, ctx, [3.1, 3]); assert.deepStrictEqual(store.estado().selecao, ['poste_1']);
  clicar(f, ctx, [7, 0.05], { shift: true }); assert.deepStrictEqual(store.estado().selecao, ['poste_1', 'contorno']);
  clicar(f, ctx, [8, 4]); assert.deepStrictEqual(store.estado().selecao, []);
});

test('selecionar: arrastar vértice → mover_vertice; corpo do teto → translação; alça da câmera → θ', () => {
  const teto = { id: 'teto_1', tipo: 'teto', retangulo: [[6.5, 2], [11, 2], [11, 7], [6.5, 7]], regiao: { U: 9, kappa: 1, grade: null, espacamento: { modo: 'U' } } };
  const fixa = { id: 'fixa_1', tipo: 'camera_fixa', ponto: [1, 1], camera: 'padrao', theta: 0, custo: 0 };
  const { ctx, cmds, store } = montar([CONTORNO, teto, fixa]);
  const f = ativar('selecionar', ctx);
  store.ui({ selecao: ['contorno'] });
  arrastar(f, ctx, [5, 6], [4.5004, 6.2]);
  assert.deepStrictEqual(cmds[0], { tipo: 'mover_vertice', id: 'contorno', indice: 4, ponto: [4.5, 6.2] });
  store.ui({ selecao: [] });
  arrastar(f, ctx, [8, 4], [8.5, 3.75]);
  assert.deepStrictEqual(cmds[1], { tipo: 'atualizar_elemento', id: 'teto_1', campos: { retangulo: [[7, 1.75], [11.5, 1.75], [11.5, 6.75], [7, 6.75]] } });
  store.ui({ selecao: ['fixa_1'] });
  const alca = E.vista.aux.alcas(fixa, store.estado().doc, ctx.escala)[0].ponto;   // 40 px à direita
  arrastar(f, ctx, alca, [1, 2]);
  assert.deepStrictEqual(cmds[2], { tipo: 'atualizar_elemento', id: 'fixa_1', campos: { theta: 90 } });
});

test('selecionar: Delete com paredes apoiadas pede confirmação e remove', async () => {
  const obst = { id: 'obst_1', tipo: 'obstaculo', vertices: [[8, 3], [9, 3], [9, 4], [8, 4]] };
  const par = { id: 'parede_1', tipo: 'parede', suporte: { elemento: 'obst_1', s_ini: 0, s_fim: 0, sentido: 1, fechada: true }, regiao: { U: 4, kappa: 1, espacamento: { modo: 'U' } } };
  const { ctx, cmds, store } = montar([CONTORNO, obst, par]);
  const f = ativar('selecionar', ctx);
  let perguntou = null; ctx.escolher = async (o) => { perguntou = o.titulo; return 0; };
  store.ui({ selecao: ['obst_1'] }); f.aoTeclar('Delete', ctx); await espera();
  assert.match(perguntou, /parede_1/);
  assert.deepStrictEqual(cmds, [{ tipo: 'remover_elemento', id: 'obst_1' }]);
});

test('medir e mover vista não alteram o documento; mover vista desloca pan', () => {
  const { ctx, cmds, store } = montar([CONTORNO]);
  const m = ativar('medir', ctx); clicar(m, ctx, [0, 0]); clicar(m, ctx, [3, 4]);
  assert.match(ctx.dicas.at(-1), /d = 5,000 m/);
  const v = ativar('mover_vista', ctx);
  const e1 = ev(ctx, [0, 0]); v.aoPressionar(e1, ctx);
  v.aoMover({ ...e1, bruto: [e1.bruto[0] + 30, e1.bruto[1] - 10] }, ctx); v.aoSoltar(e1, ctx);
  assert.deepStrictEqual(store.estado().vista.pan, [130, 590]);
  assert.strictEqual(cmds.length, 0);
});

test('fantasmas: todas as ferramentas desenham sem erro durante a ação', () => {
  const { ctx } = montar([CONTORNO]);
  for (const [id] of E.ferramentas.ORDEM) {
    const f = ativar(id, ctx), a = ev(ctx, [14, 2]), b = ev(ctx, [12, 0]);
    f.aoMover(a, ctx); f.aoPressionar(a, ctx); f.aoMover(b, ctx);
    assert.ok(Array.isArray(f.desenharFantasma(ctx)), id);
    f.aoTeclar('Escape', ctx); f.desativar(ctx);
  }
});
