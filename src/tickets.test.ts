import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import express from 'express';
import { config } from './config.js';
import { criarAtendimento, type EventoDoSlack } from './estagiario.js';
import { criarSlack, escreverTexto, type ArquivoDoSlack, type Slack } from './slack.js';
import { CODIGO_DE_TAREFA, type ChamarHofOS } from './tarefas.js';
import { criarTickets, enviarAnexo, quadroPorWebhook, type DependenciasDosTickets, type Ficha, type Quadro } from './tickets.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PRINT: ArquivoDoSlack = { id: 'F1', name: 'Tela do erro.png', mimetype: 'image/png', size: PNG.length, url_private_download: 'https://files.slack.com/F1', permalink: 'https://slack.exemplo/F1' };

const FICHA: Ficha = {
  tipo: 'ticket', titulo: 'Agenda da Dra. Ana não abre', resumo: 'A agenda dá erro ao abrir.', contexto: 'Erro 500 na tela.', objetivo: 'A agenda abrir.',
  criterios: ['Agenda abre'], destino: 'HOF/Fixes', prioridade: 'ALTA', alcance: 'CLINICAS', prazo: '2020-01-01', parecida: 'HOF-99999', pergunta: '',
};

async function montar(t: TestContext, extra: Partial<DependenciasDosTickets> = {}) {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'tickets-test-'));
  const antes = { appDir: config.appDir, appUrl: config.appUrl };
  Object.assign(config, { appDir: pasta, appUrl: 'https://servidor.exemplo' });
  t.after(async () => {
    Object.assign(config, antes);
    await fs.rm(pasta, { recursive: true, force: true });
  });
  const falas: Array<{ texto: string; thread?: string }> = [];
  const reacoes: string[] = [];
  const hofos: Array<{ f: string; a: Record<string, unknown> }> = [];
  const cards: Array<Record<string, unknown>> = [];
  const slack: Slack = {
    identidade: async () => ({ usuario: 'UBOT', time: 'T1' }),
    perfil: async (id) => ({ id, nome: id === 'UBOT' ? 'Estagiário' : 'Leidi Costa', daEquipe: id !== 'UFORA' }),
    grupo: async () => ({ id: 'SDEV', pessoas: ['UDEV', 'UDEV2'] }),
    contexto: async () => [],
    responder: async (_c, texto, thread) => void falas.push({ texto, thread }),
    reagir: async (_c, ts, ligar, emoji = 'eyes') => void reacoes.push(`${ligar ? '+' : '-'}${emoji}:${ts}`),
    link: async () => 'https://slack.exemplo/p1',
    baixar: async () => PNG,
  };
  const chamar: ChamarHofOS = async (f, a) => {
    hofos.push({ f, a });
    if (f === 'criar_task_na_esteira') return { codigo: 'HOF-4000', url: 'https://hofos.exemplo/HOF-4000', avisos: [] };
    return { itens: [], ok: true };
  };
  const quadro: Quadro = { enviar: async (c) => (cards.push(c), { numero: 7, url: null }) };
  const deps: DependenciasDosTickets = {
    slack, hofos: (usar) => usar(chamar), mapa: async () => ({ atualizadoEm: 0, abertas: [], entregues: [] }), analisar: async () => FICHA, quadro,
    responsavel: 'eu', pasta: path.join(pasta, 'tickets'), aoPerguntar: async () => undefined,
    formatar: (s, links) => escreverTexto(s, links, CODIGO_DE_TAREFA), ...extra,
  };
  return { deps, slack, chamar, falas, reacoes, hofos, cards, pasta };
}

const criadas = (h: Array<{ f: string }>) => h.filter((x) => x.f === 'criar_task_na_esteira').length;
const mensagem = { canal: 'CTIC', ts: '1797603254.619649', nome: 'Leidi Costa', texto: 'A agenda não abre\nolha o print', arquivos: [PRINT] };

