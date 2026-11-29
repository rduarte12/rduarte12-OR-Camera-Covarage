// Teste ponta a ponta editor ↔ solver (Chrome + playwright-core), com o servidor local já rodando.
// Uso: python scripts/servidor_editor.py --sem-navegador &
//      NODE_PATH=/tmp/pw/node_modules node editor/tests/e2e/e2e_solver.js <instancia.json> /tmp/saida [url] [chrome]
// <instancia.json>: p. ex. a planta desenhada por e2e_editor.js (/tmp/saida/planta.json).
// Fluxo: abrir o editor pelo servidor → importar a instância → "▶ Calcular fronteira" → ▶ Calcular → esperar o
// resultado → conferir tabela, figuras e SHA-256. Também confere a mensagem de file:// (sem servidor).
const { chromium } = require('playwright-core');
const fs = require('fs');
const crypto = require('crypto');
const [INST, SAIDA, URL = 'http://127.0.0.1:8765/', CHROME = '/usr/bin/google-chrome'] = process.argv.slice(2);
const falhar = (m) => { console.error('FALHA:', m); process.exit(1); };
(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
  const erros = [];
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') erros.push(m.text()); });

  // 1. file:// → instrução para abrir pelo servidor
  await page.goto('file://' + __dirname + '/../../index.html');
  await page.waitForFunction(() => window.Editor && Editor.store);
  await page.click('#btn-calcular-fronteira');
  await page.waitForSelector('#dialogo-solver-corpo pre');
  const txt = await page.textContent('#dialogo-solver-corpo');
  if (!txt.includes('servidor_editor.py')) falhar('sem instrução em file://');
  console.log('file:// ok');

  // 2. pelo servidor: importar, calcular, ver resultado
  await page.goto(URL);
  await page.waitForFunction(() => window.Editor && Editor.store);
  await page.setInputFiles('#entrada-instancia', INST);
  await page.waitForFunction(() => Editor.store.estado().doc.elementos.length > 0);
  await page.keyboard.press('Control+Enter');                       // atalho = botão
  await page.waitForSelector('#dialogo-solver-corpo button.pri:has-text("Calcular")');
  await page.selectOption('#dialogo-solver-corpo select', 'completa');
  const t0 = Date.now();
  await page.click('#dialogo-solver-corpo button.pri:has-text("Calcular")');
  await page.waitForSelector('#dialogo-solver-corpo .solver-girando', { timeout: 10000 });
  await page.screenshot({ path: SAIDA + '/solver_rodando.png' });
  await page.waitForSelector('#dialogo-solver-corpo .solver-ok, #dialogo-solver-corpo .solver-erro', { timeout: 600000 });
  if (await page.$('#dialogo-solver-corpo .solver-erro')) falhar(await page.textContent('#dialogo-solver-corpo'));
  await page.waitForFunction(() => [...document.querySelectorAll('#dialogo-solver-corpo img')].every((i) => i.complete && i.naturalWidth > 0));
  const est = await page.evaluate(async () => (await (await fetch('/api/estado')).json()).trabalho);
  const linhas = await page.$$eval('#dialogo-solver-corpo .solver-tabela.pontos tbody tr', (r) => r.length);
  const imgs = await page.$$eval('#dialogo-solver-corpo img', (r) => r.map((i) => i.alt));
  await page.screenshot({ path: SAIDA + '/solver_resultado.png', fullPage: true });
  await page.locator('#dialogo-solver').screenshot({ path: SAIDA + '/solver_dialogo.png' });

  // 3. conferências
  const shaEditor = await page.evaluate(() => Editor.exportar.sha256(Editor.exportar.serializarInstancia(Editor.exportar.paraInstancia(Editor.store.estado().doc))));
  const shaDisco = crypto.createHash('sha256').update(fs.readFileSync(__dirname + '/../../../' + est.instancia)).digest('hex');
  const shaExport = crypto.createHash('sha256').update(fs.readFileSync(INST)).digest('hex');
  console.log(JSON.stringify({ estado: est.estado, duracao_s: est.duracao_s, parede_s: (Date.now() - t0) / 1000, comando: est.comando,
    pasta: est.resultado.pasta, pontos: est.resultado.pontos.length, linhas_tabela: linhas, imagens: imgs,
    sha_editor: shaEditor.slice(0, 16), sha_disco: shaDisco.slice(0, 16), sha_export: shaExport.slice(0, 16) }, null, 1));
  if (est.estado !== 'concluido') falhar('estado ' + est.estado);
  if (linhas !== est.resultado.pontos.length || linhas === 0) falhar('tabela');
  if (!imgs.includes('fronteira de Pareto')) falhar('sem fronteira.png');
  if (!(shaEditor === shaDisco && shaDisco === est.sha256_instancia && shaDisco === shaExport)) falhar('SHA-256 divergente');
  if (erros.length) falhar('erros no console: ' + erros.join(' | '));
  await browser.close();
  console.log('OK');
})().catch((e) => falhar(e.stack));
