# Cobertura de uma planta 2D por câmeras: custo versus cobertura

Projeto final da disciplina de Pesquisa Operacional.

Autores: Rafael Duarte, Pedro Kemp e Nicolas Scorza.

## O que o projeto faz

Dada a planta baixa de um ambiente (sala, corredor, trecho de rua), o projeto decide onde instalar
câmeras, de que tipo e para onde cada uma aponta. Há dois objetivos em conflito, cobrir a maior área e
gastar o mínimo, então o resultado é a fronteira de Pareto: para cada orçamento, a maior cobertura
possível. Sobre ela o programa destaca quatro soluções. O problema é um programa linear inteiro de
cobertura máxima com orçamento, resolvido pelo GLPK a partir de Python. Um editor no navegador permite
desenhar a planta e disparar o cálculo.

## Instalação

Requer Python 3.11 ou mais recente e um navegador atual. No Windows (PowerShell), na pasta do projeto:

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.lock
pip install -e .
```

No Linux ou macOS, troque a segunda linha por `source .venv/bin/activate`. O `requirements.lock` fixa as
versões usadas nos experimentos. O pacote `swiglpk` já traz o GLPK; para conferir:
`python -c "import swiglpk; print(swiglpk.glp_version())"`.

## Como usar

**Editor.** Rode `python scripts/servidor_editor.py` e o navegador abre em `http://127.0.0.1:8765/`.
Desenhe a planta (ou importe uma de `instancias/`), clique em "Calcular fronteira" e escolha o modo. Ao
final aparecem o gráfico da fronteira, as soluções destacadas e, para cada ponto, o mapa e a lista de
câmeras. O servidor só aceita conexões do próprio computador e roda um cálculo por vez. Aberto direto
por `editor/index.html`, sem servidor, o editor só desenha e exporta o JSON da planta.

**Linha de comando.**

```bash
python scripts/rodar_fronteira.py --instancia instancias/sala.json
python scripts/rodar_fronteira.py --instancia instancias/rua.json --modo balanceada --processos 3
```

| Opção | Padrão | O que faz |
|---|---|---|
| `--instancia ARQUIVO` | | planta a resolver (JSON); `--brinquedo` roda um exemplo de 6 quadrados conferido à mão |
| `--modo` | `exato` | `exato`, `balanceada` ou `grade` |
| `--processos N` | sequencial | no modo `balanceada`, resolve N orçamentos ao mesmo tempo |
| `--limite-tempo S` | 600 | limite, em segundos, de cada problema enviado ao solver |
| `--alfa-c A` | 0.99 | fração da cobertura máxima que define a cobertura quase total |
| `--n-grade N` | 20 | no modo `grade`, quantos orçamentos testar |
| `--saida PASTA` | `resultados/` | onde gravar os resultados |

Para o mapa de um ponto de uma fronteira já calculada:
`python scripts/gerar_mapa.py --pasta <pasta do resultado> --iteracao <número do ponto>`.

## O modelo

A planta é um polígono com paredes e obstáculos opacos, dividido em quadrados de lado h (0,25 m na sala
e no corredor, 1 m na rua). O usuário marca as regiões onde cabem câmeras (paredes, faces de pilares,
postes, retângulos de teto), cada uma com um número de posições candidatas distribuídas uniformemente e
um máximo de câmeras por posição, e informa um catálogo de tipos (ângulo de visão, alcance, custo).
Câmeras fixas, já instaladas, entram como cobertura e custo dados.

Uma configuração é uma posição, um tipo e uma direção (de 15 em 15 graus). Para cada configuração,
isoladamente, o programa calcula quais quadrados ela vê por inteiro: o setor de visão intersectado com a
região visível da posição. A tabela resultante passa por reduções que não mudam a resposta: saem as
configurações que não veem nenhum quadrado, os quadrados que ninguém vê (a área deles continua no
total) e os já cobertos por câmeras fixas, e quadrados vistos exatamente pelas mesmas configurações são
juntados num só.

Notação: x_j = 1 se a configuração j é instalada; y_g = 1 se o quadrado g está coberto; a_gj = 1 se j vê
g inteiro; w_g é a área do quadrado g e W a área livre total; c_j é o custo de j; kappa_l é o máximo de
câmeras na posição l; B é o orçamento.

