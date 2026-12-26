---
titulo: Estrutura do código
tags: [arquitetura]
atualizado: 2026-12-26
---

# Estrutura do código

Um processo Node só (`src/server.ts`) serve a API, o front, o terminal, o kanban e o portão do Escritório.

## `src/`

| Área | Arquivos | Papel |
|---|---|---|
| Entrada | `server.ts` | Ordem de subida, rotas e desligamento |
| | `config.ts` | Lê todas as variáveis e decide quais segredos cada processo filho enxerga |
| | `auth.ts` | Login, cookie, tokens, CSRF, passe do Escritório e links assinados |
| Chat | `runner.ts` | Roda o Claude pelo Agent SDK e, ao fim, a reflexão |
| | `store.ts` | Conversas em JSON |
| | `brain.ts` | Memória em `/data/brain`, versionada com git |
| | `cerebro.ts` | Mapa de notas, junto com os cofres dos projetos |
| | `terminal.ts`, `files.ts` | Terminal web e download de arquivos |
| Agentes da API | `agentes.ts` | Perfis, fila, prioridades, repetição de pedido e painel |
| | `codex-agente.ts` | Executa `codex exec` isolado |
| | `contas.ts`, `conta-cli.ts` | Troca de conta do Claude, do Codex e do Gemini |
| | `limites.ts` | Freios de memória, processos e processadores |
| Slack | `slack.ts` | Assinatura, eventos e chamadas ao Slack |
| | `estagiario.ts` | Conversa, e a escolha entre responder, assumir e pesquisar |
| | `formulario.ts` | Janela do `/ticket` e aba Início |
| | `tickets.ts` | Vida do ticket, tentativas e avisos |
| | `revisao.ts` | Pedido de revisão na thread, com os botões de aprovar e pedir ajuste |
| | `pesquisa.ts`, `relatorio.ts` | Pesquisa no HofOS, só leitura, e o HTML que sai dela |
| | `tarefas.ts` | Chamadas ao HofOS |
| | `quadro.ts` | Ponte entre os tickets e o kanban |
| Dados | `backup.ts` | Cópia diária em `/data/backups` |
| Escritório | `escritorio.ts` | Sobe o Habblaud e o portão |

## `src/equipe/` (o kanban)

| Arquivo | Papel |
|---|---|
| `tipos.ts` | Colunas, estados e formatos |
| `fluxo.ts` | O cérebro do kanban: quem trabalha agora e para onde o card vai |
| `papeis.ts` | Os papéis, as vagas, as instruções e as skills de cada um |
| `executor.ts` | Abre a sessão do Claude de cada etapa |
| `ferramentas.ts` | O que o agente pode fazer no card: comentar, perguntar, anexar print, entregar |
| `repos.ts` | Clones, worktrees, branches, pull requests e publicação |
| `autonomia.ts` | O que pode ser publicado sem uma pessoa |
| `vigia.ts` | Confere se a publicação quebrou o sistema |
| `rotinas.ts` | Trabalho que o sistema procura sozinho, e o resumo da semana |
| `memoria.ts` | Mapa, ambiente, decisões e entregas de cada projeto |
| `loja.ts` | Gravação em disco |
| `rotas.ts`, `webhooks.ts` | API do kanban e avisos para fora |

## Outras pastas

| Pasta | O que tem |
|---|---|
| `public/` | Front em JavaScript puro, sem build. `app.js` é a base; `equipe.js`, `tickets.js` e `cerebro.js` são telas |
| `equipe/plugins/` | Skills de terceiros copiadas para cá. Origem e licença em [equipe/README.md](../../equipe/README.md) |
| `brain-template/` | Semente do `/data/brain` em uma instalação nova |
| `escritorio/` | Ajuste aplicado no Habblaud durante o build |
| `slack/` | Manifesto do app do Slack |
| `bin/` | Comandos disponíveis no container |
| `docs/superpowers/` | Especificação e plano da migração para o Codex |

## Endereços

Grupos de rotas em `src/server.ts`. A lista de uso está no [README](../../README.md).

| Rota | Quem acessa |
|---|---|
| `/health` | Pública |
| `/api/slack/*` | Slack, com assinatura conferida |
| `/api/webhooks/kanban` | Outros sistemas, com token próprio |
| `/api/v1/agentes/*` | HofOS (`CLIENT_TOKENS`), senha ou `API_TOKEN` |
| `/api/*` | Login web ou `API_TOKEN` |
| `/prints/*`, `/anexos/*` | Quem tem o link |
| `/escritorio` | Login web |

As telas usam o endereço depois do `#`: `#/`, `#/tarefas`, `#/projetos`, `#/tickets`, `#/terminal`, `#/contas`, `#/cerebro`, `#/agentes`, `#/escritorio`.

## Cuidados ao mexer

- **Celular:** o limite de 820 px está em `public/style.css`, `public/equipe.css`, `public/tickets.css` e `public/app.js`. Mude nos quatro juntos.
- **Playwright:** a versão do `Dockerfile` precisa ser a mesma do `package.json`.
- **Habblaud:** está preso a um commit no `Dockerfile`. Ao atualizar, confira se `escritorio/perguntas.patch` ainda se aplica.

Veja também [Fluxos](fluxos.md) e [Dados](dados.md).
