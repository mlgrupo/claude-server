---
titulo: Desenvolver
tags: [guia]
atualizado: 2026-12-26
---

# Desenvolver

## Rodar na sua máquina

Precisa de Node 22.

```sh
git clone https://github.com/mlgrupo/claude-server.git
cd claude-server
npm install
DATA_DIR=./data APP_PASSWORD=<12+ caracteres> API_TOKEN=<24+ caracteres> npm run dev
```

Abra <http://localhost:3000>.

**Atenção:** na sua máquina, o servidor usa o login do Claude Code que já está nela, e a tela **Contas** troca esse mesmo login. O chat também roda sem pedir aprovação: ele pode mexer nos seus arquivos.

## Conferir antes de enviar

```sh
npm run typecheck
npm test
```

**No Windows, 28 dos 106 testes falham** mesmo com o código certo (conferido em 26/12, no commit `81b3712`):

| Arquivo | Falhas | Motivo |
|---|---|---|
| `src/equipe/fluxo.test.ts` | 23 | O teste monta uma configuração do git com o caminho do Windows, e as barras invertidas a quebram |
| `src/cerebro.test.ts` | 4 | O mesmo |
| `src/tickets.test.ts` | 1 | O teste lê um arquivo enquanto o código o renomeia, e o Windows não deixa (`EPERM`) |

Trocando as barras por `/` na linha `const raiz = …` dos dois primeiros, eles passam (4 de 4 e 28 de 28). A correção não foi aplicada. O resultado em Linux ainda não foi conferido.

## Mudanças comuns

| Quero… | Mexa em |
|---|---|
| Criar ou ajustar um perfil da API | `src/agentes.ts` e a tabela do README. Só vagas ou prazo: variável `AGENTES` |
| Mudar o que um papel da equipe faz | Instruções em `src/equipe/papeis.ts` |
| Dar uma ação nova aos agentes do kanban | `src/equipe/ferramentas.ts`, tratando o efeito em `fluxo.ts` |
| Mudar como o Estagiário fala | Instruções em `src/tickets.ts` e `src/estagiario.ts` |
| Pedir uma permissão nova no Slack | `slack/manifest.json`, e reinstalar o app |
| Criar uma tela | `public/`, com o endereço `#/` em `app.js`, conferindo no celular |
| Criar uma variável | [Variáveis](../infra/variaveis.md) |

## Regras que não se quebram

- Texto de fora (lead, clínica, Slack) nunca vai para um agente com ferramentas.
- O servidor não pode perder trabalho em um reinício: grave antes de agir.
- Não aumente as réplicas: o estado está em arquivos.
- Não renomeie nada da lista de [nomes antigos](../projeto/glossario.md).
- Antes de enviar para a `main`, lembre que ela é a produção: [Git](../infra/git.md).