test('ticket vira task com o estagiário de responsável, imagem, pedido original e card no quadro', async (t) => {
  const m = await montar(t);
  await criarTickets(m.deps).abrir(mensagem);
  const { a } = m.hofos[0];
  assert.deepEqual([a.area, a.lista, a.titulo, a.prioridade, a.alcance], ['HOF', 'Fixes', FICHA.titulo, 'ALTA', 'CLINICAS']);
  assert.deepEqual(a.responsaveis, ['eu']);
  assert.equal(a.prazo, undefined, 'prazo no passado não vai');
  const d = String(a.descricao);
  assert.match(d, /## Contexto\nErro 500[\s\S]*## Objetivo[\s\S]*## Critério de conclusão\n- Agenda abre/);
  assert.match(d, /Aberto por \*\*Leidi Costa\*\*[\s\S]*> A agenda não abre\n> olha o print/);
  assert.match(d, /!\[Tela-do-erro\.png\]\(https:\/\/servidor\.exemplo\/anexos\/[\w-]{43}\/Tela-do-erro\.png\)/);
  assert.doesNotMatch(d, /HOF-99999/, 'parecida inventada não vai');
  assert.equal(m.cards[0].externoId, 'HOF-4000');
  assert.equal(m.cards[0].descricao, d);
  assert.equal(m.falas.length, 1);
  assert.equal(m.falas[0].thread, mensagem.ts);
  assert.match(m.falas[0].texto, /Agenda da Dra\. Ana não abre[\s\S]*<https:\/\/hofos\.exemplo\/HOF-4000\|HOF-4000>.*card 7.*com o anexo/);
});

test('quadro fora do ar: avisa uma vez, tenta de novo e não duplica a task', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  let falhas = 2;
  const m = await montar(t, { quadro: { enviar: async () => { if (falhas-- > 0) throw new Error('fora'); return { numero: 8, url: null }; } } });
  const tickets = criarTickets(m.deps);
  await tickets.abrir(mensagem);
  assert.match(m.falas[0].texto, /já está no HofOS.*tentar de novo sozinho/);
  await tickets.retomar();
  assert.equal(falhas, 1, 'antes da hora não tenta');
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(10 * 60_000);
    await tickets.retomar();
  }
  assert.equal(criadas(m.hofos), 1);
  assert.deepEqual(m.falas.map((f) => /Ticket anotado/.test(f.texto)), [false, true]);
  assert.deepEqual(tickets.estado(), { registrados: 1, emAberto: 0, semRegistro: 0 });
});

test('HofOS criou mas a resposta se perdeu: na volta, acha a task em vez de criar outra', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  let existe = false;
  let criou = 0;
  const m = await montar(t, {
    hofos: (usar) => usar(async (f) => {
      if (f === 'criar_task_na_esteira') { criou++; existe = true; throw new Error('timeout'); }
      return { itens: existe ? [{ codigo: 'HOF-4001', titulo: FICHA.titulo, url: 'u' }] : [] };
    }),
  });
  const tickets = criarTickets(m.deps);
  await tickets.abrir(mensagem);
  t.mock.timers.tick(60_000);
  await tickets.retomar();
  assert.equal(criou, 1);
  assert.equal(tickets.codigo(`CTIC:${mensagem.ts}`), 'HOF-4001');
});

test('sem o modelo, o ticket entra na terceira tentativa como a pessoa escreveu', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  const m = await montar(t, { analisar: async () => { throw new Error('spawn codex EAGAIN'); } });
  const tickets = criarTickets(m.deps);
  await tickets.abrir(mensagem);
  assert.match(m.falas[0].texto, /está guardado/);
  assert.doesNotMatch(m.falas[0].texto, /EAGAIN/);
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(10 * 60_000);
    await tickets.retomar();
  }
  assert.equal(m.hofos.at(-1)?.a.titulo, 'A agenda não abre');
  assert.equal(m.hofos.at(-1)?.a.lista, 'Backlog');
  assert.match(m.falas[1].texto, /Ticket anotado/);
});

