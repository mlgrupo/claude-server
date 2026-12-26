---
titulo: Decisões
tags: [decisoes]
atualizado: 2026-12-26
---

# Decisões

Cada item diz o que foi decidido, por quê e de onde veio. Os motivos saíram das mensagens de commit, da especificação em `docs/superpowers/` e dos comentários do código. Onde o motivo não estava escrito, a coluna diz *(deduzido)*: confirme antes de usar como argumento.

## Base do servidor

| Nº | Decisão | Por quê | Fonte |
|---|---|---|---|
| 1 | O chat roda sem pedir aprovação (`bypassPermissions`) | O servidor é para trabalhar sozinho. As ferramentas que dependem de uma pessoa ficam desligadas | `cfe89d7`, 12/11 |
| 2 | O container roda como `node`, não como root | O Claude Code recusa esse modo como root | `cfe89d7` |
| 3 | Arquivos no volume, sem banco de dados | Uma instância só e pouco volume; menos uma peça para cuidar *(deduzido)* | `src/store.ts` |
| 4 | Memória em markdown com git | Dá para ler, corrigir e voltar atrás | `cfe89d7` |
| 5 | A proteção contra CSRF confere o cabeçalho `Content-Type` | Com `req.is()`, apagar sem corpo dava sempre 415 | `ef6beac`, 14/11 |

## Agentes da API

| Nº | Decisão | Por quê | Fonte |
|---|---|---|---|
| 6 | Pedido repetido devolve a mesma resposta por 5 minutos | Em produção, um POST chegou duas vezes e rodou duas vezes | `934f5f0`, 14/11 |
| 7 | A função manda no perfil, mais que o `nivel` | O `nivel` vinha do modelo antigo do HofOS e jogava tarefa simples no perfil caro | `cbdbb22`, 14/11 |
| 8 | **Só a assinatura ChatGPT/Codex, sem plano B** | Centralizar o consumo na assinatura. Veja abaixo | Especificação de 16/11 |
| 9 | O Codex roda sem nenhuma ferramenta e sem guardar histórico | O texto vem de leads e clínicas. Uma mensagem maliciosa não pode executar nada nem ler arquivos | Especificação de 16/11 |
| 10 | A resposta imita o formato do Claude | O HofOS não precisou mudar | Especificação de 16/11 |
| 11 | Trocar a conta do Codex é recusado com pedido em andamento | Evita trocar o login no meio de uma renovação | Especificação de 16/11 |

### Decisão 8 em detalhe

| Opção | Resultado |
|---|---|
| API paga para tudo | Mais adequada para escala. Rejeitada: a escolha foi usar a assinatura |
| **Assinatura para tudo** | **Escolhida**, aceitando limites compartilhados e mais fragilidade |
| Assinatura para pessoas e API para automações | Recomendada no início e rejeitada nessa etapa |

O preço previsto na especificação era este: sem a assinatura, tudo que depende dela para. Entre 23 e 25/12 os agentes pararam por 68 horas ([incidente](../historico/incidentes.md)). A causa não foi confirmada, mas o episódio é um bom motivo para rever esta decisão.

## Equipe de desenvolvimento

| Nº | Decisão | Por quê | Fonte |
|---|---|---|---|
| 13 | O estado mora no card | Um deploy no meio não perde o trabalho | `b9dce23` |
| 14 | Cada card tem pasta, branch, portas e banco próprios | Vários cards andam juntos sem se atrapalhar | `b9dce23`, `8ee44fd` |
| 15 | Frontend e backend começam juntos, com o contrato escrito | Um não espera o outro. O Tester confere a ligação de verdade | `8ee44fd`, 19/12 |
| 17 | Pergunta técnica não para o trabalho; dúvida sobre o pedido para | Parar em tudo travava os cards. Adivinhar o pedido gera retrabalho | `dbb24cd`, 19/12, e `81b3712`, 20/12 |
| 18 | Aprovar publica na `main` | *Concluído* passa a significar "está no código", não só "alguém gostou". A decisão 32 diz quando não precisa de uma pessoa | `2152d99`, 19/12 |
| 19 | O push nunca usa `--no-verify`, e a recusa volta para os devs | As travas do repositório valem para os agentes também | `2152d99`, `da07ba7` |
| 20 | Até 8 agentes, 6 processadores por processo e freio em 75% | As ferramentas abrem uma thread por processador, e o container tem limite de 1000 | `8ee44fd` |

## Nome, Slack e Escritório

