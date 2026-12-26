import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

// O config lê o ambiente ao ser importado: tudo aponta para uma pasta descartável.
// No Windows, os caminhos entram em URL e em script de shell: barra normal serve nos dois.
const raiz = (await fs.mkdtemp(path.join(os.tmpdir(), 'os-devs-equipe-test-'))).replaceAll('\\', '/');
Object.assign(process.env, {
  DATA_DIR: path.join(raiz, 'data'),
  APP_PASSWORD: 'senha-de-teste-123',
  APP_URL: 'https://os-devs.teste',
  CLAUDE_CODE_OAUTH_TOKEN: 'token-falso',
  EQUIPE_RODADAS: '2',
  EQUIPE_MAX_SIMULTANEOS: '3',
  ESCRITORIO: 'off',
  // O link do GitHub vira um repositório local, sem rede.
  GIT_CONFIG_GLOBAL: path.join(raiz, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
});
const fluxo = await import('./fluxo.js');
const loja = await import('./loja.js');
const webhooks = await import('./webhooks.js');
const memoria = await import('./memoria.js');
const repos = await import('./repos.js');
const { initBrain } = await import('../brain.js');
const { conferirVeredito, esperaEvitavel } = await import('./ferramentas.js');
const { portaDaEtapa } = await import('./executor.js');
type Pedido = Parameters<Parameters<typeof fluxo.usarExecutor>[0]>[0];
type Card = import('./tipos.js').Card;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const recebidos: Array<{ corpo: Record<string, any>; cabecalhos: http.IncomingHttpHeaders; bruto: string }> = [];
let falharEnvios = 0;
const receptor = http.createServer((req, res) => {
  let bruto = '';
  req.on('data', (d) => (bruto += d));
  req.on('end', () => {
    if (falharEnvios > 0) {
      falharEnvios--;
      res.writeHead(500).end();
      return;
    }
    recebidos.push({ corpo: JSON.parse(bruto), cabecalhos: req.headers, bruto });
    res.writeHead(200).end();
  });
});

async function ate(condicao: () => unknown, oQue: string, limite = 15_000): Promise<void> {
  const fim = Date.now() + limite;
  while (!condicao()) {
    if (Date.now() > fim) throw new Error(`não aconteceu a tempo: ${oQue}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

// ---- Agente de mentira: cada teste diz o que cada etapa faz ----
let roteiro: (p: Pedido) => Promise<void> | void = () => undefined;
const chamadas: Array<{ chave: string; membro: string; prompt: string; sessao?: string }> = [];
fluxo.usarExecutor(async (p) => {
  chamadas.push({ chave: p.ctx.chave, membro: p.ctx.autor, prompt: p.prompt, sessao: p.sessao });
  p.aoAbrirSessao(p.sessao ?? crypto.randomUUID());
  const abortado = new Promise<'abortado'>((r) => p.abort.signal.addEventListener('abort', () => r('abortado')));
  const r = await Promise.race([Promise.resolve(roteiro(p)).then(() => 'fim' as const), abortado]);
  if (r === 'abortado') return { ok: false, erro: 'abortado' };
  return p.ctx.resultado ? { ok: true, passos: 3 } : { ok: false, erro: 'o agente encerrou sem entregar a etapa' };
});

const anexar = async (p: Pedido, legenda: string) =>
  loja.comentar(p.ctx.card, { autor: p.ctx.autor, papel: p.ctx.papel, tipo: 'print', texto: legenda, prints: [await loja.guardarPrint(p.ctx.card, PNG, legenda)] });

function commit(p: Pedido, repo: string, arquivo: string): void {
  const pasta = path.join(p.ctx.pasta, repo);
  execFileSync('sh', ['-c', `echo "${p.ctx.chave}" >> "${arquivo}"`], { cwd: pasta });
  git(pasta, 'add', '-A');
  git(pasta, 'commit', '-qm', `${p.ctx.chave}: ${arquivo}`);
}

const missaoDuasFrentes = (p: Pedido) => {
  p.ctx.resultado = {
    tipo: 'missao', resumo: 'Filtro por data', analise: 'mexer em app.js', criterios: ['filtra', 'limpa'], planoDeTeste: ['abrir'],
    subtarefas: [
      { papel: 'backend', titulo: 'Rota', instrucoes: 'criar rota', repos: ['crm-api'], dependeDe: [] },
      { papel: 'frontend', titulo: 'Tela', instrucoes: 'criar tela', repos: ['crm-web'], dependeDe: [] },
      { papel: 'frontend', titulo: 'Ligar', instrucoes: 'ligar na rota', repos: ['crm-web'], dependeDe: [1, 2] },
    ],
  };
};

/** Etapas que dão certo; os testes trocam uma delas. */
async function caminhoFeliz(p: Pedido): Promise<void> {
  if (p.ctx.chave === 'ambiente') {
    await anexar(p, 'sistema no ar');
    p.ctx.resultado = { tipo: 'ambiente', situacao: 'pronto', resumo: 'subiu', mapa: '# CRM\nNode', roteiro: 'npm start' };
  } else if (p.ctx.chave === 'missao') missaoDuasFrentes(p);
  else if (p.ctx.chave === 'teste') {
    await anexar(p, 'filtro funcionando');
    p.ctx.resultado = { tipo: 'veredito', aprovado: true, resumo: 'tudo certo', criterios: (p.ctx.card.missao?.criterios ?? []).map((criterio) => ({ criterio, ok: true, evidencia: 'vi' })), problemas: [] };
  } else {
    const sub = p.ctx.card.subtarefas.find((s) => s.id === p.ctx.chave)!;
    commit(p, sub.repos[0], `${sub.papel}.txt`);
    p.ctx.resultado = { tipo: 'tarefa', resumo: `${sub.titulo} pronta` };
  }
}

/** Os commits da main de um repositório de origem, do mais novo para o mais antigo. */
const naMain = (repo: string) => git(path.join(raiz, 'origem', repo), 'log', '--format=%s', 'main').split('\n');

/** Um dev de fora da equipe manda um commit para a main. */
async function outroDevPublica(repo: string, arquivo: string, texto: string): Promise<void> {
  const pasta = await fs.mkdtemp(path.join(raiz, 'fora-'));
  git(pasta, 'clone', '-q', path.join(raiz, 'origem', repo), '.');
  await fs.writeFile(path.join(pasta, arquivo), texto);
  git(pasta, 'add', '-A');
  git(pasta, 'commit', '-qm', `de fora: ${arquivo}`);
  git(pasta, 'push', '-q', 'origin', 'main');
}

const novoCard = (titulo: string) => loja.criarCard({ titulo, projetoId: 'crm' }, 'painel');

before(async () => {
  await new Promise<void>((r) => receptor.listen(0, '127.0.0.1', r));
  await fs.writeFile(
    path.join(raiz, 'gitconfig'),
    `[user]\n\tname = Teste\n\temail = t@t\n[init]\n\tdefaultBranch = main\n[url "${raiz}/origem/"]\n\tinsteadOf = https://git.teste/org/\n`,
  );
  for (const nome of ['crm-api', 'crm-web']) {
    const semente = path.join(raiz, 'semente', nome);
    await fs.mkdir(semente, { recursive: true });
    git(semente, 'init', '-q');
    await fs.writeFile(path.join(semente, 'README.md'), nome);
    git(semente, 'add', '-A');
    git(semente, 'commit', '-qm', 'inicial');
    await fs.mkdir(path.join(raiz, 'origem'), { recursive: true });
    git(raiz, 'clone', '-q', '--bare', semente, path.join(raiz, 'origem', nome));
  }
  await initBrain();
  roteiro = caminhoFeliz;
  await fluxo.iniciarEquipe();
  webhooks.criarDestino({ nome: 'receptor', url: `http://127.0.0.1:${(receptor.address() as AddressInfo).port}/gancho` });
});

after(async () => {
  await fluxo.pararEquipe();
  receptor.close();
  await fs.rm(raiz, { recursive: true, force: true });
});

test('cadastrar o projeto clona os repositórios, mapeia e guarda no cérebro', async () => {
  const projeto = loja.criarProjeto({ nome: 'CRM', repos: ['https://git.teste/org/crm-api', { url: 'https://git.teste/org/crm-web' }] });
  assert.deepEqual(projeto.repos.map((r) => r.nome), ['crm-api', 'crm-web']);
  const cedo = novoCard('cedo demais');
  assert.throws(() => fluxo.moverCard(cedo, 'orquestrador'), /ambiente de teste do projeto CRM ainda está sendo preparado/);
  loja.apagarCard(cedo);
  const card = fluxo.prepararAmbiente(projeto);
  assert.equal(fluxo.prepararAmbiente(projeto).id, card.id, 'não abre dois cards de ambiente');
  await ate(() => projeto.ambiente.status === 'pronto' && card.coluna === 'concluido', 'ambiente pronto');
  assert.match(await memoria.lerMemoria('crm', 'ambiente'), /npm start/);
  assert.match(await fs.readFile(path.join(raiz, 'data/brain/INDEX.md'), 'utf8'), /projetos\/crm\/mapa\.md/);
});

test('o card passa pelo Orquestrador, devs e Tester e chega para aprovação com a branch publicada', async () => {
  chamadas.length = 0;
  let juntos = 0;
  let maximo = 0;
  roteiro = async (p) => {
    juntos++;
    maximo = Math.max(maximo, juntos);
    await new Promise((r) => setTimeout(r, 80));
    await caminhoFeliz(p);
    juntos--;
  };
  const card = novoCard('Filtro por data');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao', 'aprovação');
  assert.deepEqual(chamadas.map((c) => c.chave), ['missao', 's1', 's2', 's3', 'teste']);
  assert.equal(maximo, 2, 'repositórios diferentes andam juntos; a dependente espera');
  assert.equal(card.estado, 'parado');
  assert.deepEqual(card.entrega?.repos.map((r) => [r.nome, r.commits, r.publicado]), [['crm-api', 1, true], ['crm-web', 2, true]]);
  const branch = `os-devs/${card.numero}-filtro-por-data`;
  assert.match(git(path.join(raiz, 'origem/crm-web'), 'log', '--oneline', branch), /s3: frontend\.txt/);
  assert.equal(git(path.join(raiz, 'origem/crm-web'), 'log', '--oneline', 'main').split('\n').length, 1, 'a main não muda');

  fluxo.moverCard(card, 'concluido');
  assert.deepEqual([card.coluna, card.estado], ['aprovacao', 'rodando'], 'só chega em Concluído depois de publicar');
  assert.throws(() => fluxo.moverCard(card, 'backlog'), /sendo publicado agora/);
  await ate(() => card.coluna === 'concluido', 'publicado na main');
  assert.deepEqual(naMain('crm-api'), ['s1: backend.txt', 'inicial']);
  assert.deepEqual(naMain('crm-web'), ['s3: frontend.txt', 's2: frontend.txt', 'inicial']);
  assert.equal(card.entrega?.repos.every((r) => r.principal && r.alvo === 'main'), true);
  assert.match(card.comentarios.at(-1)!.texto, /Aprovado e publicado[\s\S]*crm-web.*2 commits na `main`/);
  const pasta = repos.pastaDoCard(loja.obterProjeto('crm'), card);
  for (let i = 0; i < 200 && (await fs.stat(pasta).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(await fs.stat(pasta).catch(() => null), null, 'a pasta do card sai ao concluir');
  assert.match(await memoria.lerMemoria('crm', 'entregas'), /Filtro por data/);
});

test('reprovado volta para os devs e, no limite, chama a pessoa', async () => {
  roteiro = async (p) => {
    if (p.ctx.chave !== 'teste') return caminhoFeliz(p);
    await anexar(p, 'quebrado');
    p.ctx.resultado = {
      tipo: 'veredito', aprovado: false, resumo: 'não filtra', criterios: p.ctx.card.missao!.criterios.map((criterio) => ({ criterio, ok: false, evidencia: 'nada' })),
      problemas: [{ papel: 'frontend', titulo: 'Filtro não aplica', descricao: 'cliquei e nada', repos: ['crm-web'] }],
    };
  };
  const card = novoCard('Vai falhar');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.estado === 'erro', 'limite de rodadas');
  assert.equal(card.coluna, 'desenvolvimento');
  assert.equal(card.subtarefas.filter((s) => s.titulo === 'Filtro não aplica').length, 2);
  assert.equal(card.subtarefas.at(-1)?.status, 'pendente');
  roteiro = caminhoFeliz;
  fluxo.tentarDeNovo(card);
  await ate(() => card.coluna === 'aprovacao', 'aprovação depois de insistir');

  // Ajuste pedido na aprovação: comentário + Orquestrador, só com subtarefas novas.
  chamadas.length = 0;
  const antes = card.subtarefas.length;
  assert.throws(() => fluxo.moverCard(card, 'desenvolvimento'), /arraste para o Orquestrador/);
  fluxo.comentarComoPessoa(card, 'Troca a cor do botão', []);
  roteiro = (p) => {
    if (p.ctx.chave !== 'missao') return caminhoFeliz(p);
    p.ctx.resultado = { tipo: 'missao', resumo: 'cor', analise: 'css', criterios: ['cor nova'], planoDeTeste: ['ver'], subtarefas: [{ papel: 'frontend', titulo: 'Cor', instrucoes: 'css', repos: ['crm-web'], dependeDe: [] }] };
  };
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao' && chamadas.length === 3, 'ajuste aprovado');
  assert.match(chamadas[0].prompt, /Troca a cor do botão/);
  assert.deepEqual(chamadas.map((c) => c.chave), ['missao', `s${antes + 1}`, 'teste']);
});

const perguntar = (p: Pedido, texto: string, seguiuCom: string) =>
  loja.comentar(p.ctx.card, { autor: p.ctx.autor, papel: p.ctx.papel, tipo: 'pergunta', texto, seguiuCom, chave: p.ctx.chave });

test('pergunta não para o card: sem resposta, ele chega na aprovação com a pergunta à vista', async () => {
  roteiro = (p) => {
    if (p.ctx.chave === 'missao') perguntar(p, 'Data de criação ou de fechamento?', 'a de criação');
    return caminhoFeliz(p);
  };
  const card = novoCard('Ninguém respondeu');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao', 'aprovação sem resposta');
  const resumo = fluxo.quadro().cards.find((c) => c.id === card.id)!;
  assert.deepEqual(resumo.perguntas.map((p) => p.autor), ['Orquestrador 1']);
  assert.match(chamadas.at(-1)!.prompt, /ainda sem resposta.*criação ou de fechamento.*seguiu com: a de criação/);
  fluxo.moverCard(card, 'concluido');
  await ate(() => card.coluna === 'concluido', 'publicado');
  assert.equal(loja.perguntasAbertas(card).length, 0, 'concluir aceita o que foi feito');
});

test('resposta durante a etapa que perguntou entra na mesma sessão', async () => {
  chamadas.length = 0;
  roteiro = (p) => {
    if (p.ctx.chave !== 'missao' || p.sessao) return caminhoFeliz(p);
    perguntar(p, 'Data de criação ou de fechamento?', 'a de criação');
    return new Promise<void>(() => undefined);
  };
  const card = novoCard('Com dúvida');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => loja.perguntasAbertas(card).length === 1, 'pergunta');
  assert.equal(card.estado, 'rodando');
  fluxo.comentarComoPessoa(card, 'De fechamento', []);
  await ate(() => card.coluna === 'aprovacao', 'aprovação depois da resposta');
  const [primeira, segunda] = chamadas;
  assert.deepEqual([primeira.chave, primeira.sessao, segunda.chave], ['missao', undefined, 'missao']);
  assert.ok(segunda.sessao);
  assert.match(segunda.prompt, /criação ou de fechamento[\s\S]*a de criação[\s\S]*De fechamento/);
  assert.equal(card.execucoes[0].status, 'resposta');
  assert.equal(card.comentarios.find((c) => c.texto === 'De fechamento')?.tipo, 'resposta');
  assert.equal(chamadas.filter((c) => c.chave === 'missao').length, 2, 'a resposta não faz o card voltar depois');
});

test('dúvida sobre o pedido: o card espera quem pediu e continua da mesma conversa', async () => {
  chamadas.length = 0;
  const perguntarAQuemPediu = (p: Pedido) => {
    loja.comentar(p.ctx.card, { autor: p.ctx.autor, papel: p.ctx.papel, tipo: 'pergunta', texto: 'Na tela de vendas ou na de contatos?', opcoes: ['Vendas', 'Contatos'], para: 'solicitante', chave: p.ctx.chave });
    p.ctx.esperando = true;
  };
  roteiro = (p) => (p.ctx.chave === 'missao' && !p.sessao ? perguntarAQuemPediu(p) : caminhoFeliz(p));
  const card = novoCard('Pedido ambíguo');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.estado === 'esperando', 'esperando quem pediu');
  const [pergunta] = loja.perguntasAbertas(card);
  assert.deepEqual([pergunta.para, pergunta.opcoes, card.execucoes.at(-1)?.status], ['solicitante', ['Vendas', 'Contatos'], 'pergunta']);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(chamadas.length, 1, 'ninguém trabalha enquanto espera');
  // A opção clicada responde só a pergunta dela: a técnica continua aberta.
  const tecnica = loja.comentar(card, { autor: 'Orquestrador 1', papel: 'orquestrador', tipo: 'pergunta', texto: 'Índice ou cache?', opcoes: ['Índice', 'Cache'], seguiuCom: 'índice', chave: 'missao' });
  fluxo.comentarComoPessoa(card, 'Vendas', [], { autor: 'Leidi', pergunta: pergunta.id });
  assert.deepEqual(loja.perguntasAbertas(card).map((p) => p.id), [tecnica.id]);
  await ate(() => card.coluna === 'aprovacao', 'aprovação depois da resposta');
  assert.ok(chamadas[1].sessao, 'continua a mesma sessão');
  assert.match(chamadas[1].prompt, /vendas ou na de contatos[\s\S]*Vendas/);

  // Mandou seguir sem responder: o Orquestrador escolhe sozinho.
  chamadas.length = 0;
  const outro = novoCard('Outro ambíguo');
  fluxo.moverCard(outro, 'orquestrador');
  await ate(() => outro.estado === 'esperando', 'esperando de novo');
  fluxo.comentarComoPessoa(outro, 'Pode seguir assim.', [], { confirma: true });
  await ate(() => outro.coluna === 'aprovacao', 'seguiu sem a resposta');
  assert.match(chamadas[1].prompt, /preferiu não responder/);
  roteiro = caminhoFeliz;
});

