---
titulo: Variáveis de ambiente
tags: [infra]
atualizado: 2026-12-26
---

# Variáveis de ambiente

Aqui ficam só os **nomes**. Os valores estão no Railway. A lista completa, com explicação e padrão, está no [.env.example](../../.env.example).

## Definidas em produção (26/12/2026)

| Variável | Para quê | Segredo |
|---|---|---|
| `APP_PASSWORD` | Senha da interface. Trocar desloga todo mundo | Sim |
| `API_TOKEN` | Acesso total pela API | Sim |
| `CLIENT_TOKENS` | Sistemas que só podem chamar os agentes, como o HofOS | Sim |
| `HOFOS_MCP_TOKEN` | O Estagiário no HofOS | Sim |
| `SLACK_BOT_TOKEN` | O Estagiário no Slack | Sim |
| `SLACK_SIGNING_SECRET` | Confere se o pedido veio mesmo do Slack | Sim |
| `CLAUDE_MODEL`, `CLAUDE_EFFORT` | Modelo e esforço padrão do chat | Não |
| `ESTAGIARIO_TICKETS` | Canais de ticket | Não |
| `ESTAGIARIO_TIME` | Grupo do Slack que abre ticket ao ser marcado, aprova publicações e pode pedir pesquisa | Não |
| `APP_URL`, `ESCRITORIO_HOSTS` | Endereços do OS-Devs e do Escritório | Não |
| `PORT` | Porta do servidor | Não |
| `AGENTES_LIMITE_AUTOMATICO`, `AGENTES_LIMITE_TELA` | **Nada.** Sobraram do executor antigo e o código não lê | Não |

`GH_TOKEN`, `AGENTES`, `EQUIPE` e as demais não estão definidas: valem os padrões do código.

## As que mais se ajustam

| Variável | Exemplo | Efeito |
|---|---|---|
| `AGENTES` | `{"rapido":{"simultaneos":8}}` | Vagas e prazo por perfil |
| `AGENTES_MAX_SIMULTANEOS` | `12` | Total de Codex ao mesmo tempo (padrão 10) |
| `EQUIPE` | `{"frontend":{"vagas":3}}` | Vagas, modelo e esforço por papel |
| `EQUIPE_MAX_SIMULTANEOS` | `6` | Total de agentes da equipe (padrão 8) |
| `BRAIN_REFLECT` | `off` | Desliga a reflexão depois do chat |
| `ESTAGIARIO_PESQUISA` | `todos` | Quem pode pedir pesquisa no HofOS (padrão `time`; `off` desliga) |
| `ESTAGIARIO_RESUMO_SEMANAL` | `C0123@17:00` | Resumo da equipe de agentes, às sextas |

Mudar uma variável no Railway também gera um deploy, com a mesma pausa curta descrita em [Railway](railway.md).

## Variável nova no código

Leia em `src/config.ts`, documente no `.env.example` e nesta nota. Se for segredo do servidor, ponha em `SERVER_ONLY_SECRETS`, para não chegar aos agentes nem ao terminal.
