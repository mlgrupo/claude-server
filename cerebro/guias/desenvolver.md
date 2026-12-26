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

São 127 testes, e todos passam no Windows (26/12). O `src/equipe/fluxo.test.ts` usa git de verdade e leva pouco mais de um minuto. Em Linux, quem roda é a CI, a cada pull request.

## Mudanças comuns

| Quero… | Mexa em |
|---|---|
| Criar ou ajustar um perfil da API | `src/agentes.ts` e a tabela do README. Só vagas ou prazo: variável `AGENTES` |
| Mudar o que um papel da equipe faz | Instruções em `src/equipe/papeis.ts` |
| Dar uma ação nova aos agentes do kanban | `src/equipe/ferramentas.ts`, tratando o efeito em `fluxo.ts` |
| Mudar como o Estagiário fala | Instruções em `src/tickets.ts`, `src/estagiario.ts` e `src/revisao.ts` |
| Mudar o que publica sem aprovação | `src/equipe/autonomia.ts`. A lista é curta de propósito |
| Criar uma rotina | `src/equipe/rotinas.ts`, o tipo em `tipos.ts` e a tela em `public/equipe.js` |
| Pedir uma permissão nova no Slack | `slack/manifest.json`, e reinstalar o app |
| Criar uma tela | `public/`, com o endereço `#/` em `app.js`, conferindo no celular |
| Criar uma variável | [Variáveis](../infra/variaveis.md) |

## Regras que não se quebram

- Texto de fora (lead, clínica) nunca vai para um agente com ferramentas. As duas exceções, decididas, estão em [Segurança](../infra/seguranca.md): o pedido de um colega no Slack e a mensagem de um erro de produção.
- O servidor não pode perder trabalho em um reinício: grave antes de agir.
- Não aumente as réplicas: o estado está em arquivos.
- Não renomeie nada da lista de [nomes antigos](../projeto/glossario.md).
- Antes de enviar para a `main`, lembre que ela é a produção: [Git](../infra/git.md).
