---
titulo: Operar
tags: [guia]
atualizado: 2026-12-26
---

# Operar

## Antes de um deploy

Abra `https://claude-server-production-bf2fccdc.up.railway.app/health`:

```json
{ "ok": true, "running": 0, "agentes": 0, "equipe": 0 }
```

`running` são tarefas do chat, `agentes` são pedidos do HofOS e do Estagiário, `equipe` são agentes do kanban. Com os dois primeiros em zero, a pausa quase não é sentida. As madrugadas têm menos pedidos.

`ok: true` **não** quer dizer que os agentes estão respondendo. Para isso, veja `#/agentes`.

## Algo parou

| Sintoma | Veja primeiro | Costuma resolver |
|---|---|---|
| Funções de IA do HofOS sem resposta | `#/agentes`: erros seguidos? | Conferir ou trocar a conta do Codex em **Contas** |
| 503 `sem_assinatura_codex` | **Contas** | Entrar de novo no Codex com uma conta ChatGPT. Chave de API não serve |
| 502 `Codex terminou com código 1` em tudo | [Incidente de 23/12](../historico/incidentes.md) | Testar outra conta. No **Terminal**, rodar `codex exec --skip-git-repo-check "oi"` mostra o motivo |
| 429 `fila_cheia` | `#/agentes`: fila do perfil | Dar mais vagas, abaixo |
| Chat e equipe parados, HofOS normal | **Contas** | Limite ou login do Claude |
| Card parado com erro | O card, em *Trabalho dos agentes* | *Tentar de novo* |
| Card não publica | O motivo no card | Acesso ao GitHub: `gh auth status` no **Terminal** |
| Estagiário mudo | `GET /api/estagiario` e os logs | Ele foi convidado para o canal? O Codex responde? |
| Tela Cérebro sem as notas de um projeto | **Projetos** | O repositório precisa estar cadastrado e ter `.obsidian/` na raiz |

## Dar mais vagas ao `rapido`

No Railway, crie a variável:

```
AGENTES={"rapido":{"simultaneos":8}}
```

A fila automática sobe junto, para 16. O total de todos os perfis continua limitado a 10 (`AGENTES_MAX_SIMULTANEOS`). Mais vagas também gastam a assinatura mais rápido: suba aos poucos.

## Logs

No painel do Railway, em *Deployments → View logs*, ou com a CLI:

```sh
railway link
railway logs --since 2h | grep "→ erro"
```

Cada linha de agente traz perfil, assunto, empresa, resultado e tempos. **Ela tem nome de cliente**: não cole em lugar público.

## Voltar uma versão

Em *Deployments*, escolha o anterior e use *Rollback*, ou faça `git revert` na `main`. O volume `/data` não volta junto: se a versão nova mudou o formato de um arquivo, confira antes.
