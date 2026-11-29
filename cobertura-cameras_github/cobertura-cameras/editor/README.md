# Editor de plantas (cobertura de câmeras)

Gera o JSON de instância do solver (`src/cobertura/instancia.py`) a partir da foto de uma planta baixa.

## Usar
- **Com o solver** (recomendado): na raiz do repositório, com o venv ativo, `python scripts/servidor_editor.py`.
  Abre `http://127.0.0.1:8765/` no navegador; o botão **▶ Calcular fronteira** (Ctrl+Enter) roda o solver e mostra
  fronteira, tabela e mapas no próprio editor. Opções: `--porta N`, `--sem-navegador`.
- **Só desenhar**: abrir `editor/index.html` no Chrome ou Firefox (funciona em `file://`, sem instalação nem internet).
  Aí o botão "Calcular fronteira" só mostra como subir o servidor; o fluxo manual continua sendo
  exportar o JSON e rodar `python scripts/rodar_fronteira.py --instancia <arquivo>.json`.

### Integração com o solver (`ui/solver.js` ↔ `scripts/servidor_editor.py`)
| Passo | Onde | Rastreio |
|---|---|---|
| Gera o mesmo texto de "Exportar JSON do solver" e o SHA-256 (UTF-8) | `ui/solver.js` | SHA-256 enviado junto |
| Confere o SHA-256, grava os bytes em `resultados/editor/instancias/<sha[:12]>/<nome>.json` | servidor | recusa se divergir |
| Roda `python scripts/rodar_fronteira.py --instancia … --saida resultados/editor` + opções da lista branca (`--modo`, `--processos`, `--limite-tempo`) | servidor (subprocesso) | comando no diálogo e em `trabalho_editor.json` |
| Log ao vivo (polling de `/api/estado`, 1 s), cancelar (mata o grupo de processos) | ambos | `resultados/editor/logs/<id>.log` |
| Mostra `fronteira.png`, tabela do `fronteira.csv`, `mapa_*.png`, links para todos os arquivos | `ui/solver.js` | pasta `resultados/editor/<nome>/<data>_<hash>/` |

Rotas: `GET /api/estado`, `POST /api/fronteira {instancia_texto, sha256, opcoes}`, `POST /api/cancelar`; estáticos só
de `editor/` e `resultados/editor/`. Segurança: escuta em 127.0.0.1, confere o `Host` e exige `Content-Type: application/json`
nos POST (bloqueia pedidos de outras páginas). Um cálculo por vez (409 se ocupado).

## Desenvolver
- Sem build. Konva 10.11.0 copiado em `vendor/` (SHA-256 em `vendor/VERSOES.md`).
- Testes do núcleo (Node >= 20): `node --test "editor/tests/*.test.js"` (a partir da raiz do repositório).
- Fixtures douradas (posições do solver): `python scripts/gerar_fixtures_editor.py`.
- Validar uma instância exportada com o solver: `python scripts/validar_instancia.py arquivo.json`;
  ida e volta: `python scripts/validar_instancia.py --comparar original.json exportado.json`.

## Teste ponta a ponta (opcional, exige Chrome)
```
npm i --prefix /tmp/pw playwright-core@1
NODE_PATH=/tmp/pw/node_modules node editor/tests/e2e/e2e_editor.js "$PWD/editor" /tmp/saida
```
Desenha uma planta com mouse e teclado reais, exporta, salva, reabre e reimporta. Passa se as 3 exportações forem idênticas e não houver erro no console.

Editor ↔ solver (com o servidor rodando; usa a planta exportada pelo teste anterior):
```
python scripts/servidor_editor.py --sem-navegador &
NODE_PATH=/tmp/pw/node_modules node editor/tests/e2e/e2e_solver.js /tmp/saida/planta.json /tmp/saida
```
Confere a mensagem em `file://`, importa a planta, calcula (modo exato) pelo botão e passa se o resultado chegar ao
diálogo (tabela = `fronteira.csv`, figuras carregadas), se os SHA-256 do editor, do arquivo gravado e da exportação
coincidirem e se não houver erro no console.

Tela de resultados (qualquer instância do solver, servidor rodando):
```
NODE_PATH=/tmp/pw/node_modules node editor/tests/e2e/e2e_resultados.js instancias/sala.json /tmp/saida
```
Calcula (modo exato) e passa se houver o botão "cobertura ≥ 99% da máxima", se o mapa do ponto padrão e de um ponto
escolhido na lista carregarem, se as câmeras aparecerem pelo nome cadastrado do tipo com soma = nº de câmeras do
ponto, se cada instalação expandida tiver ponto e ângulo e se não houver erro no console.