test('resposta atrasada: o Orquestrador confere, e o trabalho continua ou muda', async () => {
  chamadas.length = 0;
  let travar = true;
  const pergunta = (p: Pedido) => {
    if (p.ctx.chave === 'missao' && !p.ctx.card.missao) perguntar(p, 'Azul ou verde?', 'azul');
    if (p.ctx.chave === 's1' && travar) return new Promise<void>(() => undefined);
    return caminhoFeliz(p);
  };
  roteiro = (p) => {
    if (!p.ctx.card.conferencia) return pergunta(p);
    p.ctx.resultado = { tipo: 'manter', resumo: 'Já está azul.' };
  };
  const card = novoCard('Resposta atrasada');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => chamadas.some((c) => c.chave === 's1') && card.subtarefas[1]?.status === 'feita', 's1 no meio e s2 feita');
  travar = false;
  fluxo.comentarComoPessoa(card, 'Azul mesmo', [], { autor: 'Leidi' });
  assert.deepEqual([card.coluna, card.conferencia?.voltarPara], ['orquestrador', 'desenvolvimento']);
  await ate(() => card.coluna === 'aprovacao', 'aprovação depois de conferir');
  const conferencia = chamadas.find((c) => /Azul mesmo/.test(c.prompt) && c.chave === 'missao')!;
  assert.match(conferencia.prompt, /manter_missao/);
  const s1 = chamadas.filter((c) => c.chave === 's1');
  assert.equal(s1.length, 2);
  assert.ok(s1[1].sessao, 'o dev continua a sessão dele');
  assert.equal(chamadas.filter((c) => c.chave === 's2').length, 1, 'o que estava feito fica');
  assert.equal(card.conferencia, undefined);

  // Já aprovado pelo Tester, e a resposta muda o pedido: só entra a subtarefa nova, com id nunca usado.
  const outro = novoCard('Resposta que muda');
  roteiro = pergunta;
  fluxo.moverCard(outro, 'orquestrador');
  await ate(() => outro.coluna === 'aprovacao', 'aprovado sem resposta');
  roteiro = (p) => {
    if (p.ctx.chave !== 'missao') return caminhoFeliz(p);
    p.ctx.resultado = { tipo: 'missao', resumo: 'verde', analise: 'css', criterios: ['verde'], planoDeTeste: ['ver'], subtarefas: [{ papel: 'frontend', titulo: 'Verde', instrucoes: 'css', repos: ['crm-web'], dependeDe: [] }] };
  };
  fluxo.comentarComoPessoa(outro, 'Verde', []);
  await ate(() => outro.coluna === 'aprovacao' && outro.subtarefas.length === 4, 'ajuste aprovado');
  assert.deepEqual(outro.subtarefas.map((s) => s.id), ['s1', 's2', 's3', 's4']);
});

