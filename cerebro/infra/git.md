---
titulo: Git
tags: [infra]
atualizado: 2026-12-26
---

# Git

- **Repositório:** <https://github.com/mlgrupo/claude-server>
- **Visibilidade:** público
- **Branch principal:** `main`, sem proteção
- **CI:** não há
- **Autores nos commits:** `jsKahne`, `Reconecta` e `Habblaud Agent`

> **Todo push na `main` vai para produção.** O Railway constrói e reinicia o servidor na hora. Não existe ambiente de homologação.

## Como o trabalho entra

Até 20/12, os 35 commits foram direto para a `main`, sem pull request. Funciona, mas ninguém confere antes de ir ao ar. O caminho mais seguro:

1. Crie um branch: `git switch -c feat/minha-mudanca`.
2. Rode `npm run typecheck` e `npm test` ([Desenvolver](../guias/desenvolver.md)).
3. Abra um pull request e faça o merge em um horário calmo ([Operar](../guias/operar.md)).

Mensagens em português, com prefixo: `feat:`, `fix:`, `docs:`, `test:`. O corpo explica o motivo. É dele que saiu boa parte das [Decisões](../decisoes/decisoes.md).

## Branches

| Branch | Situação |
|---|---|
| `main` | Produção |
| `docs/cerebro` | Onde este cérebro nasceu |
| `equipe-kanban`, `estagiario-slack` | Já entraram na `main`. Podem ser apagados |

Nos repositórios dos **projetos** cadastrados, a equipe de agentes cria branches `os-devs/<nº>-<título>`. Os mais antigos começam com `habblaud/`.

## O que nunca vai para o commit

`.env`, `data/`, `node_modules/`, `dist/` e logs já estão no `.gitignore`. Como o repositório é público, vale também para o texto das notas: veja [Segurança](seguranca.md).

Em 26/12 o histórico inteiro foi varrido atrás de formatos conhecidos de chave (Anthropic, OpenAI, GitHub, Slack, Google, chave privada e banco com senha). Só apareceram valores falsos usados em testes.
