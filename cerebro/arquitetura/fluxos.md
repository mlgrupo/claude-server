---
titulo: Fluxos
tags: [arquitetura]
atualizado: 2026-12-26
---

# Fluxos

## 1. Conversa no chat

1. A mensagem chega em `/api/chat` (acompanhada ao vivo) ou `/api/ask` (espera a resposta).
2. `runner.ts` abre uma sessão do Claude em `/data/workspace`, com o índice do cérebro no prompt e sem pedir aprovação.
3. Ao terminar, uma cópia da sessão faz a reflexão: grava o que aprendeu em `/data/brain`. Ela não tem Bash nem internet e para em 15 minutos.

Um deploy no meio encerra a tarefa do chat. Ela não volta sozinha.

## 2. Pedido do HofOS

1. `POST /api/v1/agentes/executar`, com o token do sistema.
2. O perfil vem de `agente`, da função (`feature`) ou do porte (`nivel`), nessa ordem.
3. Sem assinatura ativa, volta 503. Fila cheia ou demorada, volta 429. O que uma pessoa pediu na tela (`origem: tela`) passa na frente do automático.
4. `codex-agente.ts` roda um `codex exec` em uma pasta temporária vazia, sem ferramentas, e apaga tudo no fim.
5. A resposta sai no formato que o HofOS já lia quando o modelo era o Claude.

O mesmo cliente com o mesmo `id` recebe a mesma resposta por 5 minutos.

| Código | Motivo | Significa |
|---|---|---|
| 429 | `fila_cheia`, `fila_demorada` | Sem vaga agora |
| 502 | `falha` | O Codex terminou com erro |
| 503 | `sem_assinatura_codex` | Precisa entrar de novo em **Contas** |
| 503 | `troca_conta_codex`, `codex_indisponivel`, `desligando` | Momento de troca de conta, binário ausente ou deploy |
| 504 | `tempo_esgotado` | Passou do prazo do perfil |

## 3. Card no kanban

```
Backlog ─(pessoa*)─► Orquestrador ─► Desenvolvimento ─► Testes ─► Sua aprovação ─(pessoa*)─► Concluído
                         ▲                  ▲             │              │
                         └── ajuste pedido ─┼─────────────┼──────────────┘
                                            └─ reprovado ─┘
```

`*` Com autonomia ligada no projeto, o começo não espera ninguém e, no nível mais alto, a publicação de baixo risco também não. Quem marca o Estagiário num pedido também faz o card começar.

- **Quem anda:** o estado mora no card. A cada 15 segundos, e a cada mudança, `fluxo.ts` olha os cards e começa o que tiver vaga.
- **Orquestrador:** lê o código, escreve a missão e divide em subtarefas. Não edita código.
- **Desenvolvimento:** frontend e backend começam juntos, com o contrato da rota escrito nas duas subtarefas.
- **Testes:** só aprova com todos os critérios avaliados. Print, só se a tela mudou.
- **Entrega:** o servidor publica a branch `os-devs/<nº>-<título>` e abre um PR por repositório.
- **Aprovação:** o servidor põe o código por cima da `main` atual e faz o push pelas travas do repositório. Com vários repositórios, ensaia os outros antes de publicar o primeiro.
- **Recusa do repositório:** volta para os devs com a saída. Não conta como reprovação do Tester.
- **Depois de publicar:** por 15 minutos, `vigia.ts` confere o endereço de saúde e os testes do GitHub no commit. Quebrou, o servidor publica um commit que desfaz a mudança e devolve o card aos devs. Se a mudança mexe no banco, se falta o endereço de saúde, se parte entrou por fora ou se dois cards foram publicados quase juntos, ele não desfaz: para e chama uma pessoa. Desfazer mexe só na última publicação do card.

O que faz um card parar: risco alto num card que começou sozinho, 3 reprovações, mais de 3 reinícios do servidor na mesma etapa, falta de acesso ao GitHub, `main` protegida ou uma dúvida sobre o pedido.

## 4. Ticket do Slack

1. Entra pelo `/ticket`, pelo canal de tickets ou quando marcam alguém do time.
2. É gravado em disco antes de qualquer outra coisa.
3. O Codex lê e decide: pedido, pergunta ou conversa. Na dúvida, pergunta.
4. Um pedido vira task no HofOS **e** card no Backlog. Cada etapa feita fica marcada, para não duplicar.
5. Falhou, tenta de novo depois de 1, 5, 15, 60 e 180 minutos.
6. Com o card concluído e o código na `main`, ou a task concluída no HofOS, ele avisa na thread.

## 5. Marcaram o Estagiário

```
@Estagiário na thread ─► lê a conversa e decide
   ├─ pergunta ─► responde
   ├─ pesquisa ─► consulta o HofOS (só leitura) ─► HTML na thread
   └─ pedido ───► task + card, que já começa ─► pronto e testado
                                                   │
      quem marcou, se for do time; senão, o grupo ◄┘
         ├─ Aprovar e publicar ─► main ─► vigia ─► avisa que está no ar
         └─ Pedir ajuste ─► volta para a equipe
```

- **Só o botão publica,** e só para quem é do grupo `ESTAGIARIO_TIME`. Texto na conversa nunca publica.
- **Pesquisa:** o modelo pede uma consulta por escrito, o servidor confere se é leitura e a faz. São até 8 rodadas e 40 consultas. O resultado não fica no disco.
- **Se o servidor reiniciar:** o pedido continua de onde parou, e a pesquisa recomeça uma vez.

## 6. Rotinas

A cada 10 minutos, `rotinas.ts` vê se está na hora de criar o card de cada rotina ligada no projeto. Enquanto o card anterior está aberto, não cria outro, e um projeto não ganha duas rotinas semanais no mesmo dia.

## 7. Escritório

`/escritorio` emite um passe que vale 60 segundos e um uso só. O domínio do Escritório troca o passe por um cookie, e o portão (4748) confere esse cookie em toda requisição antes de repassar ao Habblaud, que só escuta dentro do container.

Os detalhes de uso estão no [README](../../README.md). Os motivos, em [Decisões](../decisoes/decisoes.md).
