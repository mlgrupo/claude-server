---
titulo: Integrações
tags: [arquitetura]
atualizado: 2026-12-26
---

# Integrações

| Sistema | Direção | Como | Se cair |
|---|---|---|---|
| **HofOS → OS-Devs** | Entra | `POST /api/v1/agentes/executar`, com um token de `CLIENT_TOKENS` | As funções de IA do HofOS que usam este servidor falham |
| **OS-Devs → HofOS** | Sai | MCP do HofOS, com `HOFOS_MCP_TOKEN` | Os tickets esperam e tentam de novo |
| **Slack** | Os dois | Eventos, comando `/ticket` e botões. App em `slack/manifest.json` | O Estagiário fica mudo |
| **GitHub** | Sai | `git` e `gh` no servidor | A equipe não entrega nem publica |
| **Claude** | Sai | Assinatura ativa em **Contas** | Param o chat e a equipe |
| **ChatGPT/Codex** | Sai | Assinatura ativa em **Contas** | Param o HofOS e o Estagiário |
| **Gemini** | Sai | Chave do AI Studio, só para uso no terminal | Nada automático depende dele |
| **Webhooks do kanban** | Os dois | Token na entrada, assinatura HMAC na saída | A saída tenta 6 vezes em cerca de 2h40 |

## Perfis que atendem o HofOS

| Perfil | Vagas | Prazo | Uso |
|---|---|---|---|
| `rapido` | 6 | 2 min | Análise de conversa, comprovantes, posts |
| `analista` | 3 | 5 min | Resumo de call, atendimento, tráfego |
| `estrategista` | 2 | 10 min | Roteiros, campanhas, relatórios |
| `hofos-ai` | 3 | 5 min | Chat da equipe no HofOS |
| `editor-de-video` | 2 | 10 min | Edição de vídeo |
| `estagiario` | 2 | 2 min | Slack |

O total ao mesmo tempo é 10, e a fila automática de cada perfil aceita o dobro das vagas. São os padrões do código: a variável `AGENTES` pode mudá-los.

## O que o Estagiário pode fazer no HofOS

Nas tasks: buscar, ver, criar e comentar. Ele não muda status nem conclui.

Na pesquisa e na rotina de erros, só consultas. `src/pesquisa.ts` aceita uma ferramenta se o HofOS a declara como só leitura **e** se o nome começa com um verbo de leitura, menos as de credencial, webhook e senha. Ele enxerga o que enxerga a pessoa dona da chave `HOFOS_MCP_TOKEN`.

Para mudar o formato da resposta da API, combine antes com quem cuida do HofOS: ele lê os eventos `system/init` e `result` que o servidor imita. O passo a passo de cada caminho está em [Fluxos](fluxos.md).