```
P(B):     maximizar  (1/W) * soma_g w_g * y_g
          sujeito a  y_g <= soma_j a_gj * x_j               para todo quadrado g
                     soma_{j na posição l} x_j <= kappa_l    para toda posição l
                     soma_j c_j * x_j <= B
                     x_j em {0, 1},  0 <= y_g <= 1

Q(f, B):  minimizar  soma_j c_j * x_j
          sujeito a  as restrições de P(B)
                     (1/W) * soma_g w_g * y_g >= f - 0,000001
```

P(B) dá a maior cobertura com orçamento B. Uma área vista por duas câmeras conta uma vez, e y não
precisa ser inteira, porque no ótimo já vale 0 ou 1. Como P(B) só olha a cobertura, sua solução pode ter
câmeras sobrando; Q(f, B) acha a mais barata que mantém a cobertura f. Com câmeras fixas, a cobertura e
o custo delas entram como constantes e B é o orçamento total.

Os dois problemas são resolvidos pelo GLPK. Primeiro o presolve simplifica o modelo (remove restrições
redundantes, fixa variáveis dedutíveis, aperta limites); depois o branch-and-bound resolve, em cada nó,
a relaxação linear pelo simplex e usa esse valor para descartar ramos. A busca termina ao provar o
ótimo, com tolerância de 0,0001% (sala, corredor) ou 0,1% (rua), ou no limite de tempo. Esses parâmetros
ficam em `configs/solver.yaml`.

## Termos e soluções destacadas

- `z(B)`: valor ótimo de P(B), a maior cobertura possível com orçamento B. Nunca diminui quando B
  aumenta.
- `F`: cobertura máxima possível, z(inf).
- `(c0, f0)`: ponto base, a instalação sem câmeras novas (só as fixas; (0, 0) sem fixas).
- `dc`: máximo divisor comum dos custos das câmeras. Todo custo possível é múltiplo de dc.
- `K_min`: custo da câmera mais barata.

O programa destaca quatro soluções:

1. **Maior cobertura**: cobertura F; entre as empatadas, a mais barata.
2. **Menor orçamento**: a mais barata que cobre alguma coisa; entre as empatadas, a de maior cobertura.
3. **Cobertura quase total** `(Ca, fa)`: a mais barata com cobertura de pelo menos 0,99 * F (`--alfa-c`).
   Os últimos pontos percentuais costumam custar caro, e esta solução mostra quanto se economiza
   abrindo mão deles.
4. **Balanceada**: o ponto da fronteira de maior nota

   ```
   g(c, f) = (f - f0) / (fa - f0) - (c - c0) / (Ca - c0)
   ```

   em que c e f são o custo e a cobertura do ponto. O primeiro termo é a fração do ganho de cobertura,
   entre o ponto base e a cobertura quase total, que o ponto já obteve; o segundo, a fração do gasto que
   ele já consumiu. A balanceada é onde cada real a mais passa a render menos cobertura que a média do
   caminho. Se nenhum ponto tem nota positiva, não há balanceada.

A nota g é a curva de diferença do critério de Kneedle (Satopää et al., 2011) para achar o joelho de uma
curva. Há duas adaptações deste projeto: a reta termina na cobertura quase total, e não na máxima, para
que a cauda cara não desloque a escala; e começa nas câmeras fixas, quando existem. Com `--alfa-c 1`
volta-se ao critério original.

## Algoritmos

Os três modos usam P(B) e Q e o método epsilon-restrito: o orçamento vira uma restrição e cada P(B)
resolvido dá um ponto da curva. Os modos diferem nos orçamentos testados.

### Modo exato

Produz a fronteira completa, descendo o orçamento de ponto em ponto:

```
B = inf
repetir:
    f = z(B)                              # resolve P(B)
    se f <= f0: parar
    x = Q(f, B)                           # a solução mais barata com cobertura f
    gravar o ponto (custo de x, cobertura de x)
    B = custo de x - dc                   # o próximo ponto custa pelo menos dc a menos
    se B < c0 + K_min: parar              # não cabe nem a câmera mais barata
gravar o ponto base
```

