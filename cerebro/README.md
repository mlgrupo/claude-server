---
titulo: Cérebro do OS-Devs
tags: [indice]
atualizado: 2026-12-26
---

# Cérebro do OS-Devs

O que o projeto é, como funciona, onde roda, o que já foi feito e por que cada escolha foi feita. Serve para quem está chegando, para quem vai mexer no código e para os agentes que trabalham neste repositório.

## Por onde começar

| Se você quer… | Leia |
|---|---|
| Entender o projeto em 5 minutos | [Visão geral](projeto/visao-geral.md) |
| Saber o que está pendente ou com problema | [Estado atual](projeto/estado-atual.md) |
| Decifrar um nome (Habblaud, Esteira, worktree…) | [Glossário](projeto/glossario.md) |
| Achar onde fica cada coisa no código | [Estrutura do código](arquitetura/estrutura-do-codigo.md) |
| Seguir um pedido do começo ao fim | [Fluxos](arquitetura/fluxos.md) |
| Saber o que é guardado e onde | [Dados](arquitetura/dados.md) |
| Ver com quais sistemas ele conversa | [Integrações](arquitetura/integracoes.md) |
| Trabalhar no repositório | [Git](infra/git.md) |
| Entender a hospedagem e o deploy | [Railway](infra/railway.md) |
| Conferir as variáveis de ambiente | [Variáveis](infra/variaveis.md) |
| Saber quem pode o quê e os riscos | [Segurança](infra/seguranca.md) |
| Saber por que algo é assim | [Decisões](decisoes/decisoes.md) |
| Ver o que já foi feito, em ordem | [Linha do tempo](historico/linha-do-tempo.md) |
| Ver o que já deu errado em produção | [Incidentes](historico/incidentes.md) |
| Rodar na sua máquina e testar | [Desenvolver](guias/desenvolver.md) |
| Resolver um problema em produção | [Operar](guias/operar.md) |

O manual de uso (telas, API, webhooks, Slack) está no [README do projeto](../README.md), e a instalação do zero, no [README-INSTALAR](../README-INSTALAR.md). O cérebro não repete esses textos: aponta para eles.

## Como manter

- **Mudou o código, muda a nota no mesmo commit.** Uma decisão nova entra em [Decisões](decisoes/decisoes.md), e uma falha em produção, em [Incidentes](historico/incidentes.md).
- **Decisão antiga não se apaga.** Marque como substituída e aponte para a nova: o motivo antigo evita repetir o erro.
- **Separe fato de hipótese.** Se ninguém confirmou, escreva "hipótese".
- **Este repositório é público.** Nada de senha, token, nome de cliente ou de clínica, e-mail pessoal ou trecho de log.
- **Links em markdown com caminho relativo** (`[texto](pasta/nota.md)`), que funcionam no GitHub, no Obsidian e na tela Cérebro. O `[[link]]` não abre no GitHub.

## Onde ler

- **GitHub:** esta pasta.
- **Obsidian:** clone o repositório e abra a pasta raiz como cofre. O `.obsidian/app.json` já esconde as skills de terceiros.
- **Tela Cérebro do OS-Devs:** as notas entram no mapa se este repositório estiver cadastrado em um projeto na tela **Projetos**.

Não confunda com o cérebro que roda no servidor (`/data/brain`), que os agentes escrevem sozinhos e que não vai para o GitHub. Veja [Dados](arquitetura/dados.md).