test('"pode seguir assim" fecha a pergunta sem interromper ninguém', async () => {
  let soltar: () => void = () => undefined;
  roteiro = async (p) => {
    if (p.ctx.chave === 'missao') {
      perguntar(p, 'Azul ou verde?', 'azul');
      await new Promise<void>((r) => (soltar = r));
    }
    return caminhoFeliz(p);
  };
  const card = novoCard('Confirmado');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => loja.perguntasAbertas(card).length === 1, 'pergunta');
  fluxo.comentarComoPessoa(card, 'Pode seguir assim.', [], { confirma: true });
  assert.deepEqual([card.estado, loja.perguntasAbertas(card).length], ['rodando', 0]);
  soltar();
  await ate(() => card.coluna === 'aprovacao', 'seguiu direto');
  assert.equal(card.execucoes.filter((e) => e.chave === 'missao').length, 1);
});

test('card que esperava resposta na versão anterior volta a andar', async () => {
  chamadas.length = 0;
  roteiro = caminhoFeliz;
  const { id } = novoCard('Esperava');
  await fluxo.pararEquipe();
  const arquivo = path.join(raiz, `data/app/equipe/cards/${id}.json`);
  const antigo = JSON.parse(await fs.readFile(arquivo, 'utf8'));
  Object.assign(antigo, {
    coluna: 'orquestrador', estado: 'aguardando', motivo: 'A ou B?',
    retomadas: { missao: { reinicios: 0, inicio: antigo.criadoEm, sessao: 'sessao-antiga' } },
    comentarios: [{ id: 'p1', em: antigo.criadoEm, autor: 'Orquestrador', papel: 'orquestrador', tipo: 'pergunta', texto: 'A ou B?' }],
  });
  await fs.writeFile(arquivo, JSON.stringify(antigo));
  await fluxo.iniciarEquipe();
  await ate(() => loja.obterCard(id).coluna === 'aprovacao', 'andou sozinho');
  assert.equal(chamadas[0].sessao, 'sessao-antiga');
  assert.match(chamadas[0].prompt, /não parar esperando resposta/);
  assert.equal(loja.obterCard(id).motivo, undefined);
  assert.deepEqual(loja.perguntasAbertas(loja.obterCard(id)).map((p) => p.texto), ['A ou B?'], 'a pergunta continua à vista');
});