| Nº | Decisão | Por quê | Fonte |
|---|---|---|---|
| 21 | O sistema virou OS-Devs, mas os nomes técnicos antigos ficaram | Trocar deslogaria todo mundo e quebraria webhooks já ligados. Veja o [Glossário](../projeto/glossario.md) | `dc2b227`, 19/12 |
| 22 | O Estagiário não usa o agente do chat | A empresa inteira escreve para ele, e o agente do chat executa comandos | README |
| 24 | O Estagiário não chuta: a dúvida vai para a pessoa ou para o time | Evita promessa errada e ticket inventado | `d0a93c3`, 18/12 |
| 25 | O ticket vai para o disco antes de tudo | Falha ou reinício não perde nem duplica | `0865613`, 18/12 |
| 26 | Mensagens variadas e sem travessão | Soar como um colega, não como um robô *(deduzido)* | `7f01e96`, 19/12 |
| 27 | O Escritório é só leitura e fica atrás do login do OS-Devs | Evita uma segunda senha e um segundo lugar que executa comandos | `1dcee0e`, 14/11 |
| 28 | Habblaud e skills presos a uma versão | Uma mudança de terceiros não entra em produção sem revisão *(deduzido)* | `Dockerfile`, `equipe/README.md` |
| 29 | Gemini entra por chave de API guardada em arquivo | O Google encerrou o login gratuito, e o cofre do Gemini usa o nome da máquina, que muda a cada deploy | `eeca893`, 14/11 |

## Autonomia (26/12)

| Nº | Decisão | Por quê |
|---|---|---|
| 31 | Cada projeto escolhe a autonomia, e todos começam sem nenhuma | O risco de um site é diferente do de um sistema com dados de clientes. Ligar é uma escolha de alguém |
| 32 | Publicar sem pessoa só com risco baixo, mudança pequena, fora da lista de arquivos delicados e com endereço de saúde | O risco quem diz é um modelo, que pode errar. O tamanho e os arquivos não dependem da opinião de ninguém |
| 33 | Quebrou depois de publicar, desfaz com um commit novo, nunca reescrevendo a `main` | O histórico continua inteiro e outros cards que entraram depois não se perdem |
| 34 | Não desfaz sozinho quando a mudança mexe no banco | Voltar o código não volta os dados, e o código antigo com o banco novo pode ser pior |
| 35 | Marcar o Estagiário num pedido já faz o card começar | Quem pede não conhece o kanban. O controle passou para a publicação |
| 36 | Só o clique de alguém do grupo do time publica o que veio do Slack | "Pode publicar" no meio de uma conversa é ambíguo, e qualquer um pode escrever |
| 37 | Print só quando a tela muda, até 3, com legenda, e nunca em documentação | Havia print demais, sem uso. O critério testado já é a prova |
| 38 | Na pesquisa, o modelo pede e o servidor consulta, só leitura | Mantém a decisão 22: quem conversa com a empresa inteira não ganha ferramentas |
| 39 | O relatório da pesquisa não fica no servidor nem ganha link | Tem dado de cliente. Existe só na conversa em que foi pedido |
| 40 | Skill e biblioteca atualizadas pela rotina sempre esperam aprovação | É código de terceiros que roda com poder total no servidor. Complementa a decisão 28 |
| 41 | Ficou fora: alerta de saúde do Codex e plano B quando a assinatura cai | Não entrou nesta etapa. Continua em [Estado atual](../projeto/estado-atual.md) |
| 42 | Com dois cards publicados quase juntos, não desfaz sozinho, e o que publica sozinho espera a vez | A queda aparece igual para os dois. Desfazer o errado tira do ar o que funcionava e deixa o defeito |
| 43 | Pedido que veio do Slack, de webhook ou de um erro de produção nunca é publicado sem uma pessoa | É texto de fora virando código. Uma instrução escondida nele não pode chegar à `main` sozinha |

## Substituídas

| Era assim | Virou | Quando |
|---|---|---|
| Agentes na assinatura Claude, com tetos de uso | Chave da API da Anthropic | 14/11 (`3891818`) |
| Chave da API da Anthropic, com Haiku no volume alto | Assinatura Codex (decisão 8) | 17/11 (`5486745`) |
| Escritório com login próprio | Login único (decisão 27) | 14/11 (`1dcee0e`) |
| Toda pergunta da equipe parava o card | Só para a dúvida sobre o pedido (decisão 17) | 19 e 20/12 |
| Frontend esperava o backend | Os dois juntos (decisão 15) | 19/12 (`8ee44fd`) |
| Nada começava sozinho a partir do Backlog (decisão 12) | Depende da autonomia do projeto e de marcarem o Estagiário (31 e 35) | 26/12 |
| O Tester só aprovava com print (decisão 16) | Print só quando a tela muda. Todos os critérios continuam obrigatórios (37) | 26/12 |
| O Estagiário só buscava, via, criava e comentava tasks (decisão 23) | Também começa o card e pesquisa, só leitura. Concluir a task continua com uma pessoa (35 e 38) | 26/12 |
| *Concluído* sem o código na `main` | Aprovar publica (decisão 18) | 19/12 (`2152d99`) |

## Este cérebro

| Nº | Decisão | Por quê | Fonte |
|---|---|---|---|
| 30 | Cérebro em markdown dentro do repositório, no formato de cofre do Obsidian | Todos já têm acesso ao repositório, a nota muda junto com o código e a tela Cérebro já lê esse formato | 26/12 |

## Como registrar uma nova

Use o próximo número, uma linha com decisão, motivo e commit. Se ela derruba outra, leve a antiga para *Substituídas*. Se houve alternativas de verdade, abra um "em detalhe" como o da decisão 8.