test('depois de um reinício, continua do disco sem repetir o que já fez', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  const m = await montar(t, { quadro: { enviar: async () => { throw new Error('reiniciando'); } } });
  await criarTickets(m.deps).abrir(mensagem);
  t.mock.timers.tick(60_000);
  const voltou = criarTickets({ ...m.deps, quadro: { enviar: async () => ({ numero: 9, url: null }) }, analisar: async () => assert.fail('já tinha ficha') });
  await voltou.iniciar();
  // A última gravação zera as tentativas: só então o registro acabou.
  const noDisco = async () => JSON.parse(await fs.readFile(path.join(m.deps.pasta, `CTIC-${mensagem.ts}.json`), 'utf8')) as { tentativas: number };
  for (let i = 0; i < 500 && (await noDisco()).tentativas !== 0; i++) await new Promise((ok) => setImmediate(ok));
  assert.equal(voltou.estado().registrados, 1);
  assert.equal(criadas(m.hofos), 1);
});

test('resposta na thread vira comentário com autor e imagem, mesmo chegando antes do registro', async (t) => {
  let soltar!: (f: Ficha) => void;
  const m = await montar(t, { analisar: () => new Promise((ok) => (soltar = ok)) });
  const tickets = criarTickets(m.deps);
  const abrindo = tickets.abrir(mensagem);
  while (!soltar) await new Promise((ok) => setTimeout(ok, 2));
  await tickets.completar(`CTIC:${mensagem.ts}`, { ts: '1797603300.1', nome: 'Eros Vital', texto: 'acontece no celular', arquivos: [PRINT] });
  soltar(FICHA);
  await abrindo;
  const c = m.hofos.filter((h) => h.f === 'comentar_task');
  assert.equal(c.length, 1);
  assert.equal(c[0].a.ref, 'HOF-4000');
  assert.match(String(c[0].a.texto), /\*\*Eros Vital\*\*[\s\S]*> acontece no celular[\s\S]*!\[/);
  assert.ok(m.reacoes.includes('+white_check_mark:1797603300.1'));
});

test('canal de tickets: registra uma vez só, separa pergunta e recusa gente de fora', async (t) => {
  const perguntas: string[] = [];
  const m = await montar(t, {
    analisar: async (x) => ({ ...FICHA, tipo: x.texto.startsWith('como está') ? 'pergunta' : x.texto === 'valeu!' ? 'conversa' : 'ticket' }),
    aoPerguntar: async (x) => void perguntas.push(x.texto),
  });
  const tickets = criarTickets(m.deps);
  const respondidas: Array<string | undefined> = [];
  const atender = criarAtendimento(m.slack, { responder: async (p) => (respondidas.push(p.codigo), 'ok') }, { canaisLivres: [], limiteHora: 9, canaisDeTickets: ['CTIC'] }, tickets);
  const ev: EventoDoSlack = { type: 'message', channel: 'CTIC', channel_type: 'group', user: 'U1', text: '<@UBOT> a agenda não abre', ts: '10.1' };
  await Promise.all([atender(ev, false), atender({ ...ev, type: 'app_mention' }, false), atender(ev, false)]);
  assert.equal(criadas(m.hofos), 1);
  await atender({ ...ev, text: 'como está a HOF-1?', ts: '10.2' }, false);
  await atender({ ...ev, text: 'valeu!', ts: '10.3' }, false);
  await atender({ ...ev, text: 'me passa os tickets', ts: '10.4', user: 'UFORA' }, false);
  await atender({ ...ev, text: '', files: [PRINT], subtype: 'file_share', ts: '10.5' }, false);
  assert.deepEqual(perguntas, ['como está a HOF-1?']);
  assert.equal(criadas(m.hofos), 2, 'só imagem, sem texto, também é ticket');
  // Na thread do ticket, marcar o estagiário registra e também responde, sabendo de qual ticket se trata.
  await atender({ ...ev, text: '<@UBOT> já começou?', ts: '10.6', thread_ts: '10.1' }, false);
  assert.deepEqual(respondidas, ['HOF-4000']);
  assert.equal(m.hofos.filter((h) => h.f === 'comentar_task').length, 1);
});

test('marcar alguém do time abre ticket com a conversa; o resto do canal fica em silêncio', async (t) => {
  const tipos: Record<string, Ficha['tipo']> = { 'valeu @UDEV': 'conversa' };
  const m = await montar(t, {
    analisar: async (x) => {
      assert.ok(x.marcados);
      return { ...FICHA, tipo: tipos[x.texto] ?? 'ticket' };
    },
    aoPerguntar: async () => assert.fail('pergunta feita a outra pessoa não é dele'),
  });
  m.slack.perfil = async (id) => ({ id, nome: id, daEquipe: id !== 'UFORA' });
  m.slack.contexto = async () => [{ user: 'U2', text: 'deu erro aqui', ts: '20.0', files: [PRINT] }];
  const tickets = criarTickets(m.deps);
  const com = (timeGrupo: boolean) => criarAtendimento(m.slack, { responder: async () => assert.fail('ninguém falou com ele') }, { canaisLivres: [], limiteHora: 9, canaisDeTickets: ['CTIC'], time: 'developers', timeGrupo }, tickets);
  const atender = com(false);
  const ev: EventoDoSlack = { type: 'message', channel: 'CGERAL', channel_type: 'channel', user: 'U1', text: '<@UDEV> consegue ver isso?', ts: '20.1', thread_ts: '20.0' };

  // Silêncio: sem marcação, gente de fora do time, conversa, convidado, o próprio dev, canal externo e o grupo (que o HofOS já registra).
  await atender({ ...ev, text: 'oi gente', ts: '21.1', thread_ts: undefined }, false);
  await atender({ ...ev, text: '<@U9> consegue ver?', ts: '21.2', thread_ts: undefined }, false);
  await atender({ ...ev, text: 'valeu <@UDEV>', ts: '21.3', thread_ts: undefined }, false);
  await atender({ ...ev, user: 'UFORA', ts: '21.4', thread_ts: undefined }, false);
  await atender({ ...ev, user: 'UDEV', ts: '21.5', thread_ts: undefined }, false);
  await atender({ ...ev, ts: '21.6', thread_ts: undefined }, true);
  await atender({ ...ev, text: '<!subteam^SDEV|@developers> <@UDEV> vejam', ts: '21.7', thread_ts: undefined }, false);
  assert.deepEqual([m.hofos.length, m.falas.length, m.reacoes.length], [0, 0, 0]);

  await atender(ev, false);
  await atender(ev, false);
  assert.equal(criadas(m.hofos), 1);
  const d = String(m.hofos[0].a.descricao);
  assert.match(d, /Marcou: UDEV\.[\s\S]*Conversa antes do pedido\n> U2: deu erro aqui[\s\S]*!\[Tela-do-erro/);
  assert.equal(m.falas[0].thread, '20.0');
  // A thread agora é um ticket: o que escreverem nela completa, sem abrir outro.
  await atender({ ...ev, user: 'UDEV', text: 'vou olhar <@UDEV2>', ts: '20.2' }, false);
  assert.equal(criadas(m.hofos), 1);
  assert.equal(m.hofos.filter((h) => h.f === 'comentar_task').length, 1);

  await com(true)({ ...ev, text: '<!subteam^SDEV|@developers> vejam', ts: '22.1', thread_ts: undefined }, false);
  assert.equal(criadas(m.hofos), 2);
  assert.match(String(m.hofos.at(-1)?.a.descricao), /Marcou: developers\./);
});

test('"@Estagiário registra isso pro @dev" registra uma vez; se for pergunta, ele responde', async (t) => {
  const perguntas: string[] = [];
  const m = await montar(t, {
    analisar: async (x) => (assert.equal(x.marcados, undefined), { ...FICHA, tipo: x.texto.includes('como estão') ? 'pergunta' : 'ticket' }),
    aoPerguntar: async (x) => void perguntas.push(x.texto),
  });
  const atender = criarAtendimento(m.slack, { responder: async () => assert.fail('não passa por aqui') }, { canaisLivres: [], limiteHora: 9, time: 'developers' }, criarTickets(m.deps));
  const ev: EventoDoSlack = { type: 'message', channel: 'CGERAL', channel_type: 'channel', user: 'U1', text: '<@UBOT> registra isso pro <@UDEV>', ts: '30.1' };
  await Promise.all([atender({ ...ev, type: 'app_mention', channel_type: undefined }, false), atender(ev, false)]);
  await atender({ ...ev, text: '<@UBOT> como estão as tarefas do <@UDEV>?', ts: '30.2' }, false);
  assert.equal(criadas(m.hofos), 1);
  assert.equal(perguntas.length, 1);
});

test('marcação com o modelo fora do ar espera em silêncio, sem registrar conversa como ticket', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  let fora = true;
  const m = await montar(t, { analisar: async () => { if (fora) throw new Error('EAGAIN'); return FICHA; } });
  const tickets = criarTickets(m.deps);
  await tickets.abrir({ ...mensagem, arquivos: [], marcados: ['Gabriel'] });
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(20 * 60_000);
    await tickets.retomar();
  }
  assert.deepEqual([m.hofos.length, m.falas.length], [0, 0]);
  fora = false;
  t.mock.timers.tick(2 * 60 * 60_000);
  await tickets.retomar();
  assert.equal(criadas(m.hofos), 1);
});