test('parar interrompe, e tentar de novo continua a mesma sessão', async () => {
  chamadas.length = 0;
  let travar = true;
  roteiro = (p) => (travar ? new Promise<void>(() => undefined) : caminhoFeliz(p));
  const card = novoCard('Parar no meio');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => chamadas.length === 1, 'começou');
  assert.throws(() => fluxo.moverCard(card, 'concluido'), /Pare antes/);
  fluxo.pararCard(card);
  await ate(() => fluxo.equipeOcupada() === 0, 'parou');
  assert.equal(card.estado, 'parado');
  assert.equal(card.execucoes.at(-1)?.status, 'parada');
  travar = false;
  fluxo.tentarDeNovo(card);
  await ate(() => card.coluna === 'aprovacao', 'terminou');
  assert.ok(chamadas[1].sessao);
});

test('depois de um reinício, o card continua de onde estava', async () => {
  chamadas.length = 0;
  let travar = true;
  roteiro = (p) => (p.ctx.chave === 's1' && travar ? new Promise<void>(() => undefined) : caminhoFeliz(p));
  const { id } = novoCard('Deploy no meio');
  fluxo.moverCard(loja.obterCard(id), 'orquestrador');
  await ate(() => chamadas.some((c) => c.chave === 's1') && loja.obterCard(id).subtarefas[1]?.status === 'feita', 's1 travada e s2 feita');
  await fluxo.pararEquipe();
  assert.equal(JSON.parse(await fs.readFile(path.join(raiz, `data/app/equipe/cards/${id}.json`), 'utf8')).estado, 'rodando');
  travar = false;
  await fluxo.iniciarEquipe();
  await ate(() => loja.obterCard(id).coluna === 'aprovacao', 'terminou depois do reinício');
  const s1 = chamadas.filter((c) => c.chave === 's1');
  assert.equal(s1.length, 2);
  assert.ok(s1[1].sessao, 'retoma a sessão');
  assert.equal(chamadas.filter((c) => c.chave === 's2').length, 1, 'o que estava feito não roda de novo');
});

