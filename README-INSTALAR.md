# Instalar o OS-Devs em qualquer servidor

Este guia sobe uma cópia completa do OS-Devs em qualquer servidor com Docker: chat, terminal, equipe com kanban, agentes por API e escritório. O código é o mesmo em todos. De um servidor para outro mudam só duas coisas:

1. **O `.env`**: endereço, senhas e limites.
2. **Os agentes**: quantos são, qual modelo usam e o que sabem.

O funcionamento de cada tela está no [README.md](README.md).

## 1. O que o servidor precisa

- Linux de 64 bits (x86 ou ARM), como Ubuntu 22.04 ou Debian 12, com Docker e Docker Compose 2.23.1 ou mais novo (`docker compose version`).
- Dois endereços apontando para o IP do servidor: um para o sistema (`devs.suaempresa.com`) e um para o escritório (`escritorio.suaempresa.com`).
- Portas 80 e 443 livres. Se já existe um proxy nelas, veja a [seção 8](#8-servidor-que-já-tem-proxy).
- 30 GB de disco livres (a imagem ocupa 4,4 GB), mais o espaço dos seus projetos.
- Memória conforme a quantidade de agentes que vão trabalhar juntos:

| Memória do container | Agentes da equipe ao mesmo tempo (aproximado) |
|---|---|
| 4 GB | 1 |
| 8 GB | 2 |
| 16 GB | 4 |
| 32 GB | 8 |

O sistema reserva 2,5 GB para cada agente que começa e não passa de 75% da memória. Quem não cabe espera na fila.

> **Use um servidor só para isto.** Os agentes executam comandos sem pedir aprovação, e quem tem a senha do OS-Devs tem um terminal no container.

## 2. Baixar

```sh
git clone https://github.com/mlgrupo/claude-server.git os-devs
cd os-devs
```

## 3. Criar o `.env`

Troque os dois endereços e rode. As senhas são geradas na hora:

```sh
cat > .env <<EOF
APP_URL=https://devs.suaempresa.com
ESCRITORIO_HOSTS=escritorio.suaempresa.com
APP_PASSWORD=$(openssl rand -hex 16)
API_TOKEN=$(openssl rand -hex 32)
LIMITE_MEMORIA=8g
EOF
chmod 600 .env
```

- `APP_URL` leva `https://` e não termina com barra. `ESCRITORIO_HOSTS` é só o domínio.
- `LIMITE_MEMORIA` é quanto o container pode usar. Deixe de 1 a 2 GB para o resto do servidor.
- Cada servidor tem as próprias senhas. Não copie o `.env` de outro.

## 4. Criar o `docker-compose.yml`

Copie inteiro, sem mudar nada. Tudo que varia vem do `.env`.

```yaml
name: os-devs

services:
  os-devs:
    build: .
    image: os-devs:local
    restart: unless-stopped
    env_file: .env
    volumes:
      - dados:/data
    ports:
      - "127.0.0.1:${PORTA_LOCAL:-3000}:3000"
      - "127.0.0.1:${PORTA_LOCAL_ESCRITORIO:-4748}:4748"
    shm_size: 1gb
    mem_limit: ${LIMITE_MEMORIA:-8g}
    pids_limit: ${LIMITE_PROCESSOS:-1000}
    stop_grace_period: 15s
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://127.0.0.1:3000/health"]
      interval: 30s
      timeout: 5s
      start_period: 60s
      retries: 3

  proxy:
    image: caddy:2
    restart: unless-stopped
    depends_on: [os-devs]
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - certificados:/data
    configs:
      - source: caddyfile
        target: /etc/caddy/Caddyfile

configs:
  caddyfile:
    content: |
      ${APP_URL:?defina APP_URL no .env} {
        reverse_proxy os-devs:3000
      }
      https://${ESCRITORIO_HOSTS:-escritorio.localhost} {
        reverse_proxy os-devs:4748
      }

volumes:
  dados:
  certificados:
```

O que não pode faltar, se você adaptar:

- **O volume em `/data`.** Contas, conversas, cérebro, projetos e cards ficam nele. Sem o volume, tudo some a cada atualização.
- **`mem_limit` e `pids_limit`.** É por eles que o sistema sabe quando parar de abrir agentes. Sem limite, ele não freia e pode travar o servidor.
- **HTTPS.** O login usa cookie seguro. Em `http://` a senha é aceita, mas a sessão não abre.
- **As portas 3000 e 4748 presas em `127.0.0.1`.** Abertas na internet, dá para burlar o limite de tentativas de senha.

## 5. Subir e conferir

```sh
docker compose up -d --build
docker compose ps
```

O primeiro build demora alguns minutos. Quando `os-devs` aparecer como `healthy`, confira de fora:

```sh
set -a; . ./.env; set +a
curl -s $APP_URL/health
# {"ok":true,"running":0,"agentes":0,"equipe":0}
curl -s $APP_URL/api/me -H "Authorization: Bearer $API_TOKEN"
# {"ok":true,"model":"claude-opus-5-5", ... "credentials":false ...}
```

`credentials: false` é o esperado aqui: falta entrar na conta do Claude. Se algo falhar, veja `docker compose logs os-devs`.

## 6. Entrar nas contas

Abra o `APP_URL`, entre com a `APP_PASSWORD` (`grep APP_PASSWORD .env`) e vá em **Contas**:

| Conta | Quem usa | Sem ela |
|---|---|---|
| **Claude** | o chat e a equipe do kanban | o chat e os cards não rodam |
| **Codex** (conta ChatGPT) | os agentes por API e o Estagiário | esses pedidos voltam com erro 503 |
| **Gemini** | só o terminal | nada para |

No Codex, entre com a conta do ChatGPT. Chave da API da OpenAI não vale para os agentes.

Para a equipe publicar código, ela precisa de acesso de escrita ao GitHub. Use `GH_TOKEN` no `.env`, ou rode `gh auth login` e `gh auth setup-git` no **Terminal**.

Corrija também a nota do cérebro que descreve o servidor. Ela vem com o endereço de produção da Reconecta, e o agente acredita no que está lá:

```sh
docker compose exec -u node os-devs sed -i \
  "s|^Servidor: .*|Servidor: container Docker em servidor próprio, publicado em $APP_URL.|" \
  /data/brain/notas/ambiente-habblaud.md
```

Por fim, cadastre o primeiro projeto em **Projetos**. A equipe clona, sobe o ambiente de teste e só então aceita tarefas.

## 7. Mudar os agentes

Nada aqui mexe em código. Depois de mudar o `.env`, aplique com `docker compose up -d`.

### A equipe do kanban

São quatro papéis: `orquestrador`, `frontend`, `backend` e `tester`. Ajuste quantos são, o modelo e o esforço:

```sh
EQUIPE={"frontend":{"vagas":2,"modelo":"claude-sonnet-5-5","esforco":"medium"},"backend":{"vagas":2},"tester":{"vagas":1}}
```

| Campo | Aceita | Padrão |
|---|---|---|
| `vagas` | de 1 a 10 | 3 orquestradores, 5 frontend, 5 backend, 3 testers |
| `modelo` | id de um modelo do Claude | o de `CLAUDE_MODEL` |
| `esforco` | `low`, `medium`, `high`, `xhigh`, `max` | o de `CLAUDE_EFFORT` |

O que a equipe sabe sobre cada sistema (padrões, regras, o que não pode mexer) vai em **Projetos**, no campo *Orientações para a equipe*. Vale para toda tarefa daquele projeto.

### Os agentes por API

Outros sistemas chamam estes agentes. Para criar um, dê um id novo (letras minúsculas, números e hífen):

```sh
AGENTES={"juridico":{"nome":"Jurídico","descricao":"Lê contratos e aponta riscos.","simultaneos":2,"limiteSegundos":300}}
CLIENT_TOKENS=meu-sistema:TOKEN_COM_24_CARACTERES_OU_MAIS
```

Gere o token com `openssl rand -hex 32`. Quem chama escolhe o agente e manda a instrução dele em `sistema`:

```sh
curl -X POST $APP_URL/api/v1/agentes/executar \
  -H "Authorization: Bearer $TOKEN_DO_SISTEMA" -H "Content-Type: application/json" \
  -d '{"agente":"juridico","sistema":"Você revisa contratos e responde em tópicos.","prompt":"Cláusula 4: ..."}'
```

- `simultaneos` vai até 20 e `limiteSegundos`, de 10 a 1800.
- `modelo` e `esforco` não têm efeito aqui. O modelo é um só para todos, em `AGENTES_CODEX_MODEL`.
- Se o id não existir, o pedido não dá erro: cai no agente `rapido` ou no `analista`. Confira os ids em `GET /api/v1/agentes`.

### Regras para todos os agentes Claude

Crie `/data/home/.claude/CLAUDE.md` pelo **Terminal** e escreva o que vale sempre: quem é a empresa, como responder, o que nunca fazer. O chat e a equipe do kanban leem esse arquivo em toda tarefa. Os agentes por API não leem: a regra deles vai em `sistema`.

O que o chat aprende sozinho fica em **Cérebro**.

## 8. Servidor que já tem proxy

Suba só o sistema, sem o Caddy:

```sh
docker compose up -d --build os-devs
```

Aponte o proxy que já existe para `127.0.0.1:3000` (sistema) e `127.0.0.1:4748` (escritório). Se essas portas estiverem ocupadas, defina `PORTA_LOCAL` e `PORTA_LOCAL_ESCRITORIO` no `.env`. Exemplo em Nginx, com os certificados que você já usa:

```nginx
server {
    listen 443 ssl;
    server_name devs.suaempresa.com;
    # ssl_certificate e ssl_certificate_key

    client_max_body_size 25m;          # imagens nos cards e nos agentes
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Upgrade $http_upgrade;      # terminal
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1h;                       # tarefas longas
    }
}
```

Repita o bloco para o escritório, com o outro domínio e a porta 4748.

**Railway e parecidos (Coolify, EasyPanel):** crie o serviço a partir do repositório com o `Dockerfile`, monte um volume em `/data`, cadastre as variáveis do `.env` no painel e aponte um domínio para a porta 3000 e outro para a 4748. O `docker-compose.yml` não é usado.

## 9. Todas as variáveis

Só as quatro primeiras são necessárias para ter o sistema completo.

| Variável | Para quê | Padrão |
|---|---|---|
| `APP_PASSWORD` | senha de entrada, 12 caracteres ou mais; sem ela o servidor não sobe | |
| `API_TOKEN` | acesso à API, 24 caracteres ou mais | API só com login |
| `APP_URL` | endereço público; usado nos links, webhooks e anexos | |
| `ESCRITORIO_HOSTS` | domínio do escritório; `ESCRITORIO=off` desliga | sem escritório |
| `LIMITE_MEMORIA`, `LIMITE_PROCESSOS` | teto do container, lido pelo `docker-compose.yml` | `8g`, `1000` |
| `GH_TOKEN` | GitHub para o chat e a equipe | |
| `GIT_USER_NAME`, `GIT_USER_EMAIL` | autor dos commits; vale só na primeira vez que o servidor sobe | `OS-Devs Agent` |
| `CLAUDE_MODEL`, `CLAUDE_EFFORT` | modelo e esforço do chat e da equipe | `claude-opus-5-5`, `high` |
| `MAX_CONCURRENT_RUNS`, `RUN_TIMEOUT_MIN` | tarefas do chat ao mesmo tempo e minutos por tarefa | `3`, `60` |
| `EQUIPE` | ajuste dos papéis ([seção 7](#7-mudar-os-agentes)) | |
| `EQUIPE_MAX_SIMULTANEOS`, `EQUIPE_LIMITE_MIN`, `EQUIPE_RODADAS` | agentes ao mesmo tempo, minutos por etapa, reprovações antes de chamar você | `8`, `90`, `3` |
| `AGENTES`, `CLIENT_TOKENS` | agentes por API e quem pode chamar | |
| `AGENTES_CODEX_MODEL`, `AGENTES_MAX_SIMULTANEOS` | modelo e total de agentes por API | o da assinatura, `10` |
| `TERMINAL` | `off` desliga o terminal | `on` |

As demais estão em [.env.example](.env.example).

## 10. Estagiário do Slack

Opcional, e **só serve para quem usa o HofOS**: ele registra os tickets na Esteira de lá. Sem `HOFOS_MCP_TOKEN`, fica desligado e o resto funciona igual.

Para ligar em outro servidor, siga o passo a passo do [README.md](README.md#estagiário-slack). Ao colar o conteúdo de `slack/manifest.json` no Slack, troque o endereço de `request_url` por `<seu APP_URL>/api/slack/eventos`. Use um app do Slack por servidor: cada app envia as mensagens para um endereço só.

## 11. Atualizar, copiar e mudar de servidor

**Atualizar.** O que estava rodando na equipe volta para a fila e continua:

```sh
git pull
docker compose up -d --build
```

**Copiar os dados.** O sistema fica fora do ar durante a cópia:

```sh
docker compose stop os-devs
docker run --rm -v os-devs_dados:/data:ro -v "$HOME":/copia alpine \
  sh -c 'umask 077; tar czf /copia/os-devs-dados.tgz -C /data .'
docker compose start os-devs
```

A cópia fica em `~/os-devs-dados.tgz` e contém os logins das contas: guarde como uma senha.

**Levar para outro servidor.** Faça os passos 2 a 4 no novo, copie o arquivo para a pasta pessoal (`~`) e, antes de subir:

```sh
docker compose build os-devs
docker compose create os-devs
docker run --rm -v os-devs_dados:/data -v "$HOME":/copia alpine \
  tar xzf /copia/os-devs-dados.tgz -C /data
docker compose up -d
```

Desligue o servidor antigo antes: dois com os mesmos logins e os mesmos cards fariam o trabalho em dobro.

Para um servidor **novo e independente**, não copie os dados: comece vazio e entre nas contas de novo.

## 12. O que ainda é fixo no código

Estas partes não mudam por variável:

| O quê | Onde | Afeta outro servidor? |
|---|---|---|
| Nome da Reconecta e áreas da Esteira nos textos do Estagiário | `src/estagiario.ts`, `src/tickets.ts`, `src/tarefas.ts` | só se ligar o Estagiário em outra empresa |
| Nota do cérebro com o endereço de produção na Railway | `brain-template/notas/ambiente-habblaud.md` | sim: corrija a cópia, como na [seção 6](#6-entrar-nas-contas) |
| Instruções e skills dos quatro papéis da equipe | `src/equipe/papeis.ts`, `equipe/plugins/` | não: são genéricas |
| Quais funções do HofOS vão para cada agente | `AGENTE_PELA_FUNCAO` em `src/agentes.ts` | não, se o pedido mandar `agente` |

## Problemas comuns

| O que aparece | Causa e solução |
|---|---|
| O container reinicia sem parar, com `[config] APP_PASSWORD…` no log | senha ausente ou com menos de 12 caracteres no `.env` |
| A senha é aceita e a tela de login volta | acesso por `http://`; use o endereço com HTTPS |
| O navegador acusa certificado inválido | o domínio ainda não aponta para o servidor, ou as portas 80 e 443 estão fechadas; veja `docker compose logs proxy` |
| *Escritório desligado: falta o domínio* | `ESCRITORIO_HOSTS` vazio |
| O terminal não conecta | o proxy não repassa WebSocket ou troca o `Host` ([seção 8](#8-servidor-que-já-tem-proxy)) |
| Agentes por API voltam 503 `sem_assinatura_codex` | entre no Codex com a conta do ChatGPT, em **Contas** |
| Cards parados na fila | memória cheia: aumente `LIMITE_MEMORIA` ou diminua as `vagas` |
| Mudei `EQUIPE` ou `AGENTES` e nada aconteceu | JSON inválido: o sistema avisa no log e usa o padrão. Confira também se rodou `docker compose up -d` |
