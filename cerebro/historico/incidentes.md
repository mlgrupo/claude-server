---
titulo: Incidentes
tags: [historico, incidentes]
atualizado: 2026-12-26
---

# Incidentes

## 23 a 25/12/2026: agentes do HofOS parados por 68 horas

**Situação:** voltou a funcionar. A causa **não foi confirmada**.

| | Horário (UTC) | Horário de Brasília |
|---|---|---|
| Começo dos erros | 23/12, 02:02 | 22/12, 23:02 |
| Último erro | 25/12, 22:33 | 25/12, 19:33 |
| Primeira resposta certa | 25/12, 23:00 | 25/12, 20:00 |

**O que aconteceu.** Os pedidos terminavam em poucos segundos com `Codex terminou com código 1`, e o HofOS recebia 502. Em 10 amostras de 45 minutos tiradas do log dentro do período, nenhum pedido deu certo. As funções de IA do HofOS que usam este servidor ficaram sem resposta. O Estagiário usa o mesmo Codex, então provavelmente também foi afetado; isso não foi conferido.

**O que se sabe:**

- O último deploy tinha sido quase 22 horas antes, e nenhum foi feito durante a parada. Não foi mudança de código.
- O serviço voltou sem deploy.
- Alguns erros traziam falha de conexão com o serviço do Codex.
- O servidor não classificou a falha como login vencido, que teria voltado como 503 `sem_assinatura_codex`.

**Hipóteses, da mais para a menos provável:**

1. O limite de uso da assinatura acabou e depois renovou, ou alguém trocou a conta na tela **Contas**.
2. O serviço da OpenAI ficou instável para essa conta.

**Por que ninguém viu:**

- O `/health` só diz que o servidor está de pé, e continuou verde.
- O log guarda apenas o `stderr` do Codex, que quase sempre veio vazio. O motivo provavelmente estava nos eventos do `stdout`, que `eventosDeDiagnosticoCodex` reduz ao tipo.

**O que falta fazer:**

- [ ] Perguntar ao time se alguém trocou a conta do Codex em 25/12, por volta das 20h.
- [ ] Conferir o histórico de uso da conta ChatGPT no período.
- [ ] Guardar no log a mensagem de erro do `stdout`, sem o conteúdo do pedido.
- [ ] Avisar no Slack quando muitos pedidos seguidos falharem.
- [ ] Rever a decisão de não ter plano B ([Decisões](../decisoes/decisoes.md), item 8).

## Dezembro de 2026: fila do `rapido` cheia

**Situação:** em aberto. Visto em 22, 23, 24 e 26/12.

O HofOS manda pedidos em rajadas. Com 6 vagas e 12 lugares na fila, os seguintes são recusados com 429 `fila_cheia`. Em uma amostra de 45 minutos do dia 22/12, 154 de 697 pedidos foram recusados. Não sabemos se o HofOS tenta de novo.

Como aliviar: [Operar](../guias/operar.md).

## 14/11/2026: pedido executado duas vezes

**Situação:** resolvido em `934f5f0`. O mesmo POST chegou duas vezes, a segunda 0,8 s depois da resposta da primeira. Agora a repetição devolve o resultado guardado.

## Como registrar um novo

Situação, horários, o que aconteceu, o que se sabe, hipóteses separadas dos fatos e o que falta fazer. Sem nome de cliente e sem trecho de log.