test('etapa sem entrega vira erro com motivo, e o resto do quadro segue', async () => {
  roteiro = (p) => (p.ctx.card.titulo === 'Sem entrega' ? undefined : caminhoFeliz(p));
  const ruim = novoCard('Sem entrega');
  const bom = novoCard('Segue o jogo');
  fluxo.moverCard(ruim, 'orquestrador');
  fluxo.moverCard(bom, 'orquestrador');
  await ate(() => ruim.estado === 'erro' && bom.coluna === 'aprovacao', 'um falha, outro termina');
  assert.match(ruim.motivo ?? '', /sem entregar/);
});

test('aprovado depois que a main andou: entra por cima, sem perder o que outro dev publicou', async () => {
  roteiro = async (p) => {
    if (!p.ctx.chave.startsWith('s')) return caminhoFeliz(p);
    commit(p, p.ctx.card.subtarefas.find((s) => s.id === p.ctx.chave)!.repos[0], 'sem-conflito.txt');
    p.ctx.resultado = { tipo: 'tarefa', resumo: 'pronta' };
  };
  const card = novoCard('Main andou');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'aprovação');
  await outroDevPublica('crm-web', 'outro.txt', 'de outro dev');
  fluxo.moverCard(card, 'concluido');
  await ate(() => card.coluna === 'concluido', 'publicado');
  assert.deepEqual(naMain('crm-web').slice(0, 3), ['s3: sem-conflito.txt', 's2: sem-conflito.txt', 'de fora: outro.txt']);
});

test('conflito com a main: volta para os devs, e nenhum repositório publica pela metade', async () => {
  roteiro = async (p) => {
    const sub = p.ctx.card.subtarefas.find((s) => s.id === p.ctx.chave);
    if (!sub) return caminhoFeliz(p);
    const pasta = path.join(p.ctx.pasta, sub.repos[0]);
    if (sub.titulo.startsWith('Resolver o conflito')) {
      assert.match(p.prompt, /disputado\.txt[\s\S]*git rebase origin\/main/);
      git(pasta, 'fetch', '-q', 'origin');
      assert.throws(() => git(pasta, 'rebase', 'origin/main'));
      await fs.writeFile(path.join(pasta, 'disputado.txt'), 'os dois\n');
      git(pasta, 'add', '-A');
      git(pasta, '-c', 'core.editor=true', 'rebase', '--continue');
    } else if (sub.titulo !== 'Ligar') commit(p, sub.repos[0], 'disputado.txt');
    p.ctx.resultado = { tipo: 'tarefa', resumo: 'pronta' };
  };
  const card = novoCard('Conflito');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'aprovação');
  const apiAntes = naMain('crm-api');
  await outroDevPublica('crm-web', 'disputado.txt', 'de outro dev\n');
  fluxo.moverCard(card, 'concluido');
  await ate(() => card.coluna !== 'aprovacao', 'devolvido');
  assert.deepEqual(naMain('crm-api'), apiAntes, 'o backend não entra sozinho');
  assert.match(card.comentarios.find((c) => /Ainda não publiquei/.test(c.texto))!.texto, /disputado\.txt/);
  assert.equal(card.subtarefas.at(-1)!.papel, 'frontend');
  await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'aprovação de novo');
  assert.equal(card.entrega?.repos.find((r) => r.nome === 'crm-web')?.publicado, true, 'a branch reescrita sobe');
  fluxo.moverCard(card, 'concluido');
  await ate(() => card.coluna === 'concluido', 'publicado');
  assert.equal(git(path.join(raiz, 'origem/crm-web'), 'show', 'main:disputado.txt'), 'os dois');
});

