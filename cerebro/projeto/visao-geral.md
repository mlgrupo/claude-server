---
titulo: Visão geral
tags: [projeto]
atualizado: 2026-12-26
---

# Visão geral

O OS-Devs é um servidor que mantém agentes de IA trabalhando sozinhos para a Reconecta. Ele roda em um único container no Railway e faz cinco trabalhos:

| Parte | O que faz | Quem usa | Assinatura |
|---|---|---|---|
| **Chat e terminal** | O Claude executa qualquer tarefa no servidor, sem pedir aprovação, e guarda o que aprendeu | Devs | Claude |
| **Equipe de desenvolvimento** | Um kanban: o card vira missão, código, teste e publicação na `main`. Se quebrar, ela desfaz | Devs | Claude |
| **Agentes especializados** | Uma API que o HofOS chama para análises, resumos, roteiros e o chat interno | HofOS | ChatGPT/Codex |
| **Estagiário** | No Slack: recebe tickets, assume o pedido quando o marcam, chama para revisar e pesquisa no HofOS | Empresa toda | ChatGPT/Codex |
| **Escritório** | Mostra os agentes trabalhando ao vivo, em pixel art | Devs | Não usa |

As duas assinaturas são separadas. Se a do Codex para, param o HofOS e o Estagiário, mas o chat e a equipe continuam, e vice-versa.

## Como as partes se ligam

```
Slack ──ticket──► Estagiário ──► task no HofOS
                      └────────► card no Backlog ──(pessoa arrasta ou autonomia)──► Equipe ──► PR ──(pessoa aprova)──► main
HofOS ──POST /api/v1/agentes/executar──► fila por perfil ──► Codex isolado ──► resposta
Navegador ──► chat / terminal / kanban ──► Claude
```

## Tecnologia

Node 22, TypeScript, Express 5, Claude Agent SDK, Codex CLI, `node-pty` e WebSocket no terminal, Playwright nos testes de tela. O front é JavaScript puro em `public/`, sem etapa de build. Não há banco de dados: tudo fica em arquivos no volume `/data`.

## Princípios que explicam o resto

1. **Uma pessoa decide o começo e o fim.** Nada sai do Backlog nem entra na `main` sem alguém.
2. **Texto de terceiros nunca chega a um agente com ferramentas.** HofOS e Slack usam o Codex sem shell.
3. **Um reinício não pode perder trabalho.** Cards e tickets gravam cada etapa em disco.
4. **As regras são conferidas pelo servidor**, não pela boa vontade do agente.

Os motivos estão em [Decisões](../decisoes/decisoes.md). O próximo passo é a [Estrutura do código](../arquitetura/estrutura-do-codigo.md).
