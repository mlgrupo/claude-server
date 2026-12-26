---
titulo: Estado atual e pendências
tags: [projeto, pendencias]
atualizado: 2026-12-26
---

# Estado atual e pendências

Foto de **26/12/2026**. Atualize ou apague cada item quando mudar.

## Em produção

- Código: `81b3712`, o último commit da `main` antes deste cérebro. Último deploy em 22/12, com sucesso.
- Agentes do HofOS voltaram a responder em 25/12, depois de quase três dias com falha total ([incidente](../historico/incidentes.md)).

## Pendências

| Prioridade | O quê | Por quê | Caminho |
|---|---|---|---|
| Alta | Descobrir a causa da parada de 23 a 25/12 e criar um alerta | A parada durou 68 h e o `/health` continuou verde | [Incidentes](../historico/incidentes.md) |
| Alta | Registrar o motivo real quando o Codex falha | O log só guarda o `stderr`. Os eventos de erro do `stdout` são reduzidos ao tipo | `src/codex-agente.ts` e `eventosDeDiagnosticoCodex` em `src/agentes.ts` |
| Alta | Decidir se o repositório continua público | O README descreve a operação e o endereço de produção | Um administrador muda em *Settings* no GitHub |
| Média | Dar mais folga à fila do `rapido` | Pedidos do HofOS são recusados com 429 nos picos | Variável `AGENTES`, sem mexer no código: [Operar](../guias/operar.md) |
| Alta | Fazer o merge de `feat/autonomia` e ligar o que ela traz | Tudo vem desligado: autonomia, endereço de saúde e rotinas são por projeto | Tela **Projetos**, começando por um projeto pequeno |
| Média | Ligar *Wait for CI* no Railway | Sem isso, um push na `main` vai para produção mesmo com teste quebrado | *Settings* do serviço no Railway |
| Média | Ligar o backup do volume no Railway | A cópia diária mora no mesmo volume | [Dados](../arquitetura/dados.md) |
| Média | Fazer a pesquisa sobreviver a um deploy | Hoje ela se perde, e a pessoa pede de novo | `criarPesquisador`, em `src/estagiario.ts` |
| Média | Não fazer deploy quando só muda documentação | Todo push reinicia o servidor | `build.watchPatterns` no `railway.json`: [Railway](../infra/railway.md) |
| Baixa | Apagar `AGENTES_LIMITE_AUTOMATICO` e `AGENTES_LIMITE_TELA` do Railway | O código não lê mais nenhuma das duas | [Variáveis](../infra/variaveis.md) |
| Baixa | Apagar os branches `equipe-kanban` e `estagiario-slack` | Já estão inteiros na `main` | [Git](../infra/git.md) |

## Não verificado

- Se este repositório está cadastrado em um projeto do OS-Devs, o que o faria aparecer na tela Cérebro.
- A pesquisa, a revisão e a rotina de erros contra o Slack e o HofOS de verdade: os testes usam respostas prontas.
- Como o servidor acessa o GitHub: a variável `GH_TOKEN` não existe no Railway, então o acesso deve vir de `gh auth login` feito no Terminal.