test('trava do repositório no push: o card volta para os devs com a saída, sem o ambiente do servidor', async () => {
  const base = path.join(repos.pastaDoProjeto({ id: 'crm' }), 'base', 'crm-web');
  const ganchos = path.join(raiz, 'ganchos');
  await fs.mkdir(ganchos, { recursive: true });
  await fs.writeFile(path.join(ganchos, 'pre-push'), '#!/bin/sh\necho "NODE_ENV=[$NODE_ENV]"\n[ -f changelog.md ] || { echo "falta o changelog" >&2; exit 1; }\n', { mode: 0o755 });
  git(base, 'config', 'core.hooksPath', ganchos);
  process.env.NODE_ENV = 'production';
  try {
    roteiro = async (p) => {
      const sub = p.ctx.card.subtarefas.find((s) => s.id === p.ctx.chave);
      if (!sub?.titulo.startsWith('Passar nas travas')) return caminhoFeliz(p);
      assert.match(p.prompt, /NODE_ENV=\[\]\nfalta o changelog/);
      commit(p, 'crm-web', 'changelog.md');
      p.ctx.resultado = { tipo: 'tarefa', resumo: 'changelog escrito' };
    };
    const card = novoCard('Trava');
    fluxo.moverCard(card, 'orquestrador');
    await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'aprovação depois da correção');
    assert.equal(card.rodada, 2);
    assert.equal(card.subtarefas.at(-1)!.titulo, 'Passar nas travas de publicação de crm-web');
    assert.equal(card.entrega?.repos.every((r) => r.publicado), true);
    fluxo.moverCard(card, 'concluido');
    await ate(() => card.coluna === 'concluido', 'publicado');
    assert.ok(naMain('crm-web').includes('s4: changelog.md'));
  } finally {
    delete process.env.NODE_ENV;
    git(base, 'config', '--unset', 'core.hooksPath');
  }
});

test('travas em dois repositórios: uma volta só para consertar tudo, sem gastar as reprovações do Tester', async () => {
  const bases = ['crm-api', 'crm-web'].map((r) => path.join(repos.pastaDoProjeto({ id: 'crm' }), 'base', r));
  const ganchos = path.join(raiz, 'ganchos-dos-dois');
  let testes = 0;
  roteiro = async (p) => {
    const sub = p.ctx.card.subtarefas.find((s) => s.id === p.ctx.chave);
    if (sub?.titulo.startsWith('Passar nas travas')) {
      commit(p, sub.repos[0], 'novidades.md');
      p.ctx.resultado = { tipo: 'tarefa', resumo: 'pronto' };
    } else if (p.ctx.chave === 'teste' && ++testes === 2) {
      p.ctx.resultado = { tipo: 'veredito', aprovado: false, resumo: 'quebrou', criterios: [], problemas: [{ papel: 'backend', titulo: 'Voltar a rota', descricao: 'x', repos: ['crm-api'] }] };
    } else await caminhoFeliz(p);
  };
  const card = novoCard('Duas travas');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'aprovação');
  // As travas chegam depois: quem barra é a publicação na main.
  await fs.mkdir(ganchos, { recursive: true });
  await fs.writeFile(path.join(ganchos, 'pre-push'), '#!/bin/sh\n[ -f novidades.md ] || { echo "faltam as novidades" >&2; exit 1; }\n', { mode: 0o755 });
  for (const b of bases) git(b, 'config', 'core.hooksPath', ganchos);
  try {
    const antes = [naMain('crm-api'), naMain('crm-web')];
    fluxo.moverCard(card, 'concluido');
    await ate(() => card.coluna !== 'aprovacao', 'devolvido');
    assert.deepEqual(card.subtarefas.slice(3).map((x) => x.repos[0]), ['crm-api', 'crm-web']);
    assert.deepEqual([naMain('crm-api'), naMain('crm-web')], antes);
    // Recusa e reprovação em seguida: com limite 2, contar as duas juntas pararia o card.
    await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'aprovação depois da reprovação');
    assert.deepEqual([card.rodada, card.recusas, testes], [3, 1, 3]);
    fluxo.moverCard(card, 'concluido');
    await ate(() => card.coluna === 'concluido', 'publicado');
  } finally {
    for (const b of bases) git(b, 'config', '--unset', 'core.hooksPath');
  }
});

test('publicaram o card por fora, em cima de outra base: ele se conclui sem publicar de novo', async () => {
  let segurar: (() => void) | undefined;
  let testes = 0;
  roteiro = async (p) => {
    if (p.ctx.chave === 'teste' && ++testes === 2) await new Promise<void>((r) => (segurar = r));
    if (!p.ctx.chave.startsWith('s')) return caminhoFeliz(p);
    commit(p, p.ctx.card.subtarefas.find((s) => s.id === p.ctx.chave)!.repos[0], `por-fora-${p.ctx.chave}.txt`);
    p.ctx.resultado = { tipo: 'tarefa', resumo: 'pronta' };
  };
  const card = novoCard('Publicado por fora');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'aprovação');
  fluxo.moverCard(card, 'testes');
  await ate(() => segurar, 'testando de novo');
  await outroDevPublica('crm-web', 'base-nova.txt', 'x');
  for (const r of ['crm-api', 'crm-web']) {
    const pasta = await fs.mkdtemp(path.join(raiz, 'por-fora-'));
    git(pasta, 'clone', '-q', path.join(raiz, 'origem', r), '.');
    git(pasta, 'checkout', '-q', card.entrega!.branch);
    git(pasta, 'rebase', '-q', 'origin/main');
    git(pasta, 'push', '-q', 'origin', 'HEAD:main');
  }
  const antes = naMain('crm-web');
  segurar!();
  await ate(() => card.coluna === 'concluido', 'concluído sozinho');
  assert.deepEqual(naMain('crm-web'), antes);
  assert.equal(card.entrega?.repos.every((r) => r.principal), true);
});

