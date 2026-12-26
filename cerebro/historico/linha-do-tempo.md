---
titulo: Linha do tempo
tags: [historico]
atualizado: 2026-12-26
---

# Linha do tempo

Do primeiro commit, em 12/11/2026, até 26/12/2026. Os motivos de cada escolha estão em [Decisões](../decisoes/decisoes.md).

## Fase 1: o servidor (12/11)

- `cfe89d7` Servidor autônomo do Claude, com chat, API e memória que aprende.
- `96a05af` Endereço do Railway na documentação.
- `b6ce570` Terminal no navegador. `8b7f2e3` corrige o terminal que abria em dobro.
- `71b6b39` Download de arquivos da área de trabalho.

## Fase 2: agentes para o HofOS (14/11)

- `30bf7bb` API de agentes especializados e o Escritório.
- `934f5f0` Pedido repetido não roda duas vezes.
- `2044a55` Os tetos da assinatura passam a sobreviver ao deploy.
- `ef6beac` Corrige o botão de apagar conversa.
- `1dcee0e` Escritório com login único.
- `3891818` Tela **Contas**. Os agentes saem da assinatura Claude e vão para a chave da API.
- `d64b7b9` Limpeza da pasta de login.
- `eeca893` Gemini por chave de API.
- `cbdbb22` Volume alto do HofOS no modelo mais barato e pedido privado sem transcrição.

## Fase 3: migração para o Codex (16 e 17/11)

- Especificação e plano em `docs/superpowers/`.
- `4357c88`, `f10628f`, `5486745`, `9dcc860`, `3ce67f0` Todos os pedidos do HofOS passam a usar a assinatura ChatGPT/Codex, em execução isolada.

Depois disso, um mês sem commits.

## Fase 4: Estagiário e equipe (18/12)

- `0865613` Estagiário no Slack.
- `b9dce23` Equipe de agentes com kanban, projetos e webhooks.
- `57c055b` Junta os dois trabalhos.
- `d0a93c3` O Estagiário lê tudo que entra no canal, e as dúvidas vão para a tela **Tickets**.

## Fase 5: virou OS-Devs (19 e 20/12)

- `54d72d7` Ticket do Slack cai no Backlog, com aviso quando fica pronto.
- `dbb24cd` Pergunta da equipe não para mais o trabalho.
- `8ee44fd` Mais agentes, frontend junto com backend e freios de memória.
- `2152d99` Aprovar publica na `main`.
- `7f01e96` Mensagens do Estagiário mais naturais.
- `dc2b227` Nome **OS-Devs**, visual novo e layout de celular.
- `da07ba7` Recusas de todos os repositórios em uma volta só.
- `9833148` Card que já entrou na `main` se conclui sozinho.
- `bec8192`, `e654591` Guia de instalação.
- `fde1b75` Cérebro em forma de mapa, junto com os cofres dos projetos.
- `81b3712` Formulário de ticket, pergunta para quem pediu e card em tela cheia.

## Depois

- **22/12:** novo deploy do mesmo código. O Railway registrou o motivo como `migrate`.
- **23 a 25/12:** [parada dos agentes do HofOS](incidentes.md).
- **26/12:** este cérebro. No mesmo dia, em `feat/autonomia`: autonomia por risco, vigia com desfazer, rotinas, cópia diária, CI, menos prints e o Estagiário que assume pedidos, chama para revisar e pesquisa no HofOS.