Como não existe custo entre B e o custo de x, nenhum ponto fica de fora. São um P e um Q por ponto da
fronteira. Os destaques são calculados sobre a fronteira completa.

### Modo balanceada

Procura só a solução balanceada, sem calcular a fronteira inteira.

**Fase 1: pontos de partida, todos com Q**, para que os destaques saiam com custo mínimo:

```
maior      = Q(F, inf), com F = z(inf)                   # maior cobertura
quase      = Q(0,99 * F) sem orçamento, depois P(Ca)     # cobertura quase total (Ca, fa)
menor      = Q(z(c0 + K_min), c0 + K_min)                 # menor orçamento
```

Esses pontos e o ponto base dividem a faixa de orçamentos em intervalos [a, b] com z(a) e z(b)
conhecidos.

**Fase 2: bissecção com poda.** O objetivo é descartar um intervalo sem resolver nada dentro dele.
Qualquer solução ainda não vista dentro de [a, b]:

- custa pelo menos a + dc, porque uma solução que custa até a cobre no máximo z(a), já conhecido;
- cobre no máximo z(b), porque gasta no máximo b e z não diminui com o orçamento.

Como g cresce com a cobertura e diminui com o custo, nenhuma solução do intervalo passa do teto

```
teto(a, b) = g(a + dc, z(b))
```

que é a nota de um ponto imaginário com o menor custo e a maior cobertura possíveis ao mesmo tempo. Se o
teto de um intervalo não supera a melhor nota já encontrada, o intervalo é descartado sem resolver
nenhum P(B):

```
repetir:
    descartar os intervalos vazios: z(a) = z(b) ou b - a <= dc
    se o maior teto <= melhor nota encontrada: parar
    escolher o intervalo [a, b] de maior teto
    m = meio do intervalo, arredondado para múltiplo de dc
    resolver P(m), sem Q: cobertura z(m), com uma solução de custo c <= m
    trocar [a, b] por [a, c] e [m, b]           # entre c e m não há cobertura nova
gravar os pontos visitados e o ponto base
```

Se todo P(B) termina no ótimo, a balanceada é a mesma do modo exato: um intervalo só sai quando se prova
que não tem nota maior, e isso vale mesmo quando P(m) devolve uma solução mais cara que o mínimo, porque
o trecho [a, c] continua sendo examinado. Os outros três destaques também coincidem, porque passam pelo
Q na fase 1. Os demais pontos gravados não passam pelo Q: a cobertura é a máxima para o orçamento
testado, mas o custo pode ficar acima do mínimo (`status_Q` = `nao_resolvido` no CSV), e o arquivo
registra que não é a fronteira completa. A balanceada não é sempre mais rápida que o exato: ganha quando
a fronteira tem muitos pontos longe da solução, que a poda descarta em bloco. `--processos N` resolve N
orçamentos da fase 2 ao mesmo tempo, com o mesmo resultado para qualquer N.

### Modo grade

Testa `--n-grade` orçamentos igualmente espaçados entre o ponto base e o custo da cobertura máxima, com
P e Q em cada um. Dá uma visão rápida da curva, mas pode pular pontos.

## O que cada execução grava

Cada execução cria `resultados/<planta>/<data e hora>_<código dos dados>/` (ou `resultados/editor/...`)
com:

- `fronteira.csv`: uma linha por ponto (custo, cobertura, área efetivamente vista, número de câmeras,
  situação e tempo de cada problema, destaque);
- `solucoes.json`: as câmeras de cada ponto (tipo, posição, região, ângulo);
- `meta.json`: versões, hardware, parâmetros e o código dos dados, para reproduzir a execução;
- `fronteira.png`, `tempos.png` e os mapas dos destaques.

A cobertura oficial conta só quadrados vistos por inteiro; a área efetivamente vista, calculada com a
geometria exata, é sempre maior ou igual. O pré-processamento de cada planta fica em `cache/`.

## Formato da planta