test('concluído sem entrar na main: mostra isso e publica depois, mesmo com a pasta já apagada', async () => {
  roteiro = caminhoFeliz;
  const card = novoCard('Ficou de fora');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'aprovação');
  // Como os cards fechados antes de existir a publicação.
  await repos.limparPasta(loja.obterProjeto('crm'), card);
  card.coluna = 'concluido';
  const noQuadro = () => fluxo.quadro().cards.find((c) => c.id === card.id)!;
  assert.deepEqual(noQuadro().aPublicar.map((r) => r.nome), ['crm-api', 'crm-web']);
  fluxo.publicarAprovado(card);
  await ate(() => card.coluna === 'concluido', 'publicado');
  assert.deepEqual(noQuadro().aPublicar, []);
  assert.equal(naMain('crm-api')[0], 's1: backend.txt');
  assert.throws(() => fluxo.publicarAprovado(card), /não há nada deste card para publicar/);
});

test('o servidor caiu no meio da publicação: ela recomeça sozinha', async () => {
  roteiro = caminhoFeliz;
  const { id } = novoCard('Caiu no meio');
  fluxo.moverCard(loja.obterCard(id), 'orquestrador');
  await ate(() => loja.obterCard(id).coluna === 'aprovacao' && loja.obterCard(id).estado === 'parado', 'aprovação');
  const antes = naMain('crm-web').length;
  fluxo.moverCard(loja.obterCard(id), 'concluido');
  await fluxo.pararEquipe();
  assert.equal(JSON.parse(await fs.readFile(path.join(raiz, `data/app/equipe/cards/${id}.json`), 'utf8')).estado, 'rodando');
  await fluxo.iniciarEquipe();
  await ate(() => loja.obterCard(id).coluna === 'concluido', 'publicado na volta');
  assert.equal(naMain('crm-web').length, antes + 2);
});

test('dois cards são planejados ao mesmo tempo, e um sabe do outro', async () => {
  chamadas.length = 0;
  const soltar: Array<() => void> = [];
  roteiro = async (p) => {
    if (p.ctx.chave === 'missao') await new Promise<void>((r) => soltar.push(r));
    return caminhoFeliz(p);
  };
  const cards = [novoCard('Primeiro da dupla'), novoCard('Segundo da dupla')];
  for (const c of cards) fluxo.moverCard(c, 'orquestrador');
  await ate(() => soltar.length === 2, 'dois Orquestradores juntos');
  assert.deepEqual(chamadas.map((c) => c.membro), ['Orquestrador 1', 'Orquestrador 2']);
  assert.match(chamadas[1].prompt, /Outros cards em andamento[\s\S]*Primeiro da dupla/);
  for (const f of soltar) f();
  await ate(() => cards.every((c) => c.coluna === 'aprovacao'), 'os dois prontos');
});

test('frontend e backend do mesmo card: andam juntos, sem dividir portas', () => {
  const sub = (papel: 'frontend' | 'backend', repo: string, dependeDe: number[] = []) => ({ papel, titulo: repo, instrucoes: '', repos: [repo], dependeDe });
  const missao = (...subtarefas: ReturnType<typeof sub>[]) => ({ tipo: 'missao' as const, resumo: '', analise: '', criterios: ['a'], planoDeTeste: ['b'], subtarefas });
  assert.match(esperaEvitavel(missao(sub('backend', 'crm-api'), sub('frontend', 'crm-web', [1]))) ?? '', /subtarefa 2 \(frontend\) espera a 1/);
  assert.equal(esperaEvitavel(missao(sub('backend', 'crm-api'), sub('frontend', 'crm-web'))), undefined);
  assert.equal(esperaEvitavel(missao(sub('backend', 'crm'), sub('frontend', 'crm', [1]))), undefined, 'mesmo repositório: um por vez');
  const portas = [1, 2, 74].flatMap((n) => ['missao', 's1', 's2', 's3'].map((chave) => portaDaEtapa(n, chave)));
  assert.equal(new Set(portas).size, portas.length);
  assert.ok(portas.every((p) => p >= 20_000 && p + 19 < 32_768 && p % 20 === 0));
});

test('card de antes da troca de nome continua na branch em que começou', async () => {
  const projeto = loja.obterProjeto('crm')!;
  const card = novoCard('Começou antes');
  const antiga = `habblaud/${card.numero}-comecou-antes`;
  const base = path.join(raiz, 'data/workspace/projetos/crm/base/crm-api');
  git(base, 'branch', antiga, git(base, 'commit-tree', '-p', 'origin/main', '-m', 'trabalho já feito', 'origin/main^{tree}'));
  const pasta = await repos.prepararPasta(projeto, card);
  assert.equal(git(path.join(pasta, 'crm-api'), 'rev-parse', '--abbrev-ref', 'HEAD'), antiga);
  assert.equal(git(path.join(pasta, 'crm-api'), 'log', '-1', '--format=%s'), 'trabalho já feito');
  assert.equal(git(path.join(pasta, 'crm-web'), 'rev-parse', '--abbrev-ref', 'HEAD'), antiga, 'os repositórios do card andam na mesma branch');
  loja.apagarCard(card);
});

