---
titulo: Dados
tags: [arquitetura]
atualizado: 2026-12-26
---

# Dados

Não há banco de dados. Tudo que precisa durar fica no volume `/data`; o resto do container some a cada deploy.

| Caminho | O que guarda | Se perder |
|---|---|---|
| `/data/app` | Conversas do chat | Perde o histórico |
| `/data/app/equipe` | Cards, prints, projetos, webhooks e variáveis de teste | Perde o kanban |
| `/data/app/tickets` | Tickets do Slack. Os resolvidos ficam 30 dias | Tickets em andamento param |
| `/data/app/anexos` | Arquivos dos tickets | Links quebram |
| `/data/brain` | Memória dos agentes, com histórico em git | Os agentes esquecem |
| `/data/brain/projetos/<id>` | `mapa`, `ambiente`, `decisoes` e `entregas` de cada projeto | A equipe perde o contexto do projeto |
| `/data/contas` | Logins guardados do Claude, do Codex e do Gemini | É preciso entrar de novo |
| `/data/home` | Pasta do usuário: sessões, logins em uso, configuração do git | É preciso entrar de novo |
| `/data/workspace` | Área de trabalho do chat | Perde o que não foi para o GitHub |
| `/data/workspace/projetos` | Clones e worktrees da equipe | É refeito a partir do GitHub |
| `/data/agentes` | Pastas temporárias do Codex e a última leitura de uso da assinatura Claude | Nada importante |

Não encontrei rotina de backup do volume no código. Se existe uma no Railway, registre em [Railway](../infra/railway.md).

## Os três "cérebros"

| Qual | Onde | Quem escreve | Quem lê |
|---|---|---|---|
| Do projeto (este) | `cerebro/` no GitHub | Pessoas e agentes, por commit | Todo mundo |
| Do servidor | `/data/brain` | O Claude, sozinho | Chat e equipe |
| Semente | `brain-template/` | Raramente muda | Só uma instalação nova |

## Regras que o código segue

- Os arquivos são escritos ao lado e depois renomeados, para uma queda no meio não corromper nada.
- Segredos ficam em arquivos `600`.
- Os pedidos do HofOS não deixam transcrição no disco.
- Um processo só escreve em `/data`. Por isso o serviço tem **uma réplica**: duas ao mesmo tempo poderiam corromper o estado.
