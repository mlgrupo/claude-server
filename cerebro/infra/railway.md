---
titulo: Railway
tags: [infra]
atualizado: 2026-12-26
---

# Railway

| Item | Valor |
|---|---|
| Workspace | Developers Reconecta (plano Pro) |
| Projeto | Habblaud \| Claude Server (nome antigo, mantido) |
| Ambiente | `production`, o único |
| Serviço | `claude-server`, o único |
| Origem | `mlgrupo/claude-server`, branch `main`, deploy automático |
| Build | `Dockerfile`, definido no `railway.json` |
| Região | `us-east4` |
| Réplicas | 1 ([por quê](../arquitetura/dados.md)) |
| Volume | `claude-server-volume` em `/data`, 5,6 GB usados de 50 GB |
| Conferência do deploy | `/health`, até 120 s |
| Se cair | Reinicia sozinho, até 10 vezes |
| Consumo médio em 24 h | 0,36 GB de memória e quase nada de CPU |

O painel pode mostrar o builder como Railpack. Vale o que está no `railway.json`.

## Endereços

| Endereço | Porta | O que é |
|---|---|---|
| `claude-server-production-bf2fccdc.up.railway.app` | 3000 | OS-Devs |
| `claude-server-production-6ab518c4.up.railway.app` | 4748 | Escritório |

Não há domínio próprio.

## O que acontece em um deploy

1. Push na `main`.
2. O Railway constrói a imagem.
3. O servidor antigo recebe o aviso e tem 8 segundos para encerrar.
4. O novo sobe e responde `/health`.

Serviço com volume fica **fora do ar por um instante** a cada deploy, mesmo com a conferência de saúde.

| O que estava rodando | O que acontece |
|---|---|
| Card da equipe | Volta para a fila e continua |
| Ticket do Slack | Continua de onde parou |
| Tarefa do chat | Se perde |
| Pedido do HofOS | Falha, e quem chamou precisa repetir |
| Terminal aberto | Encerra |

## O que tem na imagem

Node 22, Claude Code, Codex, Gemini CLI, Playwright com Chromium, PostgreSQL, Redis, `gh`, `tmux` e o Habblaud. O PostgreSQL e o Redis servem aos testes dos projetos, não ao OS-Devs.

## Melhoria sugerida: não reiniciar por causa de documentação

O Railway aceita uma lista de arquivos que disparam o deploy. No `railway.json`:

```json
"build": {
  "builder": "DOCKERFILE",
  "dockerfilePath": "Dockerfile",
  "watchPatterns": ["**", "!/cerebro/**", "!/docs/**", "!/.obsidian/**", "!/*.md"]
}
```

Não foi aplicada nem testada. As skills em `equipe/plugins` também são `.md`, mas fazem parte da imagem: não as exclua.

Veja também [Variáveis](variaveis.md) e [Operar](../guias/operar.md).
