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
const raiz = await fs.mkdtemp(path.join(os.tmpdir(), 'habblaud-equipe-test-'));
Object.assign(process.env, {
  DATA_DIR: path.join(raiz, 'data'),
  APP_PASSWORD: 'senha-de-teste-123',
  APP_URL: 'https://habblaud.teste',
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
const { conferirVeredito } = await import('./ferramentas.js');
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
  return p.ctx.resultado || p.ctx.pergunta ? { ok: true, passos: 3 } : { ok: false, erro: 'o agente encerrou sem entregar a etapa' };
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
  const branch = `habblaud/${card.numero}-filtro-por-data`;
  assert.match(git(path.join(raiz, 'origem/crm-web'), 'log', '--oneline', branch), /s3: frontend\.txt/);
  assert.equal(git(path.join(raiz, 'origem/crm-web'), 'log', '--oneline', 'main').split('\n').length, 1, 'a main não muda');

  fluxo.moverCard(card, 'concluido');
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

test('pergunta pausa o card e a resposta retoma a mesma sessão', async () => {
  chamadas.length = 0;
  roteiro = (p) => {
    if (p.ctx.chave === 'missao' && !p.sessao) {
      p.ctx.pergunta = 'Data de criação ou de fechamento?';
      loja.comentar(p.ctx.card, { autor: p.ctx.autor, papel: p.ctx.papel, tipo: 'pergunta', texto: p.ctx.pergunta });
      return;
    }
    return caminhoFeliz(p);
  };
  const card = novoCard('Com dúvida');
  fluxo.moverCard(card, 'orquestrador');
  await ate(() => card.estado === 'aguardando', 'pergunta');
  assert.equal(card.motivo, 'Data de criação ou de fechamento?');
  fluxo.comentarComoPessoa(card, 'De fechamento', []);
  await ate(() => card.coluna === 'aprovacao', 'aprovação depois da resposta');
  const [primeira, segunda] = chamadas;
  assert.equal(primeira.sessao, undefined);
  assert.ok(segunda.sessao);
  assert.match(segunda.prompt, /De fechamento/);
  assert.equal(card.comentarios.find((c) => c.texto === 'De fechamento')?.tipo, 'resposta');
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
  const esperado = crypto.createHmac('sha256', segredo).update(`${cabecalhos['x-habblaud-momento']}.${bruto}`).digest('hex');
  assert.equal(cabecalhos['x-habblaud-assinatura'], `sha256=${esperado}`);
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

test('o Tester não aprova sem print nem com critério falho', () => {
  const projeto = loja.obterProjeto('crm');
  const card = { missao: { criterios: ['a', 'b'] } } as unknown as Card;
  const r = (aprovado: boolean, oks: boolean[], problemas: any[] = []) => ({ tipo: 'veredito' as const, aprovado, resumo: '', criterios: oks.map((ok) => ({ criterio: '', ok, evidencia: '' })), problemas });
  assert.match(conferirVeredito(card, projeto, r(true, [true, true]), 0) ?? '', /print/);
  assert.match(conferirVeredito(card, projeto, r(true, [true]), 1) ?? '', /2 critérios/);
  assert.match(conferirVeredito(card, projeto, r(true, [true, false]), 1) ?? '', /falho: 2/);
  assert.match(conferirVeredito(card, projeto, r(false, [true, false]), 1) ?? '', /pelo menos um problema/);
  assert.equal(conferirVeredito(card, projeto, r(true, [true, true]), 2), undefined);
});
