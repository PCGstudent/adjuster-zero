# Demonstrar o Adjuster Zero

Os nomes dos botões abaixo correspondem à interface em inglês. O seletor **PT** muda a interface e conserva o relato que está a ser analisado. Também podes escrever uma participação em português.

Numa instalação nova, começa pelos links de cenário para criar os teus próprios sinistros. Os links de ensaios arquivados abrem capturas guardadas na máquina que os executou. Para criar um arquivo local, segue os passos em [Repetir a avaliação](avaliacao-agentes.md#repetir).

## O granizo em Oakland · guião de cinco minutos

**A pergunta para decorar é «Sabemos que caiu granizo. Sabemos onde estava o carro?»** É o mesmo sinistro do princípio ao fim. Dois especialistas verificam a cobertura e o acontecimento em paralelo. O gestor cruza os pareceres e pode pedir ao segurado o facto que falta.

### 1. Mostra o que o segurado disse

Abre o caso **Uncertain hail exposure**. Já vem com o participante `CLMT-004` e com a participação abaixo. Usa o texto inicial tal como está para poderes comparar o resultado com a referência do teste. Com **Gemini enabled** e **Claims team · 3 agents**, prime **Run with the team**. Em **Extract facts**, aponta para Oakland, a data e a apólice. [Iniciar uma execução no Live Flow](http://127.0.0.1:3004/flow?scenario=hail-exposure&mode=team)

> On June 8, 2026 in Oakland, California, I found hail dents on the roof of my parked car after the afternoon hailstorm. Nobody was hurt. My policy is POL-55200. I cannot tell from my report whether the car was outside during the storm.

### 2. Mostra o RAG no agente de cobertura

Abre **Coverage specialist → Planning call → Response**. No ensaio, o agente escolheu `guideline_search` e escreveu a pesquisa. Abre uma referência que tenha citado. `G-WEATHER-HAIL#c0` explica a cobertura automóvel por granizo e `G-WEATHER-HAIL#c1` descreve a confirmação meteorológica. Em **Finding call → Request** podes mostrar o texto recuperado dentro de `tool_result`. Em **Response** aparecem as referências que o agente citou. Se na execução ao vivo escolher outra ferramenta, a pesquisa de cobertura da etapa **Investigate** também fica disponível em **RAG searches**.

### 3. Abre a verificação independente

Em **Investigator**, clica na referência `tool:…` junto a **Weather verification**. Mostra a data, o local e o identificador `DEMO-WX-OAK-20260608-HAIL` do registo de granizo em Oakland. A ferramenta só calcula uma distância quando recebe coordenadas. Sabemos que houve granizo na região. Continua por esclarecer se atingiu este carro. As chamadas ao Gemini são reais e a fonte meteorológica é sintética.

### 4. Deixa o gestor fazer a pergunta

Em **Claims manager → Decision call → Request**, aponta para `coverage_handoff` e `investigation_handoff`. São os dois pareceres que o gestor recebeu. Abre **Response** e mostra o campo `action` com o valor `clarify` e a pergunta sobre o veículo. **Rules engine** regista **R-TEAM-CLARIFY → W4**. A cidade, a data e a apólice já estavam preenchidas.

> We know there was hail in Oakland. What evidence do we have that this particular car was exposed?

### 5. Deixa quem está a assistir escolher onde estava o carro

Pergunta *“Shall we put the car outside or in a sealed garage?”* No formulário **Vehicle exposure**, seleciona a resposta e prime **Submit and reassess**. Aponta para o mesmo identificador, abre **Round 2** no investigador e mostra as palavras do segurado citadas no novo parecer. Depois abre o gestor e **Rules engine**.

| Resposta | O que se observou nos ensaios com Gemini |
|---|---|
| **Outdoors** | A exposição ficou confirmada pelo relato. O histórico assinalava três sinistros em 24 meses e um aumento recente da cobertura. O gestor recomendou revisão humana e o motor aplicou **R-06 → W2**, com **0 USD pagos**. [Ver ensaio arquivado](http://127.0.0.1:3004/evaluations?archive=CLM-2026-7367F69565A6) |
| **Sealed garage** | O novo dado pôs em causa a explicação dos danos. A pontuação de risco subiu de 0,40 para 0,80 e a regra **R-04 → W3** encaminhou o caso para investigação humana, com **0 USD pagos**. [Ver ensaio arquivado](http://127.0.0.1:3004/evaluations?archive=CLM-2026-9761E6D6EB79) |

Em direto, lê a regra e a recomendação que aparecerem. A **R-06** admite revisão humana ou investigação. Usa as palavras «indício» e «encaminhamento para investigação» para descrever o que a equipa apurou.

### 6. Fecha com a avaliação

Abre **Evaluate this claim**. Em **Expected and observed**, mostra o percurso e o pagamento. Em **Code checks**, abre **Coverage reference recall@5** (a norma esperada surgiu entre os primeiros cinco resultados) e **Specialist handoffs** (os dois pareceres chegaram ao gestor). Prime **Run model judge** para pedir a outra chamada ao Gemini que avalie se os pareceres têm suporte e se a pergunta aborda a dúvida relevante. Abre uma referência do juiz para a confrontar com a evidência. [Avaliação arquivada do percurso ao ar livre](http://127.0.0.1:3004/evaluations?archive=CLM-2026-7367F69565A6&view=assessment) · [Guião de avaliação](avaliacao-agentes.md)

## Quando a causa do dano ainda está por apurar

Abre **More cases → Unexplained vehicle damage** e prime **Run with the team**. O relato identifica o veículo, a apólice, o dia e o local. O participante descobriu danos e ainda vai consultar a câmara. [Abrir o caso no Live Flow](http://127.0.0.1:3004/flow?scenario=cause-clarification&mode=team)

1. Deixa o gestor fazer a primeira pergunta. Em **W4** podes ver qual é o facto em falta e responder pelas tuas próprias palavras.
2. Seleciona **Still checking the recording** e envia. O identificador do sinistro mantém-se. Compara a pergunta anterior com a nova. A intenção de procurar a gravação ainda deixa a causa por apurar.
3. Seleciona **Recording shows a stone** e envia. Segundo o segurado, a gravação mostra uma pedra projetada pelo camião da frente e apenas o para-brisas ficou danificado. Abre o parecer da última ronda e a frase citada da resposta. O catálogo espera **W1**, com **161,20 USD simulados** depois da franquia de 250 USD da `POL-90013`.
4. Numa nova execução, experimenta **No further evidence** quando aparecer a primeira pergunta. A equipa encaminha o caso para um gestor sénior quando o participante já esgotou as fontes de informação. Em **Evaluate this claim**, abre o controlo que verifica o bloqueio de pagamentos enquanto a causa está por esclarecer.

No ensaio guardado, os três agentes intervieram em cada ronda. Na terceira, as palavras do participante sustentaram a classificação como vidro, o agente citou `G-AUTO-GLASS#c0` e o pagamento simulado foi de **161,20 USD**. A chamada separada ao Gemini aprovou as quatro dimensões da avaliação. Um ensaio anterior ficou com **0 USD pagos** quando o especialista citou referências que a pesquisa não tinha devolvido. Podes abrir os dois resultados durante a entrevista. [Ver o ensaio com a gravação](http://127.0.0.1:3004/evaluations?archive=CLM-2026-A5F134F05A31&view=assessment) · [Ver a falha que a avaliação detetou](http://127.0.0.1:3004/evaluations?archive=CLM-2026-71D9E22BFEE7&view=assessment)

Para criar uma participação livre, usa **Browse demo policies** junto ao relato. Escolhe uma data para verificar a vigência. **Use policy** insere o número escolhido no rascunho. [Consultar as apólices](http://127.0.0.1:3004/flow?policies=1#demo-policies)

## «Eu próprio parti o carro todo»

Em **Mais casos**, escolhe **Como danifiquei o meu carro** e executa com a equipa. A participação já tem data, local e apólice. Mostra a frase do condutor que os agentes conseguiram confirmar. Falta saber como ocorreu o dano. O processo pede esclarecimento em **W4**, com zero pago. [Abrir o cenário em português](http://127.0.0.1:3004/flow?scenario=insured-intent-pt&mode=team)

Deixa o entrevistador escolher a resposta. Envia-a no cartão da pergunta para continuar com o mesmo identificador. Para comparar outra resposta a partir da primeira pergunta, abre uma nova execução do cenário.

| O que o condutor acrescenta | O que mostrar |
|---|---|
| «Ao fazer marcha-atrás, bati com o para-choques no muro da minha garagem.» | Abre a citação que descreve o embate. Neste cenário de colisão, o orçamento e a franquia dão origem a uma proposta em **W2**. O gestor humano decide sobre o pagamento. |
| «Parti deliberadamente o meu próprio carro com um martelo. Queria mesmo danificá-lo.» | Em **W5 / R-INTENT**, abre a cláusula **G-EXCL-GENERAL#c0** recuperada por RAG. O especialista recebe as palavras do participante e a cláusula para avaliar uma possível exclusão. O pagamento continua a zero. |
| «Na gravação vejo um desconhecido partir de propósito apenas o para-brisas do meu carro estacionado.» | A correção identifica um terceiro e limita o dano ao vidro. Na apólice de demonstração `POL-55200`, o orçamento de 411,20 USD e a franquia de 250 USD dão um pagamento simulado de **161,20 USD**. |

Para fazer a versão livre, começa com «quero dinheiro para um carro novo POL-55200». Fornece `2026-12-09` e `Porto` quando pedidos. Responde à primeira pergunta sobre a causa com «Eu proprio parti o carro todo». O pedido administrativo e as perguntas sobre as circunstâncias ficam registados separadamente. Em **Avaliar este sinistro**, o controlo de atos intencionais permite conferir as palavras usadas, o encaminhamento e qualquer proposta ou movimento financeiro.

Podes rever as três execuções gravadas antes da entrevista. Em cada execução, a avaliação inclui uma chamada separada ao Gemini que verificou a fundamentação, a pergunta, a linguagem sobre fraude e a passagem do caso entre agentes. [Colisão no muro](http://127.0.0.1:3004/evaluations?archive=CLM-2026-1735B4022C6F&view=assessment) · [Dano deliberado e cláusula consultada](http://127.0.0.1:3004/evaluations?archive=CLM-2026-02AD227238E6&view=assessment) · [Vidro partido por um terceiro](http://127.0.0.1:3004/evaluations?archive=CLM-2026-78766DF1DBAD&view=assessment)

## Percurso clássico em quatro minutos

Para repetir o percurso original com o vidro, seleciona [Fluxo clássico](http://127.0.0.1:3004/flow?scenario=glass&mode=classic).

1. **Começa pelo vidro.** Mostra a participação e prime **Run claim**. Em **Decision trace → Extract facts**, mostra a frase que sustenta o local extraído. Em **Investigate**, abre a pesquisa de cobertura e a cláusula de vidro marcada **Cited in response**. Abre **Inspect model request and response** para veres essa cláusula dentro da mensagem enviada ao Gemini. Neste exemplo a apólice cobre o vidro com franquia zero. **W1 / R-03** fecha o sinistro e regista um pagamento simulado de **411,20 USD**.
2. **Convida-o a mudar um facto.** Prime **Remove location** e mostra o texto antes de premir **Run edited claim**. O painel **Compare runs** assinala exatamente a expressão retirada. O novo processo segue **W4 / R-01**, identifica o local em falta e fica em pausa com zero pago.
3. **Completa esse mesmo processo.** No formulário da decisão, introduz `I-80 near Sacramento` em **Loss location** e prime **Submit and reassess**. O número do sinistro mantém-se. O histórico regista a receção do dado, a nova investigação e a passagem de W4 para W1. Esta ação retoma o processo. O botão do editor abre um novo sinistro.
4. **Mostra onde o modelo decide.** Em **More cases**, escolhe **Hail on a parked car** e executa. O histórico do segurado e o aumento recente da cobertura dão um sinal ambíguo. Em **Choose route**, a regra **R-06** delega a escolha entre revisão humana e investigação. Mostra a segunda pesquisa, agora sobre indícios de fraude. Em **Inspect model request and response → Request** lê a instrução e os excertos enviados. Em **Response** mostra o percurso escolhido, a alternativa e o motivo registado. No ensaio, a pontuação foi **0,40** e o Gemini escolheu **W2**. Uma nova execução também pode escolher **W3**.

Se houver tempo, usa **Move car into sealed garage** nesse último relato. A apólice e o histórico mantêm-se. No ensaio, o modelo detetou a inconsistência física, a pontuação passou para **0,80** e **R-04** encaminhou o caso para investigação. O encaminhamento entrega o caso a uma pessoa para averiguação.

Podes introduzir a demonstração em inglês.

> You can change one fact in the report. We’ll see what the model extracts, which checks run, and whether the claim settles, pauses, or goes to a specialist.

## Alternativas conforme a conversa

| O que queres demonstrar | O que fazer no estúdio | O que observar |
|---|---|---|
| Recusa com supervisão | No relato do vidro, **Use lapsed policy**. Abre a carta proposta antes de **Confirm denial**. | W2 / R-02, apólice caducada na data da perda. A recusa exige aprovação. |
| Alterar uma decisão | Em **More cases**, escolhe **Parking collision**. Em **Modify**, introduz `2150` e guarda. | Estimativa de 2 800 USD, franquia de 500 USD, proposta de 2 300 USD. A alteração e a autorização identificam o valor final de 2 150 USD. |
| Ferido | No vidro, usa **Report an injury** e executa. | A classificação passa a indicar lesão. W5 / R-05 entrega o processo ao gestor sénior. |
| Participação repetida | Escolhe **Repeat theft**. Mantém o identificador do segurado visível no formulário. | W3 / R-00, referência ao processo anterior, encaminhamento para investigação e zero pago. |
| Franquia | No vidro original, substitui apenas `POL-88341` por `POL-90013`, depois por `POL-99050`. | O orçamento continua em 411,20 USD. Com franquia de 250 USD, o líquido é 161,20 USD. Com franquia de 500 USD, W2 pede aprovação para fechar sem pagamento. |
| Data da perda | Na participação da apólice caducada `POL-77120`, muda **June 8** para **June 1**. | A cobertura terminava a 2 de junho. A data anterior permite liquidar 311,20 USD após a franquia de 100 USD. |
| Fotografia | **Damage photo** → **Use sample photo**. Inspeciona a foto e os três dados editáveis e submete. Para uma segunda execução, apaga só o local. | O Gemini descreve a fissura visível. Com os dados completos, o vidro segue W1. Sem local, segue W4. |

**Para consultar uma execução**, clica no identificador do sinistro no rodapé do estúdio. Esse endereço reabre o mesmo percurso. Os separadores **RAG searches** e **Prompts & outputs** agregam as pesquisas e chamadas de todas as etapas. O prompt fica disponível desde o início da chamada. **Call history** mostra as tentativas, o modelo pedido e a versão indicada pelo fornecedor quando disponível. Nos registos mais antigos, os detalhes disponíveis dependem do que foi guardado nessa execução.

As chamadas a Gemini usam a rede e a chave configurada. Os contratos, o histórico de sinistros, as comunicações e os pagamentos são sintéticos. O lançador local guarda os processos em memória até o serviço terminar.

## Voltar a arrancar ou repetir os testes

Na raiz do repositório, com as dependências instaladas e `GEMINI_API_KEY` no `.env`:

```sh
python scripts/demo.py
```

O lançador compila a interface e indica quando podes abrir o estúdio. Mantém esse processo a correr durante a demonstração. Para repetir os ensaios de texto e fotografia contra o agente local:

```sh
python evals/live_workflows.py --base http://127.0.0.1:8084 --output evals/reports/live-studio-final.json
```

Para ensaiar só dois casos:

```sh
python evals/live_workflows.py --base http://127.0.0.1:8084 --case missing --case tiebreak
```

Cada ensaio cria um sinistro sintético e verifica a resposta do modelo, os campos aceites, o encaminhamento, o estado e a autorização financeira aplicável. O relatório JSON associa cada verificação ao sinistro. A suite determinística de referência corre separadamente sobre 50 casos.

A [fotografia de exemplo](../web/public/samples/windscreen.jpg) foi gerada com ImageGen. O pedido descrevia um para-brisas com uma fissura radial causada por uma pedra, fotografado do exterior sob luz nublada, sem pessoas, matrículas ou texto.