test('anexo: imagem abre, o resto só baixa, e endereço errado não sai da pasta', async (t) => {
  const m = await montar(t);
  const id = 'a'.repeat(43);
  await fs.mkdir(path.join(m.pasta, 'anexos', id), { recursive: true });
  await fs.writeFile(path.join(m.pasta, 'anexos', id, 'x.png'), PNG);
  await fs.writeFile(path.join(m.pasta, 'anexos', id, 'x.html'), '<script>1</script>');
  await fs.writeFile(path.join(m.pasta, 'segredo.png'), 'x');
  const app = express().get('/anexos/:id/:nome', enviarAnexo);
  const servidor = http.createServer(app);
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  t.after(() => servidor.close());
  const pegar = (p: string) => fetch(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}/anexos/${p}`);
  const png = await pegar(`${id}/x.png`);
  assert.deepEqual([png.status, png.headers.get('content-type')], [200, 'image/png']);
  const html = await pegar(`${id}/x.html`);
  assert.equal(html.headers.get('content-type'), 'application/octet-stream');
  assert.match(html.headers.get('content-disposition') ?? '', /^attachment/);
  for (const ruim of [`${id}/nao.png`, `${'b'.repeat(43)}/x.png`, `..%2f/segredo.png`, `${id}/..%2f..%2fsegredo.png`]) assert.equal((await pegar(ruim)).status, 404, ruim);
});

test('o token do Slack não vai para outro endereço, e página de login não vira anexo', async () => {
  const pedidos: string[] = [];
  const slack = criarSlack('xoxb-x', (async (u: string) => (pedidos.push(String(u)), new Response('<html>', { headers: { 'content-type': 'text/html' } }))) as unknown as typeof fetch);
  await assert.rejects(slack.baixar('https://slack.com.mal.exemplo/f', 10), /não está no Slack/);
  assert.equal(pedidos.length, 0);
  await assert.rejects(slack.baixar('https://files.slack.com/f', 10), /files:read/);
});

test('card vai para o kanban com o token e o projeto, e recusa vira erro', async (t) => {
  const recebidos: Array<{ auth?: string; corpo: Record<string, unknown> }> = [];
  const servidor = http.createServer((req, res) => {
    let c = '';
    req.on('data', (x) => (c += x)).on('end', () => {
      const corpo = JSON.parse(c) as Record<string, unknown>;
      recebidos.push({ auth: req.headers.authorization, corpo });
      res.writeHead(corpo.projeto === 'hofos' ? 201 : 422).end(JSON.stringify(corpo.projeto === 'hofos' ? { novo: true, card: { numero: 3, url: 'u' } } : { error: 'projeto não existe' }));
    });
  });
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  t.after(() => servidor.close());
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  const card = { titulo: 't', descricao: 'd', prioridade: 'alta', externoId: 'HOF-1', autor: 'A', links: [] };
  assert.deepEqual(await quadroPorWebhook(url, 'hbk_x', 'hofos').enviar(card), { numero: 3, url: 'u' });
  assert.equal(recebidos[0].auth, 'Bearer hbk_x');
  await assert.rejects(quadroPorWebhook(url, 'hbk_x', 'outro').enviar(card), /422.*projeto não existe/);
});