A planta é um JSON, gerado pelo editor ou escrito à mão, com: `contorno` (polígono externo),
`obstaculos` (polígonos ou `{"circulo": [x, y, r]}`), `regioes` (cada uma com `id`, uma geometria
`polilinha`, `circulo` ou `retangulo`, `U` posições candidatas e `kappa` câmeras por posição, padrão
1), `tipos` (`nome`, `fov`, `alcance`, `custo`), `discretizacao` (`h`, `delta_theta`) e, opcionalmente,
`cameras_fixas` (`id`, `ponto`, `tipo`, `theta`). Um poste precisa aparecer também em `obstaculos`. As
regras completas estão no início de `src/cobertura/instancia.py`, e há plantas prontas em `instancias/`.

## Organização do código

Em `src/cobertura/`: `instancia.py` lê e valida a planta; `geometria/` monta malha, posições,
visibilidade, tabela de cobertura e reduções; `preprocessamento.py` junta essas etapas e guarda o cache;
`modelo/` monta o programa inteiro e chama o GLPK; `epsilon.py` e `paralelo.py` implementam os modos;
`pos/` calcula os destaques, grava os arquivos e desenha os gráficos. Em `scripts/` ficam
`rodar_fronteira.py`, `servidor_editor.py`, `gerar_mapa.py`, `gerar_instancias.py` e dois utilitários
dos testes do editor. O editor fica em `editor/` (sem compilação; usa Konva, em `editor/vendor/`). Os
testes ficam em `tests/` e `editor/tests/`.

## Limitações

O modelo é 2D: ignora altura e inclinação da câmera, e paredes e obstáculos são opacos e fixos. A
cobertura é tudo ou nada por quadrado (uma mesma câmera precisa ver o quadrado inteiro), o que a torna
um pouco conservadora; o efeito diminui com quadrados menores, e h não é refinado automaticamente.
Posições e direções são discretas (múltiplos de 15 graus). O setor de visão é aproximado por um polígono
com vértice a cada 0,25 grau, sempre do lado conservador. Os tipos de câmera das plantas de exemplo são
hipotéticos, e todos os quadrados têm o mesmo peso. Se um problema estoura o limite de tempo, o ponto é
gravado com a situação `limite_tempo` e pode não ser ótimo, o que pesa sobretudo na rua.

## Trabalho futuro

Trocar o critério de "ver o quadrado" pelos quatro níveis de nitidez da norma DORI (detecção,
observação, reconhecimento e identificação), cada um com uma densidade mínima de pixels e, portanto, uma
distância máxima por câmera, e usar especificações de câmeras reais (sensor, lente, ângulo de visão,
preço). A solução passaria a dizer também com que nível de detalhe cada área fica coberta.

## Reprodutibilidade e testes

As plantas de exemplo são geradas com semente fixa (`python scripts/gerar_instancias.py`). O GLPK é
determinístico, e cada execução registra versões, hardware e o código dos dados.

```bash
python -m pytest                        # solver
node --test "editor/tests/*.test.js"    # editor (Node.js 20 ou mais recente)
```

Os testes ponta a ponta do editor, que usam o Chrome, estão em `editor/README.md`.

## Referências

- Church, R.; ReVelle, C. The maximal covering location problem. Papers of the Regional Science Association, 32, 101-118, 1974.
- Ehrgott, M. Multicriteria Optimization. 2. ed. Springer, 2005.
- Haimes, Y. Y.; Lasdon, L. S.; Wismer, D. A. On a bicriterion formulation of the problems of integrated system identification and system optimization. IEEE Transactions on Systems, Man, and Cybernetics, SMC-1(3), 296-297, 1971.
- Khuller, S.; Moss, A.; Naor, J. The budgeted maximum coverage problem. Information Processing Letters, 70(1), 39-45, 1999.
- Makhorin, A. GNU Linear Programming Kit, Reference Manual, versão 5.0. Free Software Foundation, 2020.
- Murray, A. T. et al. Coverage optimization to support security monitoring. Computers, Environment and Urban Systems, 31(2), 133-147, 2007.
- Satopää, V. et al. Finding a "Kneedle" in a haystack: detecting knee points in system behavior. ICDCS Workshops, 2011.