test('webhook de entrada cria no Backlog, exige projeto e não duplica', () => {
  assert.equal(webhooks.tokenDoWebhookValido('errado'), false);
  assert.equal(webhooks.tokenDoWebhookValido(webhooks.verIntegracoes().entrada.token), true);
  const antes = chamadas.length;
  const { card, novo } = webhooks.receberCard({ title: 'De fora', project: 'crm', priority: 'high', external_id: 'x-1', links: ['https://a.b'] });
  assert.deepEqual([novo, card.coluna, card.estado, card.prioridade, card.origem], [true, 'backlog', 'parado', 'alta', 'webhook']);
  assert.match(card.descricao, /https:\/\/a\.b/);
  assert.deepEqual(webhooks.receberCard({ titulo: 'De novo', projeto: 'CRM', externoId: 'x-1' }), { card, novo: false });
  assert.throws(() => webhooks.receberCard({ titulo: 'x', projeto: 'nao-existe' }), /não existe.*Projetos: crm/);
  assert.throws(() => webhooks.receberCard({ projeto: 'crm' }), /titulo/);
  assert.equal(chamadas.length, antes, 'nenhum agente começa sozinho');
});

test('webhook de saída: assinado, em ordem, com o que mudou e print que abre', async () => {
  await ate(() => webhooks.verIntegracoes().destinos[0].pendentes === 0, 'fila vazia');
  recebidos.length = 0;
  roteiro = caminhoFeliz;
  const card = novoCard('Avisar fora');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao' && webhooks.verIntegracoes().destinos[0].pendentes === 0, 'tudo entregue');
  const meus = recebidos.filter((r) => r.corpo.card?.numero === card.numero);
  const movidos = meus.filter((r) => r.corpo.evento === 'card.movido').map((r) => r.corpo.mudanca.para);
  assert.deepEqual(movidos, ['orquestrador', 'desenvolvimento', 'testes', 'aprovacao']);
  assert.equal(meus[0].corpo.evento, 'card.criado');
  for (const e of ['card.missao', 'card.subtarefa', 'card.comentario', 'card.veredito', 'card.entrega']) assert.ok(meus.some((r) => r.corpo.evento === e), e);
  const { segredo } = webhooks.verIntegracoes().destinos[0];
  const { cabecalhos, bruto } = meus[0];
  const esperado = crypto.createHmac('sha256', segredo).update(`${cabecalhos['x-os-devs-momento']}.${bruto}`).digest('hex');
  assert.equal(cabecalhos['x-os-devs-assinatura'], `sha256=${esperado}`);
  // Quem já recebia os avisos confere pelos nomes de antes da troca de nome.
  for (const n of ['evento', 'id', 'momento', 'assinatura']) assert.equal(cabecalhos[`x-habblaud-${n}`], cabecalhos[`x-os-devs-${n}`], n);
  const print = meus.find((r) => r.corpo.mudanca.comentario?.prints?.length)!.corpo.mudanca.comentario.prints[0];
  const u = new URL(print.url);
  const { linkAssinadoValido } = await import('../auth.js');
  assert.equal(linkAssinadoValido(u.pathname, u.searchParams.get('ate'), u.searchParams.get('a')), true);
  assert.equal(linkAssinadoValido(`${u.pathname}x`, u.searchParams.get('ate'), u.searchParams.get('a')), false);
});

test('destino fora do ar: guarda e mantém a ordem', async () => {
  recebidos.length = 0;
  falharEnvios = 1;
  const card = novoCard('Ordem');
  loja.editarCard(card, { prioridade: 'urgente' });
  await ate(() => falharEnvios === 0, 'primeira tentativa falhou');
  assert.equal(recebidos.length, 0, 'o segundo evento não fura a fila');
  assert.equal(webhooks.verIntegracoes().destinos[0].pendentes, 2);
});

test('segredos do projeto não aparecem em comentário nem voltam pela API', () => {
  loja.definirVariaveis('crm', { DATABASE_URL: 'postgres://u:supersecreta@h/db' });
  const card = novoCard('Segredo');
  loja.comentar(card, { autor: 'x', tipo: 'atualizacao', texto: 'usei postgres://u:supersecreta@h/db' });
  assert.equal(card.comentarios.at(-1)?.texto, 'usei •••');
  assert.ok(!JSON.stringify(fluxo.quadro()).includes('supersecreta'));
  assert.throws(() => loja.definirVariaveis('crm', { PATH: '/x' }), /reservada/);
});

test('links de repositório perigosos são recusados', () => {
  for (const ruim of ['ext::sh -c id', 'file:///etc', '/etc', '--upload-pack=x', 'http://github.com/a/b', 'https://user:tok@github.com/a/b', 'https://github.com/a']) {
    assert.throws(() => loja.validarUrlDoRepo(ruim), /./, ruim);
  }
  assert.equal(loja.validarUrlDoRepo('https://github.com/org/app/tree/main'), 'https://github.com/org/app');
  assert.equal(loja.validarUrlDoRepo('git@github.com:org/app.git'), 'git@github.com:org/app.git');
});

test('o Tester só precisa de print quando a tela mudou, e não aprova com critério falho', () => {
  const projeto = loja.obterProjeto('crm');
  const card = { missao: { criterios: ['a', 'b'] } } as unknown as Card;
  const r = (aprovado: boolean, oks: boolean[], problemas: any[] = [], mudouTela = false) => ({ tipo: 'veredito' as const, aprovado, resumo: '', mudouTela, criterios: oks.map((ok) => ({ criterio: '', ok, evidencia: '' })), problemas });
  assert.match(conferirVeredito(card, projeto, r(true, [true, true], [], true), 0) ?? '', /print/);
  assert.equal(conferirVeredito(card, projeto, r(true, [true, true]), 0), undefined);
  assert.match(conferirVeredito(card, projeto, r(true, [true]), 1) ?? '', /2 critérios/);
  assert.match(conferirVeredito(card, projeto, r(true, [true, false]), 1) ?? '', /falho: 2/);
  assert.match(conferirVeredito(card, projeto, r(false, [true, false]), 1) ?? '', /pelo menos um problema/);
  assert.equal(conferirVeredito(card, projeto, r(true, [true, true], [], true), 2), undefined);
});
