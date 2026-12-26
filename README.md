# OS-Devs — servidor autônomo do Claude

Servidor que roda o Claude (via [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)) num container no Railway, acessível por chat web e por API em **https://claude-server-production-bf2fccdc.up.railway.app** (domínio próprio a definir).

> **Cérebro do projeto:** estrutura, decisões, histórico, Git, Railway e pendências estão em [cerebro/](cerebro/README.md). Comece por lá se está chegando agora.

- **Autônomo:** roda em modo `bypassPermissions` e nunca pede aprovação. Ferramentas que dependem de um humano (perguntas, modo plano) ficam desligadas.
- **Cérebro que aprende:** depois de cada tarefa, um fork da sessão revisa o que aconteceu e grava os aprendizados em `/data/brain` (notas em markdown + índice + diário), versionado com git. O índice entra no prompt de toda conversa nova.
- **Mapa do Cérebro:** a tela Cérebro mostra as notas como no Obsidian: cada ponto é uma nota, cada linha é um link `[[assim]]`. Se um repositório de projeto for um cofre do Obsidian (pasta `.obsidian` na raiz), as notas dele entram no mesmo mapa, só para leitura, e o agente do chat passa a consultá-las. O cofre é atualizado do GitHub ao abrir a tela, no máximo a cada 5 minutos.
- **Persistente:** conversas, sessões do Claude, cérebro, skills e workspace ficam no volume `/data`.
- **Terminal no navegador:** um shell `bash` no container, pelo menu *Terminal* da interface, com Claude Code, Codex e Gemini CLI.
- **Contas:** cada pessoa da equipe entra com a própria conta do Claude, do Codex e do Gemini, e escolhe qual está em uso (menu *Contas*).
- **Equipe de desenvolvimento:** um kanban em que você arrasta o card para o Orquestrador e o Claude faz o resto: monta a missão, desenvolve (Frontend e Backend), testa no navegador, entrega e, quando você aprova, publica na `main`. Cada projeto escolhe quanto ela anda sozinha, e se uma publicação quebrar o sistema, ela desfaz.
- **Agentes especializados:** outros sistemas (o HofOS, por exemplo) chamam `POST /api/v1/agentes/executar`; todos os pedidos usam exclusivamente a assinatura ChatGPT/Codex selecionada em **Contas**, sem fallback para Claude ou API.
- **Estagiário no Slack:** transforma as mensagens do canal de tickets em tarefas no HofOS e no kanban daqui. Marcado numa conversa, ele assume o pedido e chama o time para revisar, ou pesquisa no HofOS e devolve um relatório.
- **Escritório:** o [Habblaud](https://github.com/marmottajr/habblaud) (pixel art, MIT) mostra cada agente trabalhando ao vivo, num endereço próprio com login.

## Como funciona

```
navegador / n8n / scripts
        │  HTTPS (senha ou Bearer token)
        ▼
Express (src/server.ts) ──► runner (src/runner.ts) ──► Agent SDK ──► Claude Code (subprocesso)
        │                         │                                      │
        │ SSE com eventos ao vivo │ ao terminar: fork da sessão          │ cwd: /data/workspace
        ▼                         ▼ "consolidação de memória"            ▼
   public/ (UI)             /data/brain  (INDEX.md, notas/, diario.md, .git)
```

| Caminho | O que guarda |
|---|---|
| `/data/workspace` | diretório de trabalho do agente (repositórios, projetos) |
| `/data/brain` | memória de longo prazo (versionada com git) |
| `/data/home` | HOME do usuário `node`: `~/.claude` (sessões, skills), `~/.codex`, `~/.gemini`, gitconfig, `~/.local`, `~/.npm-global` |
| `/data/contas` | logins guardados do Claude, do Codex e do Gemini (pasta 700, arquivos 600) |
| `/data/backups` | cópia diária das conversas, do kanban, dos tickets e do cérebro (as últimas 7), sem logins, segredos, prints e anexos |
| `/data/app` | conversas do chat e, em `equipe/`, cards, prints, projetos, webhooks e segredos de teste |
| `/data/workspace/projetos` | clones e pastas de trabalho da equipe |

O container roda como usuário `node` (o Claude Code recusa o modo bypass como root), com `sudo` sem senha.

## Instalar

Para subir em qualquer servidor com Docker, mudando só o `.env` e os agentes, siga o [README-INSTALAR.md](README-INSTALAR.md).

### No Railway

1. No Railway, crie um serviço a partir deste repositório (o `railway.json` já aponta para o `Dockerfile`).
2. **Adicione um volume** montado em `/data` (sem ele, tudo some a cada deploy).
3. **Variáveis** (veja `.env.example`): `APP_PASSWORD`, `API_TOKEN`. Opcional: `GH_TOKEN` para o agente do chat usar o GitHub.
4. **Entre com as contas:** abra o OS-Devs, vá em **Contas** e entre no Claude para o chat e no Codex com uma conta ChatGPT para os pedidos do HofOS. Uma `OPENAI_API_KEY` no Codex não vale como assinatura. (Com `CLAUDE_CODE_OAUTH_TOKEN` definido, o chat usa sempre esse token e a troca de conta do Claude não tem efeito.)
5. **Domínio próprio (opcional):** em *Settings → Networking → Custom Domain*, adicione o domínio (ex.: `devs.suaempresa.com`) e crie na Cloudflare o CNAME indicado pelo Railway.

## No celular

O mesmo endereço funciona no celular, com um layout próprio:

- **Barra de baixo:** Conversa, Tarefas, Tickets, Projetos e *Mais* (Escritório, Terminal, Contas, Cérebro, Webhooks e Sair). Os números mostram o que espera você.
- **Tarefas:** uma etapa por tela. Toque nas abas ou deslize para trocar, e use **Mover** no card em vez de arrastar.
- **Como aplicativo:** no iPhone, abra no Safari, toque em *Compartilhar* e em *Adicionar à Tela de Início*. No Android, *Mais → Instalar* (ou o menu do Chrome).

O layout de celular vale até 820 px de largura. A condição se repete em `public/style.css`, `public/equipe.css`, `public/tickets.css` e `public/app.js` (`telaPequena`): mude nos quatro juntos. Os bonecos e a cena do escritório são desenhados em `public/bonecos.js`.

## Equipe de desenvolvimento

Tela **Tarefas**. Os cards andam assim:

```
Backlog ──(você arrasta)──► Orquestrador ──► Desenvolvimento ──► Testes ──► Sua aprovação ──(você)──► Concluído
                                 ▲                  ▲                │
                                 │ ajuste pedido    └── reprovado ───┘
```

| Papel | Agentes | O que faz | Skills (`equipe/plugins`) |
|---|---|---|---|
| Orquestrador | 3 | lê o código, escreve a missão (critérios de aceite, subtarefas, plano de teste) e divide o trabalho; não edita código | `writing-plans`, `architecture-patterns`, `architecture-decision-records` |
| Frontend | 5 | telas, componentes, estilo | `frontend-design`, `react-best-practices`, `composition-patterns`, `web-design-guidelines`, `nextjs-app-router-patterns`, `tailwind-design-system` |
| Backend | 5 | APIs, banco, regras de negócio | `supabase-postgres-best-practices`, `api-design-principles`, `nodejs-backend-patterns`, `auth-implementation-patterns`, `error-handling-patterns`, `sql-optimization-patterns` |
| Tester | 3 | sobe o ambiente e testa cada critério; se a tela mudou, mostra em print | `webapp-testing`, `e2e-testing-patterns`, `wcag-audit-patterns` |

Os devs também têm `test-driven-development` e `receiving-code-review`; devs e Tester, `systematic-debugging` e `verification-before-completion`. Origem, licença e commit de cada skill: [equipe/README.md](equipe/README.md).

- **Projetos:** todo card pertence a um projeto (tela **Projetos**), com um ou mais repositórios. Ao cadastrar, a equipe abre um card que clona tudo, mapeia o código, e sobe o ambiente de teste. Só depois disso o projeto aceita tarefas.
- **Você decide quando começa:** card novo, do painel ou de webhook, nasce no Backlog. Nada roda até alguém arrastar para o Orquestrador, a não ser que o projeto tenha autonomia (abaixo) ou que tenham marcado o Estagiário pedindo.
- **Dois tipos de pergunta, sempre com opções em botão:**
  - *Técnica* (como fazer, qual padrão): fica no kanban, para o time. O agente diz com o que vai seguir e continua, sem parar. Se a escolha envolver acesso a dados, dinheiro, cliente ou algo difícil de desfazer, ele segue com a opção mais restrita.
  - *Sobre o pedido* (o Orquestrador não tem certeza do que a pessoa quer): o card para em *Esperando resposta* e a pergunta vai para quem pediu. Se o card veio de um ticket, ela vai para a thread do Slack, marcando a pessoa, com as opções em botão. Quando a resposta chega, o Orquestrador continua da mesma conversa. *Seguir sem a resposta* faz ele escolher sozinho.
- **Responder:** clique numa opção ou escreva nos comentários do card (ou na thread do ticket). A resposta entra na etapa que perguntou; se ela já passou, o Orquestrador confere e só refaz o que mudar. *Pode seguir assim* fecha a pergunta técnica sem interromper ninguém. Concluir o card também fecha, e o pull request lista o que ficou sem resposta.
- **Ajustes:** em *Sua aprovação*, comente o que mudar e arraste de volta para o Orquestrador.
- **Regras que o sistema confere** (não dependem do agente lembrar): o Tester só aprova com todos os critérios avaliados e aprovados, e com print se a tela mudou (até 3, com legenda do que mudou); sem mudança na tela, não há print; print não entra em documentação nem no repositório; ninguém entrega com mudança sem commit; depois de `EQUIPE_RODADAS` reprovações, o card para e chama você.
- **Isolamento:** cada card tem a própria pasta (git worktree), branch (`os-devs/<nº>-<título>`); cada subtarefa, faixa de portas e banco de teste próprios.
- **Tudo ao mesmo tempo:** vários cards andam juntos, e dentro do card o frontend começa junto com o backend, com o contrato da rota escrito nas duas subtarefas (o Tester confere a ligação de verdade). No mesmo repositório do mesmo card, uma subtarefa por vez. Cada missão nova sabe o que os outros cards estão mexendo.
- **Entrega:** aprovado nos testes, o servidor publica a branch e abre um pull request por repositório no GitHub, para quem quiser ver o código antes. Precisa de acesso de escrita: `gh auth login` e `gh auth setup-git` no Terminal, ou `GH_TOKEN`.
- **Aprovar publica:** quando você aprova (botão ou arrastar para *Concluído*), o código entra na `main` de cada repositório, por cima do que já está lá, e só então o card vai para *Concluído*. Se a `main` sobe sozinha para produção, a mudança vai para o ar. O push é feito pelo servidor e passa pelas travas do repositório (hook de pre-push), nunca com `--no-verify`. Com mais de um repositório, o primeiro só entra depois que as travas dos outros passarem.
- **Se o repositório recusar:** trava que barrou (changelog, teste) ou conflito com a `main` devolvem o card para os devs, com a saída, e ele volta para a sua aprovação depois do Tester. Falta de acesso ou `main` protegida param o card com o motivo. Um card fechado sem entrar na `main` mostra isso e tem o botão *Publicar na main*.
- **Depois de publicar, o servidor olha se quebrou:** por 15 minutos ele confere o endereço de saúde do projeto e os testes e o deploy que o GitHub mostra no commit. Quatro falhas seguidas contam como queda. Aí ele desfaz a publicação com um commit que volta o código e devolve o card aos devs com a causa. Ele não desfaz sozinho quando a mudança mexe no banco (voltar o código não volta os dados), quando parte entrou por fora, quando o projeto não tem endereço de saúde ou quando dois cards foram publicados quase juntos (não dá para saber qual quebrou): nesses casos, o card para e chama você. O botão *Desfazer publicação* faz o mesmo a qualquer hora.
- **Deploy no meio:** o que estava rodando volta para a fila e continua a mesma sessão.
- **Cérebro:** cada projeto tem `brain/projetos/<id>/` com `mapa.md`, `ambiente.md`, `decisoes.md` e `entregas.md`, versionados. Toda tarefa nova lê isso antes de começar, e o chat também enxerga. Você registra decisões na tela do projeto.
- **Ao vivo:** o topo do quadro mostra o que cada agente faz agora, a aba *Trabalho dos agentes* do card mostra passo a passo, e no Escritório cada card vira uma sala.

**Autonomia** (tela **Projetos**, começa desligada):

| Nível | O que a equipe faz sem esperar você |
|---|---|
| Nenhuma | Nada: você arrasta o card e aprova |
| Começa sozinha | Card novo sai do Backlog em instantes. Com risco alto, ela para depois da missão e espera *Pode seguir*. Você aprova antes de publicar |
| Começa e publica | Além disso, publica o que for de risco baixo e pequeno (até 10 arquivos e 300 linhas). Exige o endereço de saúde |

O Orquestrador diz o risco, mas o servidor confere os arquivos: banco, login, permissão, dinheiro, segredos, bibliotecas, deploy e instruções dos agentes sempre pedem aprovação. Também pedem os cards que vieram do Slack ou de webhook, os que nasceram de um erro de produção, os que já quebraram algo e os que têm pergunta em aberto. Um card só publica sozinho com o sistema no ar e depois de terminar a conferência do anterior. O nível vale para cards novos: o Backlog antigo não começa a andar.

**Trabalho que ela procura sozinha** (cada projeto marca as suas; vira um card comum, um por vez):

| Rotina | Quando | O que faz |
|---|---|---|
| Procurar falhas | Toda semana | Acha até três problemas de verdade, prova com teste e conserta |
| Atualizar bibliotecas | Toda semana | Primeiro as que têm falha de segurança. Versão grande só é listada |
| Atualizar as skills dos agentes | Toda semana | Compara as skills com a origem, traz até duas novas e confere o Claude Code, o SDK e o Codex. Marque no projeto do próprio OS-Devs |
| Consertar erros que se repetem | De hora em hora | Erro que apareceu 5 vezes em 24 horas na produção do HofOS vira card (até 2 por volta e 5 abertos). Marque só no projeto do HofOS; a chave do Estagiário precisa enxergar os erros do sistema |

Skill e biblioteca nova são código de terceiros, e a mensagem de um erro pode ter texto de fora: os cards dessas três rotinas sempre esperam a aprovação de uma pessoa.

**Ambiente de teste.** A imagem traz Chromium (Playwright para Python e o comando `os-devs-print`), PostgreSQL e Redis. As variáveis cadastradas no projeto chegam aos agentes como variáveis de ambiente, ficam em arquivo `600`, não voltam pela API e são mascaradas em comentários, logs e webhooks. Cadastre só credenciais **de teste**: os agentes executam sem pedir aprovação.

**Ajustes** (variáveis): `EQUIPE='{"frontend":{"vagas":6,"modelo":"claude-sonnet-5-5","esforco":"medium"}}'`, `EQUIPE_MAX_SIMULTANEOS` (8 agentes trabalhando ao mesmo tempo, no total), `EQUIPE_LIMITE_MIN` (90 por etapa), `EQUIPE_RODADAS` (3). A equipe usa a conta Claude ativa em **Contas**, a mesma do chat.

**Freios** (`src/limites.ts`): acima de 75% da memória ou dos processos do container, nenhum agente novo começa até alguém terminar. Cada agente e cada pedido do Codex enxerga 6 processadores, porque as ferramentas abrem uma thread por processador e o container aceita 1000. Se a memória acabar, o sistema encerra primeiro os processos da equipe, não o servidor.

### Webhooks do kanban

Tela **Tarefas → Webhooks**.

**Entrada** — cria um card no Backlog. O token é próprio e só serve para isso:
```sh
curl -X POST https://claude-server-production-bf2fccdc.up.railway.app/api/webhooks/kanban \
  -H "Authorization: Bearer $TOKEN_DO_WEBHOOK" -H "Content-Type: application/json" \
  -d '{"projeto": "CRM", "titulo": "Filtro por data", "descricao": "…", "prioridade": "alta", "externoId": "123", "links": ["https://…"]}'
# 201 → { "novo": true, "card": { "numero": 12, "coluna": "backlog", "url": "…" } }
```
Obrigatórios: `projeto` (nome, id ou link de um repositório) e `titulo`. Projeto que não existe volta 422 com a lista dos válidos. Repetir o `externoId` no mesmo projeto devolve o card que já existe (200). Se o sistema não manda cabeçalho, use `/api/webhooks/kanban/<token>`.

**Saída** — um POST para cada destino a cada atualização:
```json
{ "id": "…", "evento": "card.movido", "em": "2026-12-18T21:00:00.000Z",
  "mudanca": { "de": "testes", "para": "aprovacao", "deNome": "Testes", "paraNome": "Sua aprovação" },
  "card": { "numero": 12, "titulo": "…", "projeto": { "id": "crm", "nome": "CRM" }, "coluna": "aprovacao", "estado": "parado", "externoId": "123", "entrega": { "repos": [{ "nome": "crm-web", "pr": "https://…" }] }, "url": "…" } }
```
Eventos: `card.criado`, `card.editado`, `card.movido`, `card.estado`, `card.comentario` (com `prints[].url`, link assinado que vale 7 dias e abre sem login), `card.missao`, `card.subtarefa`, `card.veredito`, `card.entrega`, `card.apagado`, `projeto.ambiente` e `teste`.

Cabeçalhos: `X-OS-Devs-Evento`, `X-OS-Devs-Id` (igual em todas as tentativas: use para não processar duas vezes), `X-OS-Devs-Momento` e `X-OS-Devs-Assinatura` = `sha256=` + HMAC-SHA256 de `<momento>.<corpo>` com o segredo do destino. Os mesmos valores vão também nos nomes de antes (`X-Habblaud-…`), para quem já recebia. Resposta fora de 2xx: até 6 tentativas em cerca de 2h40, na ordem.

## Terminal

O item **Terminal** na barra lateral abre um shell `bash` no container, como usuário `node` (com `sudo`), começando em `/data/workspace`. É o mesmo ambiente do agente: as senhas do servidor (`APP_PASSWORD`, `API_TOKEN`, `SESSION_SECRET`) não aparecem nele.

- **A sessão sobrevive à conexão:** se a página fechar ou a rede cair, o shell continua rodando. Ao voltar, a tela recente é reconstruída. Outra aba ou outro aparelho entra na mesma sessão.
- **Encerramento:** sem ninguém conectado por 60 minutos (`TERMINAL_IDLE_MIN`), o shell é finalizado. Para tarefas mais longas, use `tmux` (já instalado) ou `nohup`. Um deploy novo também encerra o shell, porque reinicia o container.
- **Copiar e colar:** Ctrl+C com texto selecionado copia; sem seleção, interrompe o comando. Ctrl+V cola.
- **Celular:** uma fileira de teclas extras (Esc, Tab, Ctrl, setas e ^C) aparece embaixo do terminal.
- **Desligar:** `TERMINAL=off`.

Só o que fica em `/data` persiste entre deploys (veja a tabela acima).

## Contas

A tela **Contas** mostra os logins do Claude Code, do Codex e do Gemini CLI guardados no servidor e qual está em uso em cada um. O chat usa a conta Claude ativa; todos os pedidos do HofOS usam a assinatura ChatGPT/Codex ativa.

- **Entrar com outra conta:** abre um terminal rodando `os-devs-conta entrar claude|codex|gemini`, que faz o login pelo fluxo da própria ferramenta numa pasta à parte. A conta em uso não muda; a nova fica guardada. Claude: abra o link e cole o código. Codex: código do dispositivo da conta do ChatGPT, ou uma chave da API da OpenAI. Gemini: chave da API do [AI Studio](https://aistudio.google.com/app/apikey), conferida com o Google antes de guardar (o Google encerrou o login gratuito com conta Google no Gemini CLI: "no longer supported for Gemini Code Assist for individuals"); a conta Google continua como opção para quem tem o Gemini Code Assist pago.
- **Chave do Gemini:** fica em `~/.gemini/habblaud-api-key` (600), e o comando `gemini` (o `bin/gemini` deste repositório) a passa como `GEMINI_API_KEY`. O cofre do próprio Gemini não serve no container: ele criptografa com o nome da máquina, que muda a cada deploy.
- **Usar esta:** guarda a conta em uso (os tokens dela renovam com o uso) e põe a escolhida no lugar: `~/.claude/.credentials.json` e o `oauthAccount` do `~/.claude.json`, `~/.codex/auth.json`, `~/.gemini/habblaud-api-key` ou `~/.gemini/oauth_creds.json`. Sessões, configurações e skills continuam as mesmas. A troca do Claude é recusada enquanto houver tarefa do chat; a do Codex, enquanto houver pedido do HofOS. Terminais já abertos precisam ser reiniciados para pegar outra conta.
- **Remover:** apaga o login guardado (a conta em uso não pode ser removida).
- A conta em uso entra na lista sozinha; a cada 10 minutos a cópia guardada acompanha os tokens renovados.
- `os-devs-conta listar` mostra as contas no terminal. API: `GET /api/contas`, `POST /api/contas/:ferramenta/:id/usar`, `DELETE /api/contas/:ferramenta/:id`.

## API

Todas as rotas `/api/*` exigem `Authorization: Bearer $API_TOKEN` (ou o cookie do login web).

**Síncrono** — espera a resposta final (bom para n8n e scripts):
```sh
curl -X POST https://claude-server-production-bf2fccdc.up.railway.app/api/ask \
  -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" \
  -d '{"message": "Liste os repositórios em /data/workspace"}'
```
Resposta: `{ runId, conversationId, status, result, meta, brain }`. Mande o `conversationId` de volta para continuar a mesma conversa.

**Assíncrono** — para tarefas longas:
```sh
# inicia
curl -X POST https://claude-server-production-bf2fccdc.up.railway.app/api/chat -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" -d '{"message": "..."}'
# → { "runId": "...", "conversationId": "..." }

curl https://claude-server-production-bf2fccdc.up.railway.app/api/runs/<runId> -H "Authorization: Bearer $API_TOKEN"          # status/resultado
curl -N https://claude-server-production-bf2fccdc.up.railway.app/api/runs/<runId>/events -H "Authorization: Bearer $API_TOKEN" # eventos ao vivo (SSE)
curl -X POST https://claude-server-production-bf2fccdc.up.railway.app/api/runs/<runId>/stop -H "Authorization: Bearer $API_TOKEN"
```

Corpo aceito em `/api/ask` e `/api/chat`: `message` (obrigatório), `conversationId`, `model` (ex.: `claude-sonnet-5-5`).

Outras rotas: `GET /api/conversations`, `GET|DELETE /api/conversations/:id`, `GET /api/brain`, `GET /api/brain/file?path=INDEX.md`, `GET /api/brain/mapa` (notas e ligações), `GET /api/brain/nota?id=…`, `GET /health` (pública).

## Agentes especializados

Para outros sistemas usarem a assinatura Codex ativa do servidor. Cada pedido roda em um `codex exec` efêmero, com shell, busca, apps, plugins, MCPs, browser, computador e subagentes desligados. O texto que chega no prompt, como a mensagem de um lead, não consegue acessar arquivos nem executar comandos no servidor. Os perfis abaixo controlam fila, vagas e prazo; todos usam o mesmo Codex:

| Agente | Modelo | Para quê | Vagas | Teto |
|---|---|---|---|---|
| `rapido` | Codex | análises de conversa (cadência, etapa, temperatura), comprovantes, posts do Instagram (piloto de perfil), Raio-X, playbook | 6 | 2 min |
| `analista` | Codex | resumos de call, atendimento, pós-vendas, tráfego, treinamentos | 3 | 5 min |
| `estrategista` | Codex | roteiros, campanhas, newsletter, blog, relatórios | 2 | 10 min |
| `hofos-ai` | Codex | o chat da equipe no HofOS | 3 | 5 min |
| `editor-de-video` | Codex | plano de edição e ajustes dos vídeos do editor do HofOS | 2 | 10 min |
| `estagiario` | Codex | os tickets e as respostas do Estagiário no Slack | 2 | 2 min |

```sh
curl -X POST https://claude-server-production-bf2fccdc.up.railway.app/api/v1/agentes/executar \
  -H "Authorization: Bearer $TOKEN_DO_SISTEMA" -H "Content-Type: application/json" \
  -d '{
    "feature": "cadencia.temperatura",
    "sistema": "Você classifica a temperatura do lead.",
    "prompt": "Lead: quero agendar ainda esta semana, qual o valor?",
    "esquema": {"type":"object","properties":{"temperatura":{"type":"string","enum":["fria","morna","quente"]}},"required":["temperatura"]},
    "origem": "automatico",
    "assunto": "Temperatura do lead",
    "empresa": "Reconecta Vendas"
  }'
```

- **Quem atende:** `agente` explícito, senão pela função (`feature`, os rótulos do HofOS: `roteiros.*` → estrategista, `analise_call` → analista, `cadencia.*`, `etapa.*`, `comprovante.*`, `piloto_perfil.*` → rápido…), que vale mesmo com `nivel: forte`; função fora da tabela vai pelo porte (`nivel`: `rapido` | `forte`). Os perfis mudam apenas fila, concorrência e prazo.
- **Corpo:** `prompt` (obrigatório), `sistema`, `esquema` (JSON Schema: a resposta volta em `structured_output`), `imagens` (`[{mime, base64}]`, até 8 e 15 MB), `limiteSegundos`, `origem` (`tela` passa na frente de `automatico`), `assunto`, `empresa` e o campo legado `privado`. Todas as execuções Codex são efêmeras e não deixam transcrição local.
- **Resposta (200):** `{ id, agente, modelo, esperaMs, duracaoMs, eventos }`. Para compatibilidade com o HofOS, `eventos` contém `system/init` e `result`, com `result`, `structured_output` e `usage`.
- **Credencial:** os agentes usam somente a conta ChatGPT/Codex ativa na tela **Contas**. Uma conta configurada apenas com `OPENAI_API_KEY` é recusada. Sem assinatura, todo pedido volta com **503** `sem_assinatura_codex`; não existe fallback para Claude ou API.
- **Sem vaga agora (429):** `fila_cheia` ou `fila_demorada`. A fila automática de cada perfil aceita até 2× as vagas.
- **Tokens:** `CLIENT_TOKENS=hofos:<token>,outro:<token>` (24+ caracteres cada). Um token de sistema só chama `/api/v1/agentes/*` — nada de chat, terminal ou arquivos. A senha e o `API_TOKEN` também servem.
- **Ajustes sem deploy de código:** `AGENTES='{"rapido":{"simultaneos":6}}'` ajusta nome, descrição, vagas e prazo; `AGENTES_CODEX_MODEL` fixa um modelo, e vazio usa o padrão da assinatura. `AGENTES_MAX_SIMULTANEOS` (10) limita o total de Codex rodando.
- **Painel:** a tela `#/agentes` (fora do menu) mostra quem está trabalhando, fila, números do dia e se a assinatura Codex está ativa (`GET /api/v1/agentes` devolve o mesmo em JSON). O medidor separado continua representando a assinatura Claude do chat.

## Estagiário (Slack)

Um agente no Slack. A equipe abre os tickets pelo formulário ou num canal, ele registra tudo, acompanha até ficar pronto e conversa com qualquer pessoa sobre as tarefas e sobre como o HofOS funciona, sem termos técnicos.

**Formulário de ticket:** `/ticket` em qualquer conversa, o atalho *Abrir ticket* (o raio do Slack) ou o botão na aba Início do Estagiário abrem uma janela com *Projeto* (os projetos do kanban), *Solicitação*, *Descrição* e *Prints*. Ao enviar:

- ele posta o pedido no canal de tickets (o primeiro de `ESTAGIARIO_TICKETS`), marcando quem abriu, e sobe os prints na conversa;
- registra a task no HofOS e o card no kanban do projeto escolhido, como qualquer ticket;
- a mensagem do pedido mostra em que pé ele está e muda sozinha: *Na fila*, *Em análise*, *Esperando sua resposta*, *Em desenvolvimento*, *Em teste*, *Em revisão final* e *Pronto*;
- no fim, marca quem pediu, conta o que mudou e, se a tela mudou, manda os prints (até 3) dizendo o que é cada um;
- a aba Início do Estagiário lista os tickets de cada pessoa e a situação de cada um.

**Marcar o Estagiário numa conversa:** ele lê a thread e faz uma de três coisas, sempre em mensagens curtas.

- *É um pedido:* cria a task e o card e **já começa**, sem esperar alguém arrastar. Se a equipe tiver dúvida sobre o pedido, ela pergunta na thread. Quando fica pronto e testado, ele chama para revisar **quem o marcou, se for do time** (`ESTAGIARIO_TIME`); se não for, marca o grupo. Se a tela mudou, manda antes o print com o que mudou. A mensagem tem os botões *Aprovar e publicar* e *Pedir ajuste*, e só quem é do grupo consegue clicar. Escrever "pode publicar" não publica: só o botão. Um ajuste escrito na thread volta para a equipe. Se o trabalho travar ou a publicação for desfeita, ele avisa ali.
- *É uma pesquisa* ("veja tudo que temos no HofOS sobre fulana"): ele consulta o HofOS só para leitura e manda na thread um arquivo HTML com o que importa, números, cadastro, linha do tempo, tabelas, gráficos, a fonte de cada parte e o que não encontrou. O arquivo não fica no servidor nem ganha link. Por trazer dados de clientes, só o grupo do time pode pedir (`ESTAGIARIO_PESQUISA`: `time`, `todos` ou `off`). Ele vê o que a chave `HOFOS_MCP_TOKEN` vê. Um deploy no meio faz a pesquisa recomeçar sozinha, uma vez.
- *É uma pergunta:* ele responde.

**Tickets** (canais de `ESTAGIARIO_TICKETS`): ele lê tudo que entra. Pergunta ele responde, conversa ele deixa passar, e cada pedido vira

1. uma task na Esteira do HofOS, com o Estagiário como responsável: título, contexto, objetivo, critério de conclusão, área, prioridade, prazo (só se a pessoa disser), o pedido original, o link da conversa e os anexos;
2. um card no Backlog do kanban deste servidor (projeto de `ESTAGIARIO_KANBAN_PROJETO`, padrão `hofos`), com as imagens anexadas. Uma pessoa arrasta o card, a não ser que o projeto tenha autonomia ou que tenham marcado o Estagiário;
3. uma confirmação curta na thread, dizendo o que entendeu do pedido, com uma pergunta se faltar algo essencial.

**Quando fica pronto:** com o card em *Concluído* ou a task concluída no HofOS (o que vier primeiro), ele avisa na thread, uma vez, em um parágrafo simples que conta o que foi feito. Um card cujo código não entrou na `main` ainda não conta como pronto. As mensagens são escritas na hora e variam (ele relê as últimas para não repetir), e nenhuma sai com travessão. Sem o modelo, usa textos prontos em rodízio. O kanban ele confere a cada 30 segundos, o HofOS a cada 5 minutos. Entre a confirmação e esse aviso, só escreve na thread se a equipe tiver uma pergunta (uma vez cada); o que responderem lá vale como resposta no card. Se o card sair de *Concluído*, ele avisa de novo no próximo fim. O que escreverem depois do aviso entra na tarefa e aparece como dúvida na tela Tickets. Ele não muda o status no HofOS: só comenta que o card foi concluído.

O que escreverem na thread e importar para a tarefa vira comentário na task e no card, com autor e anexos.

**Dúvidas:** ele não chuta. Separa dois casos:

- *Não entendeu o que a pessoa quer* (é um pedido ou só um comentário?): pergunta a ela na conversa, marcando a pessoa, com os botões *É um pedido, pode registrar*, *Era só uma dúvida* e *Não precisa de nada*. Se ela responder por escrito, ele relê tudo com a resposta.
- *Depende do time* (opinião, promessa de prazo, reclamação, dinheiro, contrato, algo que ele não sabe): avisa que vai confirmar com o time, põe 🤔 na mensagem e ela aparece na tela Tickets (`/#/tickets`) com o motivo e uma resposta sugerida, para alguém escolher *Responder*, *Registrar como ticket* ou *Não responder*.

As últimas 12 decisões da tela servem de exemplo para os próximos casos. A tela também lista tudo que entrou no canal, e dá para registrar o que ele deixou passar. O número no menu são as dúvidas em aberto. API: `GET /api/tickets` e `POST /api/tickets/decidir` com `{"id", "acao": "responder|registrar|ignorar", "resposta"}`.

**Marcar alguém do time também abre ticket:** com `ESTAGIARIO_TIME=developers`, quando alguém marca uma pessoa do grupo `@developers` em qualquer canal em que o Estagiário esteja, ele lê a mensagem e a conversa da thread. Se for um pedido, registra igual ao canal de tickets, dizendo quem foi marcado; se for só conversa, fica em silêncio. Ele só enxerga os canais para os quais foi convidado. Marcar o grupo inteiro fica com a integração do HofOS, que já cria essas tasks; para passar isso a ele, desligue a do HofOS e use `ESTAGIARIO_TIME_GRUPO=on`.

- **Nada se perde:** o ticket vai para `/data/app/tickets` antes de tudo e cada etapa feita fica marcada. Falhou ou reiniciou, ele continua de onde parou (6 tentativas em cerca de 4 horas) sem duplicar a task. Se o modelo estiver fora, o ticket do canal entra do jeito que a pessoa escreveu; a marcação espera ele voltar, porque pode ser só conversa.
- **Anexos:** o HofOS não recebe arquivo pelo MCP. As cópias ficam em `/data/app/anexos` e abrem por um link impossível de adivinhar, **sem login**: quem tiver o link vê o arquivo.
- **Não use `@developers` nesse canal:** a integração do próprio HofOS também criaria uma task.

**Conversa:** ele responde no privado, quando é marcado num canal e, depois disso, na mesma thread (até o próximo deploy). Nos canais de `ESTAGIARIO_CANAIS` lê tudo e responde só o que for para ele. Lê a conversa antes de responder, pergunta de volta quando a mensagem dá para entender de dois jeitos e ajuda com o que for de trabalho: o andamento das tarefas, como uma tela do HofOS funciona, o que um termo quer dizer, como pedir algo ao time. Conhece as tarefas abertas e as entregues nos últimos 7 dias, relidas quando a última leitura passa de 10 minutos; citar um código (HOF-123) abre a tarefa por dentro, mesmo antiga. Para explicar o sistema, consulta as notas dos cofres do Obsidian dos projetos (os mesmos do Cérebro), menos as que falam de segurança, acessos e senhas.

**Limites:** não muda nem conclui tarefa, não publica nada sem o clique de alguém do time, só marca quem pediu e quem revisa, e não atende convidados, gente de fora nem canais compartilhados com outra empresa. Tarefas com as etiquetas de `ESTAGIARIO_ETIQUETAS_OCULTAS` (padrão `seguranca`) não entram nas respostas. Como a empresa inteira escreve para ele, ele não usa o agente do chat, que executa comandos: o Codex isolado só escreve o texto, e o servidor faz as chamadas (no HofOS, buscar, ver, criar e comentar tasks e, na pesquisa, as consultas que o próprio HofOS declara como só leitura).

**Para ligar:**

1. Faça o deploy. O Slack confere o endereço ao criar o app, e ele já responde sem nenhuma variável.
2. Em <https://api.slack.com/apps>, *Create New App → From a manifest*, cole `slack/manifest.json` e instale no workspace. Num app que já existe, cole o manifesto em *App Manifest*, salve e clique em *Reinstall to Workspace*: o formulário precisa de `commands`, os prints e os relatórios, de `files:write`, e a revisão, de `usergroups:read` (para saber quem é do time).
3. No HofOS, crie o usuário do Estagiário (*Plataforma › Produto › Esteira › Configuração › Equipe*) nas áreas HOF, INF, GER e MPP. Com o login dele, em *Configurações › Conectores de IA*, crie uma chave **com permissão de escrita**: é ela que o deixa como responsável. Para usar a chave de outra pessoa, ponha o e-mail dele em `ESTAGIARIO_RESPONSAVEL`.
4. No Railway, defina `SLACK_BOT_TOKEN` (*OAuth & Permissions*), `SLACK_SIGNING_SECRET` (*Basic Information*), `HOFOS_MCP_TOKEN` e `ESTAGIARIO_TICKETS` (o id do canal).
5. Se o projeto do kanban não for o `hofos`, ponha o id dele em `ESTAGIARIO_KANBAN_PROJETO`.
6. Convide-o nos canais: `/invite @Estagiário`.

**Resumo do dia (opcional):** `ESTAGIARIO_RESUMO=<id do canal>@09:00` posta um resumo simples em dias úteis. `ESTAGIARIO_RESUMO_SEMANAL=<id do canal>@17:00` conta, às sextas, o que a equipe de agentes entregou, o que desfez e o que espera alguém. Os dois vêm desligados.

**API** (com `API_TOKEN` ou login): `GET /api/estagiario` mostra se está ligado, quantos tickets registrou e quando leu as tarefas; `POST /api/estagiario/perguntar` com `{"pergunta": "...", "nome": "...", "email": "..."}` devolve a mesma resposta que sairia no Slack.

## Escritório (Habblaud)

O [Habblaud](https://github.com/marmottajr/habblaud) (MIT, fixado na v1.0.3 no `Dockerfile`) roda dentro do container e lê as sessões persistentes do Claude Code e do Codex. Os pedidos do HofOS são efêmeros e aparecem no painel **Agentes**, não como sessões no escritório. Cada agente da equipe aparece na sala do card, com o nome e a subtarefa. O balão mostra o que ele perguntou ou comentou (`escritorio/perguntas.patch`, aplicado no build), e as perguntas sem resposta ficam num aviso no topo (`public/escritorio-perguntas.js`, posto na página pelo portão). Os medidores de 5 h e da semana mostram o uso da conta Claude do chat e da equipe.

- **Como abrir:** item **Escritório** no menu, ou `/escritorio` no endereço do OS-Devs. Com o login do OS-Devs feito, ele emite um passe de uso único (60 s) e abre o domínio do escritório já logado — sem segunda senha.
- O Habblaud escuta só em `127.0.0.1:4747`. A porta `4748` (`ESCRITORIO_PORTA`) é um portão do próprio servidor: confere o cookie do escritório em toda requisição e repassa ao Habblaud (inclusive o tempo real, SSE). Sem login, a página volta para `/escritorio` (`APP_URL`) e a API responde 401.
- No Railway, um domínio próprio aponta para a porta 4748; ponha esse domínio em `ESCRITORIO_HOSTS` e o endereço do OS-Devs em `APP_URL`. O HTTPS fica com o Railway.
- Só leitura: o portão manda ao Habblaud um Host interno que não é local, então terminal, mensagens, aprovações e "novo agente" ficam desligados de qualquer jeito; o Habblaud World e a checagem de versão também (nada sai do container).
- Roda com o mesmo usuário do agente (as transcrições do Claude Code são privadas, 600), então enxerga os mesmos arquivos. `ESCRITORIO=off` desliga.

## Desenvolvimento local

```sh
npm install
cp .env.example .env   # preencha APP_PASSWORD e API_TOKEN
DATA_DIR=./data APP_PASSWORD=... API_TOKEN=... npm run dev
```
Localmente, o SDK usa o login do Claude Code da sua máquina (e a tela Contas mostra e troca esse mesmo login).

## Segurança

Este servidor executa qualquer comando sem aprovação e fica exposto na internet. **A senha e o API token dão um shell no servidor** (pelo agente e pelo terminal web) e acesso às credenciais configuradas nele.

- Use senha e token longos e aleatórios; troque se vazarem (trocar `APP_PASSWORD` derruba todas as sessões web).
- `APP_PASSWORD`, `API_TOKEN`, `SESSION_SECRET`, `CLIENT_TOKENS` e a variável legada `AGENTES_ANTHROPIC_API_KEY` não são repassadas ao chat, terminal nem executor Codex. A chave legada não é mais usada. As demais variáveis (`GH_TOKEN`…) continuam visíveis para o agente principal do chat e para o terminal, mas não para o executor Codex do HofOS.
- Os logins guardados em `/data/contas` dão acesso às contas de quem entrou: quem tem a senha do OS-Devs consegue usá-las pelo terminal. Remova a conta de quem sair da equipe.
- Conteúdo da web que o agente lê pode tentar manipulá-lo (prompt injection). Dê ao `GH_TOKEN` e a outras credenciais só as permissões necessárias.
- A equipe de desenvolvimento roda o código dos projetos cadastrados com o mesmo poder do agente do chat. Cadastre só repositórios em que você confia. O token do webhook de entrada só cria card no Backlog.
- O login tem limite de 10 tentativas a cada 15 minutos por IP.
- O terminal (WebSocket em `/api/terminal`) exige o mesmo login e só aceita conexões vindas da própria página, o que impede que outro site o abra usando o seu cookie. Aberturas de sessão ficam no log do Railway, com o IP.

**Assinaturas:** o chat Claude e os agentes Codex usam contas e limites separados. Os pedidos do HofOS compartilham os limites da conta ChatGPT/Codex ativa; ao esgotá-los, falham explicitamente e não migram para API nem para Claude.
