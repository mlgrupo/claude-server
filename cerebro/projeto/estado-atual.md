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
| Média | Criar CI (typecheck e testes) | Um push na `main` vai direto para produção, sem conferência | GitHub Actions em Linux |
| Média | Não fazer deploy quando só muda documentação | Todo push reinicia o servidor | `build.watchPatterns` no `railway.json`: [Railway](../infra/railway.md) |
| Baixa | Corrigir os testes no Windows | 28 de 106 falham por causa do sistema, não do produto | [Desenvolver](../guias/desenvolver.md) |
| Baixa | Apagar `AGENTES_LIMITE_AUTOMATICO` e `AGENTES_LIMITE_TELA` do Railway | O código não lê mais nenhuma das duas | [Variáveis](../infra/variaveis.md) |
| Baixa | Apagar os branches `equipe-kanban` e `estagiario-slack` | Já estão inteiros na `main` | [Git](../infra/git.md) |

## Não verificado

- Se este repositório está cadastrado em um projeto do OS-Devs, o que o faria aparecer na tela Cérebro.
- Se os testes passam por inteiro em Linux, o sistema de produção.
- Como o servidor acessa o GitHub: a variável `GH_TOKEN` não existe no Railway, então o acesso deve vir de `gh auth login` feito no Terminal.
