---
titulo: Glossário
tags: [projeto]
atualizado: 2026-12-26
---

# Glossário

| Nome | O que é |
|---|---|
| **OS-Devs** | Este projeto. Chamava-se Habblaud até 19/12/2026 |
| **Habblaud** | Hoje, só o projeto de código aberto que roda como Escritório |
| **HofOS** | O CRM da Reconecta. Chama os agentes daqui e recebe os tickets do Slack |
| **Esteira** | A área de tarefas do HofOS, onde o Estagiário cria as tasks (`HOF-123`) |
| **Estagiário** | O agente do Slack |
| **Escritório** | A tela em pixel art com os agentes trabalhando |
| **Equipe** | Orquestrador, Frontend, Backend e Tester, os agentes do kanban |
| **Missão** | O plano que o Orquestrador escreve: critérios de aceite, subtarefas e plano de teste |
| **Veredito** | A decisão do Tester sobre cada critério, com print se a tela mudou |
| **Autonomia** | O quanto a equipe anda num projeto sem esperar uma pessoa |
| **Vigia** | A conferência dos 15 minutos depois de publicar |
| **Rotina** | Trabalho que o sistema procura sozinho e transforma em card |
| **Rodada** | Cada reprovação do Tester. Na terceira, o card para e chama uma pessoa |
| **Perfil** | Tipo de agente da API (`rapido`, `analista`…). Muda fila, vagas e prazo, não o modelo |
| **Vaga** | Quantos pedidos de um perfil rodam ao mesmo tempo |
| **Portão** | O servidor da porta 4748, que confere o login antes de mostrar o Escritório |
| **Worktree** | Pasta de trabalho do git separada por card, para um não atrapalhar o outro |
| **Conta** | Login do Claude, do Codex ou do Gemini guardado no servidor. Uma de cada fica em uso |
| **Reflexão** | Passo depois de cada conversa em que o Claude grava o que aprendeu em `/data/brain` |

## Nomes antigos que continuam de propósito

Trocar qualquer um destes quebra algo que já está em uso:

- variáveis `HABBLAUD_*` e o cookie `hb_session` (trocar o cookie desloga todo mundo);
- comandos `habblaud-print` e `habblaud-conta`, que apontam para `os-devs-print` e `os-devs-conta`;
- cabeçalhos `X-Habblaud-*` dos webhooks, enviados junto com os `X-OS-Devs-*`;
- arquivo `~/.gemini/habblaud-api-key`;
- branches `habblaud/…` de cards antigos;
- o nome do projeto no Railway, "Habblaud | Claude Server".

O motivo está em [Decisões](../decisoes/decisoes.md), item 21.
