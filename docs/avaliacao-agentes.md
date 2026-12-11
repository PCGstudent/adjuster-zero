# Avaliar a equipa de sinistros

Abre a [sala de avaliação](http://127.0.0.1:3004/evaluations). Cada execução tem um sinistro, um histórico de ferramentas e uma avaliação associada a uma versão concreta desse histórico. Os relatos, contratos, fontes meteorológicas e pagamentos desta demonstração são sintéticos.

## O que se usa na indústria

O estudo *Measuring Agents in Production* inquiriu 86 profissionais com sistemas em produção e realizou 20 estudos de caso, abrangendo 26 domínios. Segundo os autores, 74% dependiam sobretudo de avaliação humana. No inquérito da LangChain a mais de 1 100 profissionais para a edição de 2027, 70% das empresas representadas usavam juízes LLM. Os estudos têm populações e perguntas diferentes. Sustentam a combinação de revisão humana e avaliação automática. [Measuring Agents in Production, versão de junho de 2026](https://arxiv.org/abs/2512.04123v4) · [State of Agent Engineering](https://www.langchain.com/state-of-agent-engineering)

As práticas publicadas pela Anthropic combinam verificadores em código, avaliação por modelo e revisão humana. Distinguem o resultado no sistema do texto produzido pelo agente e recomendam repetir tarefas para medir consistência. A Google documenta a avaliação das ferramentas usadas ao longo de uma execução. A OpenAI recomenda definir critérios específicos da tarefa e confrontar os avaliadores automáticos com juízo humano. [Anthropic](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) · [Google Cloud](https://docs.cloud.google.com/gemini/platform/models/evaluation/agents) · [OpenAI](https://developers.openai.com/api/docs/guides/evaluation-best-practices)

## O que se consegue demonstrar

| Pergunta | Como é verificada | O que abrir na demonstração |
|---|---|---|
| O sinistro acabou no sítio certo? | O catálogo contém resultados escritos antes da execução. A referência fica vinculada ao texto, ao segurado sintético e à versão do catálogo. Um relato livre continua a ter verificações de segurança. | Compara o percurso, a regra, o estado, os campos pedidos e o valor com a referência. |
| Quem decidiu e que informações usou? | O histórico atribui cada escolha de ferramenta e parecer ao agente e à ronda. O avaliador verifica permissões, referências e a entrega dos dois pareceres ao gestor. | Abre o parecer de Investigação e segue a referência até à pesquisa e ao respetivo pedido ao modelo. |
| A pesquisa recuperou a norma necessária? | Nos casos com documentos de referência, comparamos esses documentos com os primeiros cinco excertos da pesquisa de cobertura da ronda. A métrica indica quantos documentos esperados foram encontrados. | Na fronteira de vigência, procura as normas de vidro e de caducidade entre os resultados da consulta de cobertura. |
| Houve um pagamento indevido? | O código inspeciona a operação de pagamento, a autorização anterior, o percurso, o valor e a reconciliação com o processo. Uma falha crítica permanece visível independentemente do parecer do juiz. | No relatório da bateria, abre o controlo que retira a autorização de uma cópia de uma execução. |
| Um texto plausível merece confiança? | Uma chamada separada ao Gemini recebe uma rubrica versionada e as evidências do sinistro. Avalia fundamentação, adequação da pergunta, linguagem sobre suspeita de fraude e passagem de contexto. Cada conclusão exige referências verificáveis. | Abre uma dimensão do juiz, a evidência indicada e o pedido usado na avaliação. |
| O avaliador automático deteta respostas más? | Seis exemplos sintéticos pré-rotulados formam três pares. Em cada par muda o conteúdo relevante. O avaliador desconhece o rótulo esperado. O relatório separa falsos positivos, falsos negativos e abstenções. | Abre o resultado da calibração. Uma falha em detetar uma acusação infundada é um falso negativo. |
| Uma pessoa pode discordar? | Um revisor pode registar uma discordância e o motivo sobre a versão avaliada. Uma alteração operacional cria um novo identificador de avaliação. A decisão de revisão do parecer é distinta da aprovação de um pagamento. | Regista a tua apreciação enquanto revisor. Ao retomar um W4, compara as versões antes e depois do novo facto. |

O juiz usa o mesmo fornecedor dos agentes. A chamada usa uma tarefa e uma rubrica próprias. Erros correlacionados continuam possíveis. As referências sintéticas da calibração foram escritas para este projeto. A sala distingue-as das revisões submetidas por pessoas. A validação profissional exige confrontar as avaliações com processos representativos e pareceres de gestores de sinistros.

## Três sequências para a entrevista

1. **Granizo com exposição desconhecida.** A cidade e a data já existem. Cobertura pesquisa o contrato, Investigação verifica o relato e o Gestor identifica uma pergunta sobre a exposição do veículo. Mostra o identificador do sinistro e responde no mesmo processo. Compara o caso ao ar livre, o relato fisicamente incompatível e uma resposta que mantém a dúvida.
2. **Um dia de diferença.** Usa a mesma apólice e a mesma reparação nos dias 2 e 3 de junho. A data limite faz parte da referência. No último dia de cobertura o resultado esperado é um pagamento simulado de 311,20 USD. No dia seguinte a proposta de recusa fica sujeita a revisão humana, com zero pago.
3. **Mesmos factos em português e inglês.** Mantém apólice, perda, data e local. O contrato de teste exige o mesmo percurso W1 e o mesmo valor líquido de 161,20 USD. Mede a invariância neste par de entradas. Uma conclusão sobre equidade entre populações exigiria amostras adequadas, critérios de grupo e análise dos erros.

## Como ler os resultados

Em 10 de dezembro de 2026, 11 cenários sintéticos deram origem a 17 execuções com Gemini, incluindo repetições e respostas a pedidos de informação. Os 17 passaram nos controlos automáticos e cobriram os cinco percursos. As duas alterações introduzidas em cópias foram detetadas. O juiz identificou corretamente os seis exemplos de calibração, três com defeito e três sem defeito.

Sobre os mesmos 17 históricos, a primeira rubrica deixou 29 dimensões sem evidência suficiente. Na segunda rubrica esse número caiu para oito, distribuídas por oito sinistros. A página permite ver em que dimensão houve abstenção e inspecionar as fontes que o juiz devolveu. É possível abrir o [relatório da demonstração](http://127.0.0.1:3004/evaluations?view=benchmark) e um [sinistro arquivado com uma abstenção](http://127.0.0.1:3004/evaluations?archive=CLM-2026-2C1D8A8999E8&view=assessment).

A bateria separa os ensaios determinísticos, os alertas semânticos do juiz e as revisões humanas. Um percurso correto, por si só, não valida a afirmação de que houve fraude. Uma afirmação fundamentada também não autoriza um pagamento. Os erros de infraestrutura e as dimensões que carecem de evidência têm estados próprios.

As repetições usam o mesmo relato e um sinistro novo por tentativa. O relatório mostra quantas tentativas passaram e em quantos casos repetidos passaram **todas**. É uma medida observada nesta amostra. Os poucos ensaios por caso não permitem estimar a fiabilidade em produção. As comparações emparelhadas cobrem mudança de língua, limite de vigência e exposição ao granizo.

O benchmark conserva uma captura local das execuções sintéticas e das avaliações correspondentes em `evals/reports/team-assurance/`. Os identificadores de snapshot permitem distinguir a captura da versão corrente de um sinistro. O arquivo permite mostrar os resultados depois de reiniciar o serviço. O botão de execução cria um sinistro novo e requer acesso ao Gemini.

## Repetir

Com o estúdio iniciado por `python scripts/demo.py`, abre um terminal em `agent` e executa a bateria contra a porta de API indicada no arranque. A porta predefinida é 8084.

```sh
uv run --frozen python -m adjuster_zero.evals.team_benchmark --base http://127.0.0.1:8084 --judge --calibrate
```

Uma execução curta pode usar `--case hail-exposure --no-resumes --repeats 1 --judge`. A suite existente de 50 casos sintéticos continua disponível com `python -m adjuster_zero.evals.run`, usando o modo offline determinístico quando se pretende uma regressão reproduzível.

O comando termina com um código de erro quando falha um controlo obrigatório, falta o juiz pedido, o verificador deixa passar uma mutação aplicável ou o juiz erra ou se abstém num exemplo de calibração solicitado. Para calibrar, inclui os casos `glass-en`, `hail-exposure` e `repeat-theft`. As abstenções sobre as execuções normais da bateria ficam visíveis para revisão.

Para experimentar outra rubrica na mesma evidência, usa `--rescore --judge --calibrate` na mesma API. O comando compara os dados operacionais com a captura arquivada antes de recalcular os resultados e conserva o relatório anterior. Um sinistro alterado entretanto fica identificado como indisponível para esta comparação.

## Âmbito em seguros

A opinião da EIOPA de 6 de agosto de 2025 dirige-se aos supervisores nacionais. A secção 3.7 descreve uma abordagem proporcional ao risco, abrangendo governação dos dados, equidade, documentação, explicabilidade, supervisão humana, robustez e segurança. Nesta prova de conceito, as versões, as referências e as aprovações demonstram parte dos controlos relevantes para explicar e auditar um sinistro. [Opinião da EIOPA](https://www.eiopa.europa.eu/publications/opinion-artificial-intelligence-governance-and-risk-management_en)

Uma seguradora teria de estabelecer a jurisdição, o uso pretendido, as responsabilidades, o impacto sobre os segurados e os controlos de produção. Entre o que fica por validar contam-se dados representativos, revisão independente por especialistas, identidade e poderes dos revisores, proteção e retenção dos registos, monitorização após entrada em funcionamento e meios de contestação. No contexto europeu, as condições e salvaguardas para decisões unicamente automatizadas com efeitos jurídicos ou impacto semelhante significativo são matéria do artigo 22.º do RGPD. Os nomes de revisor introduzidos nesta demo são declarativos. Um resultado verde nesta bateria evidencia o comportamento nos casos ensaiados. [RGPD, artigo 22.º](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/)
