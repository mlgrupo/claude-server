---
titulo: Segurança
tags: [infra]
atualizado: 2026-12-26
---

# Segurança

A regra que resume tudo: **a senha e o `API_TOKEN` equivalem a um terminal no servidor**, com acesso às contas guardadas nele. A lista completa está na seção *Segurança* do [README](../../README.md).

## Quem alcança o quê

| Quem | Entra com | Pode |
|---|---|---|
| Dev | Senha | Tudo |
| Script interno | `API_TOKEN` | Tudo pela API |
| HofOS | Token em `CLIENT_TOKENS` | Só chamar os agentes, que não têm ferramentas |
| Outro sistema | Token do webhook | Só criar card no Backlog |
| Pessoa no Slack | Conta do Slack | Conversar, abrir ticket e, marcando o Estagiário, **fazer a equipe começar** |
| Pessoa do grupo `ESTAGIARIO_TIME` | Conta do Slack | Também aprovar a publicação e pedir pesquisa |
| Quem tem o link de um anexo | O link | Ver aquele arquivo, **sem login** e sem prazo |
| Quem tem o link de um print de webhook | O link | Ver aquele print, por 7 dias |

## O que cada agente enxerga

- **Chat e terminal:** tudo, menos os segredos do servidor.
- **Equipe:** o repositório e as variáveis **de teste** do projeto. Não recebe o `GH_TOKEN`: quem faz o push é o servidor.
- **Codex do HofOS e do Estagiário:** só o texto do pedido. Na pesquisa, também o que o servidor consultou para ele.

## O que ficou mais exposto com a autonomia

- **Qualquer colega no Slack faz um agente com terminal trabalhar** ao marcar o Estagiário. Convidados, gente de fora e canais compartilhados com outra empresa continuam sem atendimento, e nada vai para a `main` sem o clique de alguém do time.
- **A rotina de erros leva a mensagem do erro para um agente com terminal.** Ela pode ter texto digitado por terceiros. Vai marcada como dado, com os segredos cobertos, e nada disso é publicado sem uma pessoa aprovar, em nenhum nível de autonomia.
- **O relatório da pesquisa tem dados de clientes.** Ele fica na conversa em que foi pedido: quem está no canal vê.

## Cuidados do dia a dia

- Cadastre em **Projetos** só repositórios em que você confia e só credenciais de teste.
- Alguém saiu da equipe: remova a conta dessa pessoa em **Contas** e troque a senha.
- Um segredo vazou: troque no Railway. O deploy que isso gera já aplica o valor novo.
- Este repositório é público. Não escreva aqui valores, nomes de clientes nem trechos de log: o log de produção traz nomes de clínicas.
