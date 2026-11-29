// Teste ponta a ponta da tela de resultados: destaque de cobertura quase total, lista de pontos do degrau
// com mapa por ponto e câmeras por tipo (nome, quantidade, ponto e ângulo). Servidor local já rodando.
// Uso: python scripts/servidor_editor.py --sem-navegador &
//      NODE_PATH=/tmp/pw/node_modules node editor/tests/e2e/e2e_resultados.js instancias/sala.json /tmp/saida [url] [chrome]
const { chromium } = require('playwright-core');
const [INST, SAIDA, URL = 'http://127.0.0.1:8765/', CHROME = '/usr/bin/google-chrome'] = process.argv.slice(2);
const falhar = (m) => { console.error('FALHA:', m); process.exit(1); };
const C = '#dialogo-solver-corpo';
(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
  const erros = [];
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') erros.push(m.text()); });
  await page.goto(URL);
  await page.waitForFunction(() => window.Editor && Editor.store);
  await page.setInputFiles('#entrada-instancia', INST);
  await page.waitForFunction(() => Editor.store.estado().doc.elementos.length > 0);
  await page.keyboard.press('Control+Enter');
  const btnCalc = `${C} button.pri:has-text("Calcular")`;
  await page.waitForSelector(`${btnCalc}, ${C} .solver-ok`);
  if (!(await page.$(btnCalc))) await page.click(`${C} button.pri:has-text("Novo cálculo")`);   // resultado anterior aberto
  await page.selectOption(`${C} select`, 'exato');
  await page.click(btnCalc);
  await page.waitForSelector(`${C} .solver-ok, ${C} .solver-erro`, { timeout: 900000 });
  if (await page.$(`${C} .solver-erro`)) falhar(await page.textContent(C));
  const est = await page.evaluate(async () => (await (await fetch('/api/estado')).json()).trabalho.resultado);

  // 1. destaque de cobertura quase total (botão + resumo)
  const botoes = await page.$$eval(`${C} .solver-dest`, (b) => b.map((x) => x.innerText.replace(/\s+/g, ' ')));
  if (!botoes.some((b) => b.includes('cobertura ≥ 99% da máxima'))) falhar('sem botão de cobertura ≥ 99%: ' + botoes);
  if (!est.destaques.cobertura_alfa) falhar('sem destaques.cobertura_alfa');

  // 2. mapa do ponto padrão, depois outro ponto (não destacado) escolhido na lista
  const esperaMapa = async (it) => {
    await page.waitForSelector(`${C} .solver-detalhe img[alt="mapa do ponto ${it}"]`, { timeout: 120000 });
    await page.waitForFunction(() => [...document.querySelectorAll('#solver-detalhe img')].every((i) => i.complete && i.naturalWidth > 0));
  };
  await esperaMapa(est.destaques.balanceada.iteracao);
  const outro = est.pontos.find((p) => !p.destaque && Number(p.n_cameras) > 1) || est.pontos.find((p) => !p.destaque);
  await page.selectOption('#solver-lista-pontos', String(outro.iteracao));
  await esperaMapa(outro.iteracao);
  const titulo = await page.textContent(`${C} .solver-detalhe h4`);
  if (!titulo.startsWith(`Ponto ${outro.iteracao}:`)) falhar('título do detalhe: ' + titulo);

  // 3. câmeras por tipo: nomes cadastrados, contagem = n_cameras, expandir mostra ponto e ângulo
  const tipos = await page.$$eval(`${C} .solver-tipo > summary`, (s) => s.map((x) => x.innerText.replace(/\s+/g, ' ')));
  const nomes = JSON.parse(require('fs').readFileSync(INST, 'utf8')).tipos.map((t) => t.nome);
  if (tipos.some((s) => /Tipo \d/.test(s))) falhar('ainda mostra "Tipo k": ' + tipos);
  const soma = tipos.filter((s) => !s.startsWith('Câmeras fixas')).reduce((a, s) => a + Number(/— (\d+) câmera/.exec(s)[1]), 0);
  if (soma !== Number(outro.n_cameras)) falhar(`soma por tipo ${soma} ≠ n_cameras ${outro.n_cameras}`);
  if (!tipos.every((s) => s.startsWith('Câmeras fixas') || nomes.some((n) => s.startsWith(n)))) falhar('nome de tipo desconhecido: ' + tipos);
  await page.click(`${C} .solver-tipo > summary >> nth=0`);
  const linhas = await page.$$eval(`${C} .solver-tipo[open] tbody tr`, (r) => r.map((x) => [...x.cells].map((c) => c.innerText)));
  if (!linhas.length || !linhas.every((l) => /^\(.+; .+\)/.test(l[1]) && /°$/.test(l[3]))) falhar('linhas sem ponto/ângulo: ' + JSON.stringify(linhas));
  await page.locator('#solver-detalhe').scrollIntoViewIfNeeded();
  await page.locator('#solver-detalhe').screenshot({ path: SAIDA + '/resultado_detalhe.png' });
  await page.locator('#dialogo-solver').screenshot({ path: SAIDA + '/resultado_dialogo.png' });
  await page.screenshot({ path: SAIDA + '/resultado_pagina.png', fullPage: true });
  console.log(JSON.stringify({ pasta: est.pasta, destaques: est.destaques, botoes, ponto: outro.iteracao, tipos, linhas }, null, 1));
  if (erros.length) falhar('erros no console: ' + erros.join(' | '));
  await browser.close();
  console.log('OK');
})().catch((e) => falhar(e.stack || e));
