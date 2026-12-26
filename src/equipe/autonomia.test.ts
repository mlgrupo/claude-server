// Autonomia, vigia e desfazer, com um repositório git de verdade (local) e agentes de mentira.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

const raiz = (await fs.mkdtemp(path.join(os.tmpdir(), 'os-devs-autonomia-test-'))).replaceAll('\\', '/');
Object.assign(process.env, {
  DATA_DIR: path.join(raiz, 'data'),
  APP_PASSWORD: 'senha-de-teste-123',
  CLAUDE_CODE_OAUTH_TOKEN: 'token-falso',
  ESCRITORIO: 'off',
  GIT_CONFIG_GLOBAL: path.join(raiz, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
});
const fluxo = await import('./fluxo.js');
const loja = await import('./loja.js');
const { initBrain } = await import('../brain.js');
const { porqueNaoPublicaSozinho } = await import('./autonomia.js');
const vigia = await import('./vigia.js');
const rotinas = await import('./rotinas.js');
const { fazerBackup, pastaDosBackups } = await import('../backup.js');
const { quadroDoServidor } = await import('../quadro.js');
type Pedido = Parameters<Parameters<typeof fluxo.usarExecutor>[0]>[0];
type Card = import('./tipos.js').Card;

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const naMain = () => git(`${raiz}/origem/app`, 'log', '--format=%s', 'main').split('\n');
const arquivosNaMain = () => git(`${raiz}/origem/app`, 'ls-tree', '--name-only', '-r', 'main').split('\n');

async function ate(condicao: () => unknown, oQue: string): Promise<void> {
  const fim = Date.now() + 20_000;
  while (!condicao()) {
    if (Date.now() > fim) throw new Error(`não aconteceu a tempo: ${oQue}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

let risco: 'baixo' | 'normal' | 'alto' = 'baixo';
let arquivo = 'tela.txt';
let noAr = true;
let alvos = ['app'];
/** Dois commits na mesma linha: desfazer duas vezes daria conflito. */
let doisCommits = false;
const etapas: string[] = [];

fluxo.usarExecutor(async (p: Pedido) => {
  p.aoAbrirSessao(crypto.randomUUID());
  const { ctx } = p;
  etapas.push(ctx.chave);
  if (ctx.chave === 'ambiente') ctx.resultado = { tipo: 'ambiente', situacao: 'pronto', resumo: 'subiu', mapa: '# App', roteiro: 'npm start' };
  else if (ctx.chave === 'missao') {
    ctx.resultado = {
      tipo: 'missao', resumo: 'Muda a tela', analise: 'x', criterios: ['muda'], planoDeTeste: ['abrir'], risco, motivoDoRisco: 'porque sim',
      subtarefas: [{ papel: 'frontend', titulo: 'Tela', instrucoes: 'x', repos: alvos, dependeDe: [] }],
    };
  } else if (ctx.chave === 'teste') {
    ctx.resultado = { tipo: 'veredito', aprovado: true, resumo: 'ok', mudouTela: false, criterios: ctx.card.missao!.criterios.map((criterio) => ({ criterio, ok: true, evidencia: 'vi' })), problemas: [] };
  } else {
    for (const repo of alvos) {
      const pasta = path.join(ctx.pasta, repo);
      await fs.mkdir(path.dirname(path.join(pasta, arquivo)), { recursive: true });
      for (const vez of doisCommits ? [1, 2] : [0]) {
        if (vez) await fs.writeFile(path.join(pasta, arquivo), `vez ${vez}\n`);
        else await fs.appendFile(path.join(pasta, arquivo), `${ctx.chave}\n`);
        git(pasta, 'add', '-A');
        git(pasta, 'commit', '-qm', `${ctx.chave}: ${arquivo}`);
      }
    }
    ctx.resultado = { tipo: 'tarefa', resumo: 'feito' };
  }
  return { ok: true, passos: 1 };
});

const novo = (titulo: string) => loja.criarCard({ titulo, projetoId: 'app' }, 'painel');
const depois = (ms: number) => Date.now() + ms;
/** Quatro olhadas seguidas: uma queda de verdade. */
async function olharComQueda(): Promise<void> {
  noAr = false;
  for (let i = 0; i < vigia.FALHAS_SEGUIDAS; i++) await fluxo.vigiar();
}

before(async () => {
  await fs.writeFile(`${raiz}/gitconfig`, `[user]\n\tname = Teste\n\temail = t@t\n[init]\n\tdefaultBranch = main\n[url "${raiz}/origem/"]\n\tinsteadOf = https://git.teste/org/\n`);
  await fs.mkdir(`${raiz}/semente`, { recursive: true });
  await fs.mkdir(`${raiz}/origem`, { recursive: true });
  git(`${raiz}/semente`, 'init', '-q');
  await fs.writeFile(`${raiz}/semente/README.md`, 'app');
  git(`${raiz}/semente`, 'add', '-A');
  git(`${raiz}/semente`, 'commit', '-qm', 'inicial');
  for (const repo of ['app', 'web']) git(raiz, 'clone', '-q', '--bare', `${raiz}/semente`, `${raiz}/origem/${repo}`);
  vigia.usarSinais({ saude: async () => noAr, esperar: async () => undefined });
  await initBrain();
  await fluxo.iniciarEquipe();
  const projeto = loja.criarProjeto({ nome: 'App', repos: ['https://git.teste/org/app'], saude: 'https://app.teste/saude' });
  fluxo.prepararAmbiente(projeto);
  await ate(() => projeto.ambiente.status === 'pronto', 'ambiente');
});

beforeEach(() => {
  risco = 'baixo';
  arquivo = 'tela.txt';
  noAr = true;
  alvos = ['app'];
  doisCommits = false;
  etapas.length = 0;
});

after(async () => {
  await fluxo.pararEquipe();
  await fs.rm(raiz, { recursive: true, force: true });
});

test('sem autonomia, o card espera alguém arrastar; com ela, começa sozinho e para na aprovação', async () => {
  const parado = novo('Parado');
  fluxo.comecarSozinhos(depois(10 * 60_000));
  assert.equal(parado.coluna, 'backlog');
  loja.apagarCard(parado);

  assert.throws(() => loja.editarProjeto('app', { autonomia: 9 }), /autonomia/);
  loja.editarProjeto('app', { autonomia: 1 });
  const card = novo('Começa sozinho');
  fluxo.comecarSozinhos();
  assert.equal(card.coluna, 'backlog', 'dá um minuto para a pessoa mudar de ideia');
  fluxo.comecarSozinhos(depois(loja.ESPERA_PARA_COMECAR_MS + 1));
  await ate(() => card.coluna === 'aprovacao', 'aprovação');
  assert.deepEqual([card.estado, card.sozinho], ['parado', true]);
  await fluxo.removerCard(card);
});

test('risco alto: começou sozinho, planeja e espera uma pessoa antes de escrever código', async () => {
  risco = 'alto';
  const card = novo('Mexe no login');
  fluxo.comecarSozinhos(depois(loja.ESPERA_PARA_COMECAR_MS + 1));
  await ate(() => card.missao && card.estado === 'parado', 'parou depois da missão');
  assert.equal(card.coluna, 'desenvolvimento');
  assert.match(card.motivo ?? '', /risco/i);
  assert.deepEqual(etapas, ['missao']);
  fluxo.tentarDeNovo(card);
  await ate(() => card.coluna === 'aprovacao', 'seguiu com a pessoa');
  await fluxo.removerCard(card);
});

test('nível 2: risco baixo publica sozinho, a vigia confere e só então conta como pronto', async () => {
  loja.editarProjeto('app', { autonomia: 2 });
  const quadro = quadroDoServidor('app');
  const card = novo('Texto do botão');
  fluxo.comecarSozinhos(depois(loja.ESPERA_PARA_COMECAR_MS + 1));
  await ate(() => card.coluna === 'concluido', 'publicou sozinho');
  assert.ok(arquivosNaMain().includes('tela.txt'));
  assert.equal(card.vigia?.situacao, 'olhando');
  assert.equal(quadro.concluido(card.numero), false, 'ainda conferindo');
  await fluxo.vigiar();
  assert.equal(card.vigia?.situacao, 'olhando');
  await fluxo.vigiar(depois(vigia.JANELA_MS + 1));
  assert.equal(card.vigia?.situacao, 'ok');
  assert.equal(quadro.concluido(card.numero), true);
});

test('quebrou depois de publicar: desfaz na main, devolve aos devs e não publica mais sozinho', async () => {
  arquivo = 'quebra.txt';
  const card = novo('Quebra tudo');
  fluxo.comecarSozinhos(depois(loja.ESPERA_PARA_COMECAR_MS + 1));
  await ate(() => card.coluna === 'concluido', 'publicou');
  await fluxo.vigiar();
  // Uma falha só é troca de versão, não queda.
  noAr = false;
  await fluxo.vigiar();
  noAr = true;
  await fluxo.vigiar();
  assert.equal(card.vigia?.situacao, 'olhando');
  assert.ok(arquivosNaMain().includes('quebra.txt'));

  await olharComQueda();
  noAr = true;
  await ate(() => card.coluna === 'aprovacao', 'consertou e voltou para aprovação');
  assert.match(naMain()[0], /^Desfaz #\d+: Quebra tudo/);
  assert.ok(!arquivosNaMain().includes('quebra.txt'), 'a main voltou ao que era');
  assert.ok(arquivosNaMain().includes('tela.txt'), 'o trabalho dos outros continua');
  assert.deepEqual([card.desfeitos, card.vigia?.situacao], [1, 'desfeito']);
  assert.match(card.subtarefas.at(-1)!.titulo, /Consertar o que quebrou/);
  // Uma pessoa aprova o conserto, e o trabalho inteiro volta.
  fluxo.moverCard(card, 'concluido');
  await ate(() => card.coluna === 'concluido', 'publicou o conserto');
  assert.ok(arquivosNaMain().includes('quebra.txt'));

  // Uma pessoa também pode desfazer, com o sistema no ar.
  fluxo.desfazerPublicacao(card, 'Uma pessoa pediu para desfazer.', 'Você');
  assert.throws(() => fluxo.moverCard(card, 'backlog'), /publicado agora/);
  await ate(() => card.desfeitos === 2 && card.estado === 'erro' && !fluxo.equipeOcupada(), 'na segunda vez, chama uma pessoa');
  assert.ok(!arquivosNaMain().includes('quebra.txt'));
  await fluxo.removerCard(card);
});

test('mudança no banco não publica sozinha nem se desfaz sozinha', async () => {
  arquivo = 'migrations/1.sql';
  const card = novo('Coluna nova');
  fluxo.comecarSozinhos(depois(loja.ESPERA_PARA_COMECAR_MS + 1));
  await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'pediu aprovação');
  assert.ok(!arquivosNaMain().includes('migrations/1.sql'));
  fluxo.moverCard(card, 'concluido');
  await ate(() => card.coluna === 'concluido', 'publicou com a pessoa');
  await olharComQueda();
  await ate(() => card.estado === 'erro', 'avisou');
  assert.match(card.motivo ?? '', /banco de dados/);
  assert.ok(arquivosNaMain().includes('migrations/1.sql'), 'não mexeu na main');
  fluxo.aceitarPublicacao(card);
  assert.deepEqual([card.vigia?.situacao, card.estado], ['ok', 'parado']);
});

test('o que já estava fora antes de publicar não é culpa do card', async () => {
  arquivo = 'outra.txt';
  const card = novo('Publica com o sistema fora');
  noAr = false;
  fluxo.comecarSozinhos(depois(loja.ESPERA_PARA_COMECAR_MS + 1));
  await ate(() => card.comentarios.some((c) => /não está respondendo/.test(c.texto)), 'com o sistema fora, não publica sozinho');
  fluxo.moverCard(card, 'concluido');
  await ate(() => card.coluna === 'concluido', 'publicou com a pessoa');
  await olharComQueda();
  assert.notEqual(card.vigia?.situacao, 'problema');
  assert.equal(card.vigia?.jaEstavaFora, true);
  await fluxo.vigiar(depois(vigia.JANELA_MS + 1));
});

test('quem marcou o Estagiário aprova: nem no nível 2 o card publica sozinho', async () => {
  arquivo = 'pedido.txt';
  const quadro = quadroDoServidor('app');
  const { numero } = await quadro.enviar({ titulo: 'Do Slack', descricao: 'x', prioridade: 'normal', externoId: 'HOF-1', autor: 'Ana', links: [], imagens: [] });
  assert.deepEqual(quadro.iniciar(numero), { ok: true });
  const card = loja.obterCard(String(numero));
  await ate(() => quadro.aprovacao(numero), 'chamou para revisar');
  const primeira = quadro.aprovacao(numero)!;
  assert.equal(primeira.publica, true);
  assert.ok(!arquivosNaMain().includes('pedido.txt'));

  await quadro.comentar(numero, { autor: 'Ana', texto: 'troca a cor', imagens: [] });
  assert.deepEqual(quadro.ajustar(numero), { ok: true });
  assert.equal(quadro.aprovacao(numero), undefined);
  assert.equal(quadro.aprovar(numero, 'Ana').ok, false);
  await ate(() => quadro.aprovacao(numero), 'chamou de novo');
  assert.notEqual(quadro.aprovacao(numero)!.versao, primeira.versao);
  assert.deepEqual(quadro.aprovar(numero, 'Ana'), { ok: true });
  await ate(() => card.coluna === 'concluido', 'publicou');
  assert.ok(card.comentarios.some((c) => c.autor === 'Ana' && /Aprovou pelo Slack/.test(c.texto)));
  await fluxo.vigiar(depois(vigia.JANELA_MS + 1));
});

/** Um card pronto e aprovado por uma pessoa. */
async function publicado(titulo: string, nome: string, projetoId = 'app'): Promise<Card> {
  arquivo = nome;
  const card = loja.criarCard({ titulo, projetoId }, 'painel');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', `${titulo}: aprovação`);
  fluxo.moverCard(card, 'concluido');
  await ate(() => card.coluna === 'concluido' && !fluxo.equipeOcupada(), `${titulo}: publicou`);
  return card;
}

test('dois publicados quase juntos: não dá para saber qual quebrou, então ninguém é desfeito sozinho', async () => {
  loja.editarProjeto('app', { autonomia: 1 });
  const a = await publicado('Inocente', 'inocente.txt');
  const b = await publicado('Culpado', 'culpado.txt');
  await olharComQueda();
  for (const c of [a, b]) {
    assert.deepEqual([c.estado, c.vigia?.situacao], ['erro', 'problema']);
    assert.match(c.motivo ?? '', /quase junto/);
  }
  assert.ok(['inocente.txt', 'culpado.txt'].every((f) => arquivosNaMain().includes(f)));

  // Marcar o Estagiário agora não pode tirar o card da conferência.
  assert.equal(quadroDoServidor('app').iniciar(a.numero).ok, false);
  assert.equal(a.vigia?.situacao, 'problema');
  fluxo.aceitarPublicacao(a);
  fluxo.aceitarPublicacao(b);
});

test('nível 2: o segundo card espera a conferência do primeiro para publicar', async () => {
  const primeiro = await publicado('Primeiro', 'primeiro.txt');
  loja.editarProjeto('app', { autonomia: 2 });
  arquivo = 'segundo.txt';
  const segundo = novo('Segundo');
  fluxo.comecarSozinhos(depois(loja.ESPERA_PARA_COMECAR_MS + 1));
  await ate(() => segundo.esperaVez, 'esperou a vez');
  await fluxo.vigiar();
  assert.ok(!arquivosNaMain().includes('segundo.txt'));
  await fluxo.vigiar(depois(vigia.JANELA_MS + 1));
  assert.equal(primeiro.vigia?.situacao, 'ok');
  await ate(() => segundo.coluna === 'concluido', 'publicou na vez dele');
  assert.equal(segundo.esperaVez, undefined);
  await fluxo.vigiar(depois(vigia.JANELA_MS + 1));
});

test('do Slack: o que ele não vai tocar não começa sozinho, e nada publica sem aprovação', async () => {
  const quadro = quadroDoServidor('app');
  const enviar = (externoId: string, dependeDeGente = false) => quadro.enviar({ titulo: externoId, descricao: 'x', prioridade: 'normal', externoId, autor: 'Ana', links: [], imagens: [], dependeDeGente });
  const deGente = loja.obterCard(String((await enviar('HOF-2', true)).numero));
  assert.equal(deGente.iniciarEm, undefined);

  const projeto = loja.obterProjeto('app');
  const semAmbiente = loja.obterCard(String((await enviar('HOF-3')).numero));
  assert.ok(semAmbiente.iniciarEm);
  loja.definirAmbiente('app', 'erro');
  assert.equal(quadro.iniciar(semAmbiente.numero).ok, false);
  loja.definirAmbiente('app', 'pronto');
  assert.deepEqual([semAmbiente.iniciarEm, semAmbiente.pedeAprovacao], [undefined, true]);
  fluxo.comecarSozinhos(depois(10 * 60_000));
  assert.deepEqual([deGente.coluna, semAmbiente.coluna], ['backlog', 'backlog']);

  // Ticket do canal, num projeto que publica sozinho: começa, mas espera uma pessoa.
  arquivo = 'ticket.txt';
  const doCanal = loja.obterCard(String((await enviar('HOF-4')).numero));
  assert.equal(projeto.autonomia, 2);
  fluxo.comecarSozinhos(depois(loja.ESPERA_PARA_COMECAR_MS + 1));
  await ate(() => doCanal.comentarios.some((c) => /Espero a sua aprovação/.test(c.texto)), 'pediu aprovação');
  assert.ok(!arquivosNaMain().includes('ticket.txt'));
  for (const c of [deGente, semAmbiente, doCanal]) await fluxo.removerCard(c);
});

test('reinício no meio: publicar lembra de onde voltar, e desfazer não tenta duas vezes', async () => {
  loja.editarProjeto('app', { autonomia: 1 });
  doisCommits = true;
  const card = await publicado('Cai no meio', 'cai.txt');
  const item = () => card.entrega!.repos[0];
  const { principal, antes } = item();
  assert.ok(principal && antes);

  // O push entrou, e o servidor caiu antes de anotar.
  Object.assign(item(), { principal: undefined, antes: undefined, enviando: { sha: principal, antes } });
  Object.assign(card, { coluna: 'aprovacao', vigia: undefined });
  fluxo.publicarAprovado(card);
  await ate(() => card.coluna === 'concluido' && !fluxo.equipeOcupada(), 'retomou a publicação');
  assert.deepEqual([item().principal, item().antes, item().enviando], [principal, antes, undefined]);

  // Desfez na main, e o servidor caiu antes de anotar.
  const retrato = structuredClone(card);
  fluxo.desfazerPublicacao(card, 'Quebrou.');
  await ate(() => card.coluna === 'aprovacao' && !fluxo.equipeOcupada(), 'desfez e consertou');
  const desfeitas = () => naMain().filter((s) => /^Desfaz #\d+: Cai no meio/.test(s)).length;
  assert.equal(desfeitas(), 1);
  Object.assign(card, { coluna: 'concluido', estado: 'rodando', entrega: retrato.entrega, desfeitos: 0, vigia: { ...retrato.vigia, situacao: 'desfazendo' } });
  fluxo.desfazerPublicacao(card, 'Quebrou.');
  await ate(() => card.coluna === 'aprovacao' && !fluxo.equipeOcupada(), 'retomou o desfazer');
  assert.equal(desfeitas(), 1, 'não desfez de novo');
  assert.ok(!arquivosNaMain().includes('cai.txt'));
  await fluxo.removerCard(card);
});

test('desfazer mexe só na última publicação do card', async () => {
  const projeto = loja.criarProjeto({ nome: 'Duplo', repos: ['https://git.teste/org/app', 'https://git.teste/org/web'], saude: 'https://app.teste/saude' });
  fluxo.prepararAmbiente(projeto);
  await ate(() => projeto.ambiente.status === 'pronto' && !fluxo.equipeOcupada(), 'ambiente');
  alvos = ['app', 'web'];
  const card = await publicado('Nos dois', 'nos-dois.txt', projeto.id);
  await fluxo.vigiar(depois(vigia.JANELA_MS + 1));
  assert.equal(card.vigia?.situacao, 'ok');

  alvos = ['web'];
  arquivo = 'ajuste.txt';
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.coluna === 'aprovacao' && card.estado === 'parado', 'ajuste pronto');
  fluxo.moverCard(card, 'concluido');
  await ate(() => card.coluna === 'concluido' && !fluxo.equipeOcupada(), 'ajuste publicado');
  await olharComQueda();
  noAr = true;
  await ate(() => card.coluna === 'aprovacao' && !fluxo.equipeOcupada(), 'desfez e consertou');
  const noWeb = git(`${raiz}/origem/web`, 'ls-tree', '--name-only', '-r', 'main').split('\n');
  assert.ok(noWeb.includes('nos-dois.txt') && !noWeb.includes('ajuste.txt'));
  assert.ok(arquivosNaMain().includes('nos-dois.txt'), 'o que funcionava há dias continua no ar');
  await fluxo.removerCard(card);
});

test('publicar sozinho: a lista do que precisa de uma pessoa', () => {
  loja.editarProjeto('app', { autonomia: 2 });
  const projeto = { ...loja.obterProjeto('app'), autonomia: 2 as const, saude: 'https://x' };
  const card = { origem: 'painel', missao: { risco: 'baixo' } } as unknown as Card;
  const ver = (arquivos: string[], extra: Partial<Card> = {}, linhas = 10, perguntas = 0) => porqueNaoPublicaSozinho({ ...card, ...extra }, projeto, { arquivos, linhas }, perguntas);
  assert.equal(ver(['app/src/tela.tsx']), undefined);
  // O nome do repositório não conta, só o caminho dentro dele.
  assert.equal(ver(['auth-web/src/tela.tsx']), undefined);
  for (const [a, porque] of [
    ['app/prisma/migrations/1/migration.sql', /banco/], ['app/src/auth/guard.ts', /login/], ['app/src/cobranca/pix.ts', /dinheiro/], ['app/package-lock.json', /depend/],
    ['app/.github/workflows/ci.yml', /publicação/], ['app/equipe/skills/x/SKILL.md', /instruções/], ['app/.env.production', /segredos/],
  ] as const) assert.match(ver([a]) ?? 'publicou', porque);
  assert.match(ver(['app/a.ts'], {}, 301)!, /grande/);
  assert.match(ver(Array.from({ length: 11 }, (_, i) => `app/${i}.ts`))!, /grande/);
  assert.match(ver([])!, /tamanho/);
  assert.match(ver(['app/a.ts'], {}, 1, 1)!, /pergunta/);
  assert.match(ver(['app/a.ts'], { missao: undefined })!, /risco/);
  for (const e of [{ rotina: 'skills' }, { rotina: 'dependencias' }, { rotina: 'erros' }, { origem: 'webhook' }, { pedeAprovacao: true }, { desfeitos: 1 }] as Partial<Card>[]) assert.ok(ver(['app/a.ts'], e));
});

// ---- Rotinas ----

const erro = (extra: Partial<Parameters<typeof rotinas.assinaturaDoErro>[0]> = {}) => ({
  ocorridoEm: new Date().toISOString(), status: 500, metodo: 'GET', rota: '/api/v1/leads/123', modulo: 'leads', excecao: 'TypeError', mensagem: 'x 1', stack: 'at a.ts:1', ...extra,
});

test('rotinas: uma por dia, sem repetir a que está aberta, e erro que se repete vira um card só', async () => {
  loja.editarProjeto('app', { autonomia: 0, rotinas: ['falhas', 'skills', 'erros'] });
  const segunda = Date.parse('2026-12-21T12:00:00Z');
  // 6 vezes o mesmo erro com números diferentes, 2 de outro e muitas quedas de conferência de saúde.
  const erros = [...Array.from({ length: 6 }, (_, i) => erro({ rota: `/api/v1/leads/${i}`, mensagem: `x ${i}` })), erro({ rota: '/outra' }), erro({ rota: '/outra' }), ...Array.from({ length: 30 }, () => erro({ modulo: 'health' }))];
  const primeira = await rotinas.rodarRotinas(segunda, async () => erros);
  assert.deepEqual(primeira.map((c) => c.rotina).sort(), ['erros', 'falhas']);
  const doErro = primeira.find((c) => c.rotina === 'erros')!;
  assert.match(doErro.titulo, /GET \/api\/v1\/leads\/:id/);
  assert.match(doErro.descricao, /6 vezes/);
  assert.deepEqual([doErro.coluna, doErro.iniciarEm], ['backlog', undefined]);

  assert.deepEqual(await rotinas.rodarRotinas(segunda + 60_000, async () => assert.fail('só de hora em hora')), []);
  const dia2 = await rotinas.rodarRotinas(segunda + 24 * 3_600_000, async () => erros);
  assert.deepEqual(dia2.map((c) => c.rotina), ['skills'], 'a de falhas já nasceu, e o erro já tem card');
  assert.match(dia2[0].descricao, /código de terceiros/);
  const dia9 = await rotinas.rodarRotinas(segunda + 9 * 24 * 3_600_000, async () => { throw new Error('HofOS fora'); });
  assert.deepEqual(dia9, [], 'com a anterior aberta, espera');

  const resumo = rotinas.resumoDaSemana();
  assert.match(resumo, /\*Ficou pronto\*[\s\S]*Do Slack[\s\S]*\*Achei sozinho\* \(3\)/);
  for (const c of [...primeira, ...dia2]) loja.apagarCard(c);
});

// ---- Backup ----

test('backup: uma cópia por dia, sem segredo nem print, e guarda sete', async () => {
  await loja.esperarGravacoes();
  const app = path.join(raiz, 'data/app');
  await fs.mkdir(path.join(app, 'equipe/segredos'), { recursive: true });
  await fs.writeFile(path.join(app, 'equipe/segredos/app.json'), '{"SENHA":"abacaxi"}');
  await fs.writeFile(path.join(app, 'equipe/integracoes.json'), '{"segredo":"x"}');
  const dia = 24 * 3_600_000;
  const inicio = Date.parse('2026-12-01T12:00:00Z');
  const primeiro = (await fazerBackup(inicio))!;
  assert.equal(await fazerBackup(inicio), undefined, 'a do dia já existe');
  const dentro = execFileSync('tar', ['-tzf', path.basename(primeiro)], { cwd: path.dirname(primeiro), encoding: 'utf8' });
  assert.match(dentro, /app\/equipe\/cards\//);
  assert.match(dentro, /brain\//);
  assert.doesNotMatch(dentro, /segredos|integracoes|execucoes|prints\//);
  for (let i = 1; i <= 8; i++) await fazerBackup(inicio + i * dia);
  const guardados = (await fs.readdir(pastaDosBackups())).sort();
  assert.equal(guardados.length, 7);
  assert.equal(guardados[0], 'os-devs-2026-12-03.tar.gz');
});
