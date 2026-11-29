// Teste ponta a ponta do editor com mouse/teclado reais (Chrome + playwright-core).
// Uso: npm i --prefix /tmp/pw playwright-core@1 && NODE_PATH=/tmp/pw/node_modules node editor/tests/e2e/e2e_editor.js "$PWD/editor" /tmp/saida [caminho do chrome]
// Fluxo: imagem → calibrar (cota 14 m) → contorno, pilar, poste, 3 paredes com snap, teto, câmera fixa → painel (a cada X m, κ)
// → exportar → salvar projeto → reabrir e reexportar → importar instância e reexportar. As 3 exportações devem ser idênticas.
const { chromium } = require('playwright-core');
const fs = require('fs');
const EDITOR = process.argv[2], SAIDA = process.argv[3];
(async () => {
  const browser = await chromium.launch({ executablePath: process.argv[4] || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  const erros = [];
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') erros.push(m.type() + ': ' + m.text()); });
  await page.goto('file://' + EDITOR + '/index.html');
  await page.waitForFunction(() => window.Editor && Editor.store);
  const tela = async (px) => page.evaluate((p) => { const c = document.querySelector('#canvas canvas').getBoundingClientRect();
    const t = Editor.vista.mundoParaTela(Editor.vista.imagemParaMundo(p)); return [t[0] + c.left, t[1] + c.top]; }, px);
  const telaM = async (m) => page.evaluate((p) => { const c = document.querySelector('#canvas canvas').getBoundingClientRect();
    const t = Editor.vista.mundoParaTela(p); return [t[0] + c.left, t[1] + c.top]; }, m);
  const clicar = async (p) => { await page.mouse.click(p[0], p[1]); await page.waitForTimeout(40); };
  const arrastar = async (a, b) => { await page.mouse.move(a[0], a[1]); await page.mouse.down(); await page.mouse.move((a[0]+b[0])/2, (a[1]+b[1])/2, { steps: 4 });
    await page.mouse.move(b[0], b[1], { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(60); };
  const tecla = async (k) => { await page.keyboard.press(k); await page.waitForTimeout(40); };
  const ferramenta = async (id) => { await page.click('#ferr-' + id); await page.waitForTimeout(40); };

  // 1. imagem
  await page.setInputFiles('#entrada-imagem', __dirname + '/planta_teste.png');
  await page.waitForFunction(() => Editor.store.estado().doc.imagem);
  // 2. calibração: cota de 14 m entre px (100,650) e (800,650)
  await ferramenta('calibrar');
  await clicar(await tela([100, 650])); await clicar(await tela([800, 650]));
  await page.waitForSelector('#canvas input'); await page.fill('#canvas input', '14'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => Editor.store.estado().doc.calibracao);
  await page.evaluate(() => Editor.vista.enquadrar()); await page.waitForTimeout(100);
  // 3. contorno (cliques 3 px fora do canto para exercitar o snap/quantização)
  await ferramenta('contorno');
  for (const p of [[100, 600], [800, 600], [800, 150], [350, 150], [350, 300], [100, 300]]) await clicar(await tela(p));
  await tecla('Enter');
  // 4. obstáculo (pilar) e poste
  await ferramenta('obstaculo');
  for (const p of [[580, 340], [610, 340], [610, 370], [580, 370]]) await clicar(await tela(p));
  await tecla('Enter');
  await ferramenta('poste');
  await arrastar(await tela([250, 450]), await tela([265, 450]));
  // 5. paredes com snap: cliques 2 px fora da aresta
  await ferramenta('parede');
  await clicar(await tela([100, 602])); await clicar(await tela([200, 602]));          // canto SO, 2 m
  await clicar(await tela([700, 602])); await clicar(await tela([802, 500]));          // atravessa a quina SE
  await clicar(await tela([800, 152])); await clicar(await tela([350, 152]));          // parede norte inteira
  await clicar(await tela([500, 500]));                                                // fora: deve ser ignorado
  // 6. teto
  await ferramenta('teto');
  await arrastar(await tela([425, 475]), await tela([675, 225]));
  // 7. câmera fixa na quina NO da sala menor, apontando para SE
  await ferramenta('camera_fixa');
  await arrastar(await tela([100, 300]), await tela([160, 360]));
  await tecla('Escape');
  const doc = await page.evaluate(() => Editor.store.estado().doc);
  fs.writeFileSync(SAIDA + '/doc_desenhado.json', JSON.stringify(doc, null, 1));
  console.log('elementos:', doc.elementos.map((e) => e.id + ':' + e.tipo).join(' '));
  console.log('validacao:', JSON.stringify(await page.evaluate(() => Editor.store.estado().validacao)));
  console.log('erros console:', erros);
  await page.screenshot({ path: SAIDA + '/e2e_1.png' });

  // 8. propriedades pelo painel
  const sel = async (id) => { await page.click(`#painel-elementos .item[data-id="${id}"]`); await page.waitForTimeout(60); };
  const campo = async (chave, valor) => { const s = `#painel-propriedades input[data-chave="${chave}"]`;
    await page.fill(s, valor); await page.press(s, 'Enter'); await page.waitForTimeout(60); };
  await sel('parede_3'); await page.click('#painel-propriedades .seg button:has-text("a cada X m")'); await page.waitForTimeout(60);
  const chaves = await page.$$eval('#painel-propriedades input[data-chave]', (l) => l.map((i) => i.dataset.chave));
  console.log('chaves com X:', chaves.join(','));
  const chX = chaves.find((c) => /^x|dist|valor|espac/i.test(c));
  await campo(chX, '3');
  await sel('parede_2'); await campo('kappa', '2');
  await sel('teto_1'); await page.click('#painel-propriedades .seg button:has-text("a cada X m")'); await page.waitForTimeout(60); await campo(chX, '2,5');
  const regs = await page.evaluate(() => Editor.store.estado().doc.elementos.filter((e) => e.regiao).map((e) => [e.id, e.regiao.U, e.regiao.kappa, e.regiao.grade || null]));
  console.log('regioes:', JSON.stringify(regs));
  await page.screenshot({ path: SAIDA + '/e2e_2.png' });
  // 9. exportar, salvar projeto
  const baixar = async (botao, nome) => { const [dl] = await Promise.all([page.waitForEvent('download'), page.click(botao)]);
    await page.waitForTimeout(100);
    if (await page.$('#dialogo:not([hidden]) button')) { console.log('dialogo:', (await page.$eval('#dialogo', (e) => e.innerText)).replace(/\s+/g, ' ').slice(0, 200)); }
    await dl.saveAs(SAIDA + '/' + nome); return nome; };
  await baixar('#btn-exportar-instancia', 'planta.json');
  await page.setChecked('#opcao-embutir-imagem', true).catch(() => {});
  await baixar('#btn-salvar-projeto', 'planta.editor.json');
  // 10. reabrir projeto em página nova e reexportar
  await page.reload(); await page.waitForFunction(() => window.Editor && Editor.store);
  await page.setInputFiles('#entrada-projeto', SAIDA + '/planta.editor.json');
  await page.waitForFunction(() => Editor.store.estado().doc.elementos.length > 0);
  await baixar('#btn-exportar-instancia', 'planta_reaberto.json');
  // 11. importar a instância exportada e reexportar
  await page.reload(); await page.waitForFunction(() => window.Editor && Editor.store);
  await page.setInputFiles('#entrada-instancia', SAIDA + '/planta.json');
  await page.waitForFunction(() => Editor.store.estado().doc.elementos.length > 0);
  await baixar('#btn-exportar-instancia', 'planta_reimportado.json');
  await page.screenshot({ path: SAIDA + '/e2e_3.png' });
  console.log('erros console (fim):', erros);
  const h = (n) => require('crypto').createHash('sha256').update(fs.readFileSync(SAIDA + '/' + n)).digest('hex');
  const hs = ['planta.json', 'planta_reaberto.json', 'planta_reimportado.json'].map(h);
  console.log('sha256 das 3 exportações:', hs.map((x) => x.slice(0, 16)).join(' '));
  if (erros.length || new Set(hs).size !== 1) { console.error('FALHOU'); process.exitCode = 1; } else console.log('OK');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
