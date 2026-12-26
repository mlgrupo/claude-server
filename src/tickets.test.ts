import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import express from 'express';
import { config } from './config.js';
import { ErroDeAgente } from './agentes.js';
import { criarAtendimento, criarPesquisador, type Decisao, type EventoDoSlack } from './estagiario.js';
import { criarSlack, escreverTexto, type ArquivoDoSlack, type Slack } from './slack.js';
import { CODIGO_DE_TAREFA, type ChamarHofOS } from './tarefas.js';
import { criarTickets, enviarAnexo, type DependenciasDosTickets, type Ficha, type Quadro } from './tickets.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PRINT: ArquivoDoSlack = { id: 'F1', name: 'Tela do erro.png', mimetype: 'image/png', size: PNG.length, url_private_download: 'https://files.slack.com/F1', permalink: 'https://slack.exemplo/F1' };

const ANOTADO = 'A agenda da Dra. Ana está dando erro ao abrir, já passei para o time. Te aviso aqui quando resolver.';
const FICHA: Ficha = {
  tipo: 'ticket', titulo: 'Agenda da Dra. Ana não abre', contexto: 'Erro 500 na tela.', objetivo: 'A agenda abrir.',
  criterios: ['Agenda abre'], destino: 'HOF/Fixes', prioridade: 'ALTA', alcance: 'CLINICAS', prazo: '2020-01-01', parecida: 'HOF-99999', pergunta: '', confirmacao: ANOTADO, motivo: '', sugestao: '',
};

async function montar(t: TestContext, extra: Partial<DependenciasDosTickets> = {}) {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'tickets-test-'));
  const antes = { appDir: config.appDir, appUrl: config.appUrl };
  Object.assign(config, { appDir: pasta, appUrl: 'https://servidor.exemplo' });
  t.after(async () => {
    Object.assign(config, antes);
    await fs.rm(pasta, { recursive: true, force: true });
  });
  const falas: Array<{ texto: string; thread?: string; blocos?: Array<Record<string, any>>; canal?: string }> = [];
  const atualizadas: Array<{ ts: string; texto: string; blocos?: Array<Record<string, any>> }> = [];
  const enviados: Array<{ thread?: string; nomes: string[]; comentario?: string }> = [];
  const reacoes: string[] = [];
  const hofos: Array<{ f: string; a: Record<string, unknown> }> = [];
  const cards: Array<Record<string, unknown>> = [];
  const noCard: Array<{ autor: string; texto: string; imagens: unknown[] }> = [];
  const avisos: Parameters<DependenciasDosTickets['redigir']>[0][] = [];
  const kanban = {
    concluido: false as boolean | undefined,
    perguntas: [] as ReturnType<Quadro['perguntas']>,
    situacao: { coluna: 'backlog', estado: 'parado' } as ReturnType<Quadro['situacao']>,
    prints: [] as Array<{ nome: string; conteudo: Buffer; legenda?: string }>,
    inicio: { ok: true } as ReturnType<Quadro['iniciar']>,
    aprovacao: undefined as ReturnType<Quadro['aprovacao']>,
    feito: [] as string[],
  };
  const slack: Slack = {
    identidade: async () => ({ usuario: 'UBOT', time: 'T1' }),
    perfil: async (id) => ({ id, nome: id === 'UBOT' ? 'Estagiário' : 'Leidi Costa', daEquipe: id !== 'UFORA' }),
    grupo: async () => ({ id: 'SDEV', pessoas: ['UDEV', 'UDEV2'] }),
    contexto: async () => [],
    responder: async (canal, texto, thread, blocos) => (falas.push({ texto, thread, ...(blocos ? { blocos, canal } : {}) }), `8${falas.length}.0`),
    atualizar: async (_c, ts, texto, blocos) => void atualizadas.push({ ts, texto, blocos }),
    abrirJanela: async () => undefined,
    publicarInicio: async () => undefined,
    enviarArquivos: async (_c, thread, arquivos, comentario) => void enviados.push({ thread, nomes: arquivos.map((a) => a.nome), comentario }),
    reagir: async (_c, ts, ligar, emoji = 'eyes') => void reacoes.push(`${ligar ? '+' : '-'}${emoji}:${ts}`),
    link: async () => 'https://slack.exemplo/p1',
    baixar: async () => PNG,
  };
  const chamar: ChamarHofOS = async (f, a) => {
    hofos.push({ f, a });
    if (f === 'criar_task_na_esteira') return { codigo: 'HOF-4000', url: 'https://hofos.exemplo/HOF-4000', avisos: [] };
    return { itens: [], ok: true };
  };
  const quadro: Quadro = {
    enviar: async (c) => (cards.push(c), { numero: 7, url: null }),
    comentar: async (_n, c) => void noCard.push(c),
    perguntas: () => kanban.perguntas,
    concluido: () => kanban.concluido,
    entregue: () => 'A agenda voltou a abrir no celular e no computador.',
    situacao: () => kanban.situacao,
    prints: async () => kanban.prints,
    iniciar: () => (kanban.feito.push('iniciou'), kanban.inicio),
    aprovacao: () => kanban.aprovacao,
    aprovar: (_n, quem) => (kanban.feito.push(`aprovado por ${quem}`), (kanban.aprovacao = undefined), { ok: true }),
    ajustar: () => (kanban.feito.push('ajuste'), (kanban.aprovacao = undefined), { ok: true }),
  };
  const deps: DependenciasDosTickets = {
    slack, hofos: (usar) => usar(chamar), mapa: async () => ({ atualizadoEm: 0, abertas: [], entregues: [] }), analisar: async () => FICHA, quadro,
    responsavel: 'eu', pasta: path.join(pasta, 'tickets'), perguntar: async () => ({ resposta: 'resposta pronta', duvida: '' }),
    ler: async () => ({ registrar: true, responder: false, duvida: '', sugestao: '' }),
    redigir: async (a) => (avisos.push(a), a.assunto === 'pronto' ? `A agenda voltou a abrir — pode testar.\n\nAviso ${avisos.length}.` : a.assunto === 'aprovar' ? 'A agenda agora abre no celular. Pode revisar?' : 'A equipe quer saber quem pode representar. Ninguém parou.'),
    formatar: (s) => escreverTexto(s, new Map(), CODIGO_DE_TAREFA), ...extra,
  };
  return { deps, slack, chamar, quadro, falas, reacoes, hofos, cards, noCard, kanban, pasta, avisos, atualizadas, enviados };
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
  assert.deepEqual(m.cards[0].imagens, [{ nome: 'Tela-do-erro.png', conteudo: PNG }]);
  assert.deepEqual(m.falas, [{ texto: ANOTADO, thread: mensagem.ts }]);
});

test('faltando algo essencial, a confirmação já pergunta', async (t) => {
  const m = await montar(t, { analisar: async () => ({ ...FICHA, pergunta: 'Qual clínica?' }) });
  await criarTickets(m.deps).abrir(mensagem);
  assert.equal(m.falas[0].texto, `${ANOTADO} Só me diz uma coisa: Qual clínica?`);
});

test('as confirmações variam: ele lê o que disse antes, e sem o modelo reveza os textos prontos', async (t) => {
  const lidas: string[][] = [];
  const m = await montar(t, { analisar: async (_t, _m, _d, ultimas) => (lidas.push(ultimas), { ...FICHA, confirmacao: lidas.length > 2 ? '' : `Anotei o pedido ${lidas.length}.` }) });
  const tickets = criarTickets(m.deps);
  for (const ts of ['1.1', '1.2', '1.3', '1.4']) await tickets.abrir({ ...mensagem, ts });
  assert.deepEqual(lidas[0], []);
  assert.deepEqual([...lidas[2]].sort(), ['Anotei o pedido 1.', 'Anotei o pedido 2.']);
  assert.equal(new Set(m.falas.map((f) => f.texto)).size, 4);
});

test('card concluído: avisa quem pediu uma vez só, e de novo se o trabalho for reaberto', async (t) => {
  const m = await montar(t);
  const tickets = criarTickets(m.deps);
  await tickets.abrir(mensagem);
  await tickets.retomar();
  assert.equal(m.falas.length, 1, 'enquanto não fica pronto, silêncio');
  m.kanban.concluido = true;
  await tickets.retomar();
  await tickets.retomar();
  assert.equal(m.falas.length, 2);
  assert.equal(m.falas[1].texto, 'A agenda voltou a abrir, pode testar. Aviso 1.', 'um parágrafo só, sem travessão');
  assert.match(m.avisos[0].fatos, /A agenda não abre[\s\S]*O que foi feito: A agenda voltou a abrir no celular/);
  assert.deepEqual(m.avisos[0].ultimas, [ANOTADO]);
  assert.equal(m.falas[1].thread, mensagem.ts);
  assert.equal(tickets.lista()[0].situacao, 'pronto');
  assert.match(String(m.hofos.at(-1)?.a.texto), /card 7 do kanban foi concluído[\s\S]*> A agenda voltou a abrir/);

  // Responderam que faltou algo: entra na tarefa e no card, e espera uma pessoa decidir.
  await tickets.completar(`CTIC:${mensagem.ts}`, { ts: '5.1', nome: 'Eros Vital', texto: 'ainda dá erro no celular', arquivos: [PRINT] });
  assert.equal(m.falas.length, 2);
  assert.ok(tickets.lista().some((l) => l.duvida?.motivo.includes('pode ser que falte algo')));
  assert.deepEqual([m.noCard[0].autor, m.noCard[0].texto, m.noCard[0].imagens.length], ['Eros Vital', 'ainda dá erro no celular', 1]);

  m.kanban.concluido = false;
  await tickets.retomar();
  assert.equal(m.falas.length, 2);
  m.kanban.concluido = true;
  await tickets.retomar();
  assert.equal(m.falas.length, 3);
  assert.match(m.avisos[1].fatos, /agora está valendo/);
});

test('sem o modelo, o aviso de pronto espera um pouco e sai com um texto simples', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  const m = await montar(t, { redigir: async () => { throw new Error('sem assinatura'); } });
  const tickets = criarTickets(m.deps);
  await tickets.abrir(mensagem);
  m.kanban.concluido = true;
  await tickets.retomar();
  assert.equal(m.falas.length, 1, 'tenta de novo antes de desistir do modelo');
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(10 * 60_000);
    await tickets.retomar();
  }
  assert.equal(m.falas.length, 2);
  assert.match(m.falas[1].texto, /: Agenda da Dra\. Ana não abre\./);
});

test('task concluída no HofOS também avisa; a que foi concluída antes não conta', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  let statusDesde = '2026-12-18T14:00:00.000Z';
  const m = await montar(t);
  const chamar: ChamarHofOS = async (f, a) =>
    f === 'buscar_tasks_da_esteira' && a.categoria === 'CONCLUIDO' ? { itens: [{ codigo: 'HOF-4000', titulo: 'x', statusDesde }] } : m.chamar(f, a);
  const tickets = criarTickets({ ...m.deps, hofos: (usar) => usar(chamar) });
  await tickets.abrir(mensagem);
  await tickets.retomar();
  statusDesde = '2026-12-18T15:01:00.000Z';
  await tickets.retomar();
  assert.equal(m.falas.length, 1, 'ainda não é hora de consultar de novo');
  t.mock.timers.tick(5 * 60_000);
  await tickets.retomar();
  assert.match(m.falas[1].texto, /voltou a abrir/);
  assert.equal(m.hofos.filter((h) => h.f === 'comentar_task').length, 0);
});

test('Slack fora do ar na hora do aviso: tenta de novo até conseguir', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  const m = await montar(t);
  const tickets = criarTickets(m.deps);
  await tickets.abrir(mensagem);
  const { responder } = m.slack;
  m.slack.responder = async () => { throw new Error('ETIMEDOUT'); };
  m.kanban.concluido = true;
  await tickets.retomar();
  m.slack.responder = responder;
  t.mock.timers.tick(60_000);
  await tickets.retomar();
  assert.deepEqual(m.falas.map((f) => /voltou a abrir/.test(f.texto)), [false, true]);
});

test('ticket antigo, registrado só no HofOS, ganha o card sem falar de novo no canal', async (t) => {
  const m = await montar(t);
  await criarTickets(m.deps).abrir(mensagem);
  const arquivo = path.join(m.deps.pasta, `CTIC-${mensagem.ts}.json`);
  const { card: _card, ...antigo } = JSON.parse(await fs.readFile(arquivo, 'utf8')) as Record<string, unknown>;
  await fs.writeFile(arquivo, JSON.stringify(antigo));
  const voltou = criarTickets(m.deps);
  await voltou.iniciar();
  for (let i = 0; i < 200 && !voltou.lista()[0].card; i++) await new Promise((ok) => setTimeout(ok, 5));
  assert.deepEqual([m.cards.length, criadas(m.hofos), m.falas.length], [2, 1, 1]);
  assert.equal(m.cards[1].externoId, 'HOF-4000');
});

test('quadro fora do ar: avisa uma vez, tenta de novo e não duplica a task', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  let falhas = 2;
  const m = await montar(t);
  m.quadro.enviar = async () => { if (falhas-- > 0) throw new Error('fora'); return { numero: 8, url: null }; };
  const tickets = criarTickets(m.deps);
  await tickets.abrir(mensagem);
  assert.match(m.falas[0].texto, /tentar de novo sozinho/);
  await tickets.retomar();
  assert.equal(falhas, 1, 'antes da hora não tenta');
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(10 * 60_000);
    await tickets.retomar();
  }
  assert.equal(criadas(m.hofos), 1);
  assert.deepEqual(m.falas.map((f) => f.texto === ANOTADO), [false, true]);
  assert.deepEqual(tickets.estado(), { registrados: 1, emAberto: 0, semRegistro: 0, duvidas: 0 });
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
  assert.match(m.falas[0].texto, /Recebi aqui/);
  assert.doesNotMatch(m.falas[0].texto, /EAGAIN/);
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(10 * 60_000);
    await tickets.retomar();
  }
  assert.equal(m.hofos.at(-1)?.a.titulo, 'A agenda não abre');
  assert.equal(m.hofos.at(-1)?.a.lista, 'Backlog');
  assert.match(m.falas[1].texto, /avis|volto|chamo/i);
});

test('depois de um reinício, continua do disco sem repetir o que já fez', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T15:00:00Z') });
  const m = await montar(t);
  await criarTickets({ ...m.deps, quadro: { ...m.quadro, enviar: async () => { throw new Error('reiniciando'); } } }).abrir(mensagem);
  t.mock.timers.tick(60_000);
  const voltou = criarTickets({ ...m.deps, analisar: async () => assert.fail('já tinha ficha') });
  await voltou.iniciar();
  // A última gravação zera as tentativas: só então o registro acabou.
  const noDisco = async () => JSON.parse(await fs.readFile(path.join(m.deps.pasta, `CTIC-${mensagem.ts}.json`), 'utf8')) as { tentativas: number };
  for (let i = 0; i < 500 && (await noDisco()).tentativas !== 0; i++) await new Promise((ok) => setTimeout(ok, 10));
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

test('canal de tickets: registra uma vez só, responde pergunta, deixa passar conversa e recusa gente de fora', async (t) => {
  const perguntas: Array<[string, string | undefined]> = [];
  const m = await montar(t, {
    analisar: async (x) => ({ ...FICHA, tipo: x.texto.startsWith('como está') ? 'pergunta' : x.texto === 'valeu!' ? 'conversa' : 'ticket' }),
    perguntar: async (p) => (perguntas.push([p.texto, p.codigo]), { resposta: 'Está quase pronto.', duvida: '' }),
    ler: async (c) => ({ registrar: !c.texto.includes('?'), responder: c.texto.includes('?'), duvida: '', sugestao: '' }),
  });
  const tickets = criarTickets(m.deps);
  const atender = criarAtendimento(m.slack, { responder: async () => assert.fail('no canal de tickets, tudo passa pela análise') }, { canaisLivres: [], limiteHora: 9, canaisDeTickets: ['CTIC'] }, tickets);
  const ev: EventoDoSlack = { type: 'message', channel: 'CTIC', channel_type: 'group', user: 'U1', text: '<@UBOT> a agenda não abre', ts: '10.1' };
  await Promise.all([atender(ev, false), atender({ ...ev, type: 'app_mention' }, false), atender(ev, false)]);
  assert.equal(criadas(m.hofos), 1);
  await atender({ ...ev, text: 'como está a HOF-1?', ts: '10.2' }, false);
  await atender({ ...ev, text: 'valeu!', ts: '10.3' }, false);
  await atender({ ...ev, text: 'me passa os tickets', ts: '10.4', user: 'UFORA' }, false);
  await atender({ ...ev, text: '', files: [PRINT], subtype: 'file_share', ts: '10.5' }, false);
  assert.equal(criadas(m.hofos), 2, 'só imagem, sem texto, também é ticket');
  assert.deepEqual(m.falas.filter((f) => f.texto === 'Está quase pronto.').map((f) => f.thread), ['10.2']);
  assert.deepEqual(m.falas.filter((f) => f.thread === '10.3'), []);
  // Na thread do ticket: pergunta é respondida sabendo de qual ticket se trata, sem virar comentário.
  await atender({ ...ev, text: 'já começou?', ts: '10.6', thread_ts: '10.1' }, false);
  assert.deepEqual(perguntas, [['como está a HOF-1?', undefined], ['já começou?', 'HOF-4000']]);
  assert.equal(m.hofos.filter((h) => h.f === 'comentar_task').length, 0);
  // Na thread de uma pergunta, o problema que aparecer ainda pode virar ticket.
  await atender({ ...ev, text: 'então registra isso', ts: '10.7', thread_ts: '10.2' }, false);
  assert.equal(criadas(m.hofos), 3);
  assert.deepEqual(tickets.lista().map((l) => l.situacao), ['registrado', 'registrado', 'ignorada', 'respondida', 'registrado']);
});

test('pergunta para quem pediu vai para a thread uma vez só, marcando a pessoa, com botões', async (t) => {
  const m = await montar(t, { redigir: async () => { throw new Error('sem assinatura'); } });
  const tickets = criarTickets(m.deps);
  await tickets.abrir({ ...mensagem, usuario: 'ULEIDI' });
  m.falas.length = 0;
  m.kanban.perguntas = [{ id: 'p1', texto: `**Quem** pode representar? ${'x'.repeat(4_000)}`, opcoes: ['Só a gerente', 'Toda a recepção'] }];
  await tickets.retomar();
  await tickets.retomar();
  assert.equal(m.falas.length, 1);
  const [fala] = m.falas;
  assert.equal(fala.thread, mensagem.ts);
  assert.match(fala.texto, /^<@ULEIDI> O time precisa de uma resposta sua[\s\S]*\*Quem\* pode representar\?/);
  assert.ok(fala.texto.length < 3_000, 'pergunta longa é cortada');
  const botoes = fala.blocos?.find((b) => b.type === 'actions');
  assert.deepEqual(botoes?.elements.map((e: any) => [e.text.text, JSON.parse(e.value)]), [
    ['Só a gerente', { t: `CTIC:${mensagem.ts}`, p: 'p1', i: 0 }],
    ['Toda a recepção', { t: `CTIC:${mensagem.ts}`, p: 'p1', i: 1 }],
  ]);
  await criarTickets(m.deps).iniciar();
  await new Promise((ok) => setTimeout(ok, 30));
  assert.equal(m.falas.length, 1, 'continua marcada depois de um reinício');

  // O clique vale como resposta: vai para o card e para a task, e o botão vira a escolha.
  await tickets.escolher(`CTIC:${mensagem.ts}`, 'p1', 1, 'Leidi Costa');
  assert.deepEqual(m.noCard.at(-1), { autor: 'Leidi Costa', texto: 'Toda a recepção', imagens: [], pergunta: 'p1' });
  assert.match(String(m.hofos.at(-1)?.a.texto), /Leidi Costa\*\* respondeu no Slack[\s\S]*Resposta:\*\* Toda a recepção/);
  assert.equal(m.atualizadas.at(-1)?.ts, '81.0');
  assert.match(JSON.stringify(m.atualizadas.at(-1)?.blocos), /Leidi Costa escolheu: \*Toda a recepção\*/);
  // Respondida, o segundo clique não faz nada.
  m.kanban.perguntas = [];
  await tickets.escolher(`CTIC:${mensagem.ts}`, 'p1', 0, 'Eros');
  assert.equal(m.noCard.length, 1);
});

test('não entendeu o que a pessoa quer: pergunta a ela com botões, e segue pelo que ela escolher', async (t) => {
  const vezes = { analise: 0 };
  const m = await montar(t, {
    analisar: async (x) => {
      vezes.analise++;
      if (x.conversa?.some((c) => c.includes('Estagiário:'))) return FICHA;
      return { ...FICHA, tipo: 'duvida', duvidaPara: 'solicitante', pergunta: 'Você quer que eu abra um pedido para mudar a cor da agenda?', motivo: 'Pode ser só uma ideia.' };
    },
  });
  const tickets = criarTickets(m.deps);
  await tickets.abrir({ ...mensagem, ts: '6.1', usuario: 'ULEIDI', texto: 'a agenda podia ser azul', arquivos: [] });
  assert.equal(criadas(m.hofos), 0, 'não registra antes de saber');
  assert.equal(m.falas.length, 1);
  assert.match(m.falas[0].texto, /^<@ULEIDI> Você quer que eu abra um pedido/);
  assert.deepEqual(m.falas[0].blocos?.find((b) => b.type === 'actions')?.elements.map((e: any) => JSON.parse(e.value).a), ['registrar', 'responder', 'ignorar']);
  assert.match(tickets.lista()[0].duvida?.motivo ?? '', /Perguntei a Leidi Costa/);

  await tickets.intencao('CTIC:6.1', 'registrar', 'Leidi Costa');
  for (let i = 0; i < 200 && tickets.estado().registrados === 0; i++) await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(criadas(m.hofos), 1);
  assert.match(JSON.stringify(m.atualizadas.at(-1)?.blocos), /Leidi Costa escolheu: \*É um pedido, pode registrar\*/);
  await tickets.intencao('CTIC:6.1', 'ignorar', 'Leidi Costa');
  assert.equal(criadas(m.hofos), 1, 'o segundo clique não muda nada');

  // Respondeu por escrito: ele relê com a resposta e registra.
  await tickets.abrir({ ...mensagem, ts: '6.2', usuario: 'ULEIDI', texto: 'e o relatório podia ser verde', arquivos: [] });
  assert.equal(await tickets.esclarecer('CTIC:6.2', { ts: '6.3', nome: 'Leidi Costa', texto: 'sim, registra', arquivos: [] }), true);
  assert.equal(criadas(m.hofos), 2);
  assert.match(String(m.hofos.at(-1)?.a.descricao), /> sim, registra[\s\S]*Conversa antes do pedido[\s\S]*relatório podia ser verde[\s\S]*Estagiário: <@ULEIDI>/);
  assert.equal(await tickets.esclarecer('CTIC:6.2', { ts: '6.4', nome: 'Leidi Costa', texto: 'oi', arquivos: [] }), false, 'só uma vez');
});

test('formulário: o Estagiário posta o pedido, mostra em que pé está, sobe os prints e marca quem pediu no fim', async (t) => {
  const m = await montar(t, { canalDoFormulario: 'CTIC' });
  const tickets = criarTickets(m.deps);
  const { ts } = await tickets.abrirDoFormulario({
    usuario: 'ULEIDI', nome: 'Leidi Costa', projeto: 'hofos', projetoNome: 'HofOS', solicitacao: 'Agenda não abre', descricao: 'Desde ontem, <!channel> no celular.', arquivos: [PRINT],
  });
  const raiz = m.falas[0];
  assert.equal(raiz.thread, undefined, 'a mensagem do ticket abre a conversa');
  assert.match(JSON.stringify(raiz.blocos), /Agenda não abre[\s\S]*&lt;!channel&gt;[\s\S]*<@ULEIDI>[\s\S]*Recebido/);
  assert.equal(m.cards[0].projeto, 'hofos');
  assert.match(String(m.hofos[0].a.descricao), /Projeto: HofOS[\s\S]*Solicitação: Agenda não abre/);
  assert.deepEqual(m.enviados[0], { thread: ts, nomes: ['Tela-do-erro.png'], comentario: 'Prints do pedido' });
  assert.match(JSON.stringify(m.atualizadas.at(-1)?.blocos), /HOF-4000[\s\S]*Card #7[\s\S]*Na fila/);
  m.kanban.situacao = { coluna: 'orquestrador', estado: 'esperando' };
  await tickets.retomar();
  assert.match(JSON.stringify(m.atualizadas.at(-1)?.blocos), /Esperando sua resposta/);
  const atualizacoes = m.atualizadas.length;
  await tickets.retomar();
  assert.equal(m.atualizadas.length, atualizacoes, 'só atualiza quando muda');
  assert.deepEqual(tickets.doUsuario('ULEIDI').map((x) => [x.titulo, x.situacao, x.projeto]), [['Agenda não abre', 'esperando', 'HofOS']]);

  m.kanban.prints = [{ nome: 'Agenda aberta.png', conteudo: PNG }];
  m.kanban.concluido = true;
  await tickets.retomar();
  assert.match(m.falas.at(-1)!.texto, /^<@ULEIDI> A agenda voltou a abrir/);
  assert.deepEqual(m.enviados.at(-1), { thread: ts, nomes: ['Agenda aberta.png'], comentario: 'O que mudou na tela' });
  assert.match(JSON.stringify(m.atualizadas.at(-1)?.blocos), /Pronto/);
  await tickets.retomar();
  assert.equal(m.enviados.length, 2, 'os prints vão uma vez só');
});

test('na dúvida ele não responde nem registra: espera a decisão, e aprende com ela', async (t) => {
  const aprendidas: string[][] = [];
  const m = await montar(t, {
    analisar: async (_x, _m, decisoes) => (aprendidas.push(decisoes), { ...FICHA, tipo: 'duvida', motivo: 'Não sei se é pedido ou comentário.', sugestao: 'Quer que eu registre?' }),
  });
  const tickets = criarTickets(m.deps);
  for (const ts of ['1.1', '1.2', '1.3']) await tickets.abrir({ ...mensagem, ts, texto: `acho que a agenda podia ser azul ${ts}`, arquivos: [] });
  assert.deepEqual([m.hofos.length, m.falas.length, tickets.estado().duvidas], [0, 0, 3]);
  assert.deepEqual(tickets.lista()[0].duvida?.motivo, 'Não sei se é pedido ou comentário.');
  assert.ok(m.reacoes.includes('+thinking_face:1.1'));

  await assert.rejects(tickets.decidir('CTIC:1.1', 'responder', '  '), /escreva a resposta/);
  await tickets.decidir('CTIC:1.1', 'responder', 'Boa ideia, <!channel>!');
  await tickets.decidir('CTIC:1.2', 'ignorar', '');
  assert.deepEqual(m.falas, [{ texto: 'Boa ideia, &lt;!channel&gt;!', thread: '1.1' }]);
  await assert.rejects(tickets.decidir('CTIC:nada', 'ignorar', ''), /não encontrada/);

  await tickets.decidir('CTIC:1.3', 'registrar', '');
  for (let i = 0; i < 200 && tickets.estado().registrados === 0; i++) await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(criadas(m.hofos), 1, 'usa a ficha que já estava pronta');
  assert.equal(aprendidas.length, 3);
  await assert.rejects(tickets.decidir('CTIC:1.3', 'ignorar', ''), /já foi resolvida/);
  // O que ele deixou passar também pode ser corrigido.
  await tickets.decidir('CTIC:1.2', 'registrar', '');
  await tickets.abrir({ ...mensagem, ts: '1.4', arquivos: [] });
  const ensinado = aprendidas.at(-1)?.join('\n') ?? '';
  assert.match(ensinado, /azul 1\.1" → responder: "Boa ideia/);
  assert.match(ensinado, /azul 1\.3" → registrar como ticket/);
});

test('pergunta com resposta incerta, ou com as tarefas fora do ar, vira dúvida', async (t) => {
  let fora = false;
  const m = await montar(t, {
    analisar: async () => ({ ...FICHA, tipo: 'pergunta' }),
    perguntar: async () => { if (fora) throw new Error('ECONNREFUSED'); return { resposta: 'Fica pronto sexta.', duvida: 'Pediram um prazo e a tarefa não tem.' }; },
  });
  const tickets = criarTickets(m.deps);
  await tickets.abrir({ ...mensagem, ts: '2.1', arquivos: [] });
  fora = true;
  await tickets.abrir({ ...mensagem, ts: '2.2', arquivos: [] });
  assert.deepEqual(m.falas.map((f) => f.thread), ['2.1', '2.2'], 'avisa que vai confirmar com o time, sem dar a resposta incerta');
  assert.ok(m.falas.every((f) => !f.texto.includes('sexta')));
  assert.deepEqual(tickets.lista().map((l) => [l.duvida?.motivo, l.duvida?.sugestao]), [
    ['Não consegui consultar as tarefas para responder.', ''],
    ['Pediram um prazo e a tarefa não tem.', 'Fica pronto sexta.'],
  ]);
});

test('dúvida na thread de um ticket: guarda a informação, segura a resposta e sobrevive a um reinício', async (t) => {
  const m = await montar(t, { ler: async () => ({ registrar: true, responder: false, duvida: 'Querem saber quem errou.', sugestao: '' }) });
  const tickets = criarTickets(m.deps);
  await tickets.abrir(mensagem);
  await tickets.completar(`CTIC:${mensagem.ts}`, { ts: '3.1', nome: 'Eros Vital', texto: 'quem fez isso errado?', arquivos: [] });
  assert.equal(m.hofos.filter((h) => h.f === 'comentar_task').length, 1);
  assert.equal(m.falas.length, 1, 'só a confirmação do ticket');
  const voltou = criarTickets(m.deps);
  await voltou.iniciar();
  const [duvida] = voltou.lista();
  assert.deepEqual([duvida.situacao, duvida.naThreadDe?.codigo, duvida.duvida?.motivo], ['duvida', 'HOF-4000', 'Querem saber quem errou.']);
  await voltou.decidir(duvida.id, 'responder', 'Estamos vendo isso.');
  assert.equal(m.falas[1].thread, mensagem.ts);
  assert.equal(voltou.estado().duvidas, 0);
  assert.equal(m.hofos.filter((h) => h.f === 'comentar_task').length, 1, 'não comenta de novo');
});

test('sem o modelo, a resposta na thread vai para a tarefa em vez de se perder', async (t) => {
  const m = await montar(t, { ler: async () => { throw new Error('EAGAIN'); } });
  const tickets = criarTickets(m.deps);
  await tickets.abrir(mensagem);
  await tickets.completar(`CTIC:${mensagem.ts}`, { ts: '4.1', nome: 'Eros', texto: 'é no iphone', arquivos: [] });
  assert.equal(m.hofos.filter((h) => h.f === 'comentar_task').length, 1);
  assert.equal(tickets.estado().duvidas, 0);
});

test('marcar alguém do time abre ticket com a conversa; o resto do canal fica em silêncio', async (t) => {
  const tipos: Record<string, Ficha['tipo']> = { 'valeu @UDEV': 'conversa' };
  const m = await montar(t, {
    analisar: async (x) => {
      assert.ok(x.marcados);
      return { ...FICHA, tipo: tipos[x.texto] ?? 'ticket' };
    },
    perguntar: async () => assert.fail('pergunta feita a outra pessoa não é dele'),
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
    perguntar: async (x) => (perguntas.push(x.texto), { resposta: 'ok', duvida: '' }),
  });
  const atender = criarAtendimento(m.slack, { responder: async () => assert.fail('não passa por aqui') }, { canaisLivres: [], limiteHora: 9, time: 'developers' }, criarTickets(m.deps));
  const ev: EventoDoSlack = { type: 'message', channel: 'CGERAL', channel_type: 'channel', user: 'U1', text: '<@UBOT> registra isso pro <@UDEV>', ts: '30.1' };
  await Promise.all([atender({ ...ev, type: 'app_mention', channel_type: undefined }, false), atender(ev, false)]);
  await atender({ ...ev, text: '<@UBOT> como estão as tarefas do <@UDEV>?', ts: '30.2' }, false);
  assert.equal(criadas(m.hofos), 1);
  assert.equal(perguntas.length, 1);
});

// ---- Marcaram ele: assume, toca e chama para revisar ----

const NA_THREAD: EventoDoSlack = { type: 'message', channel: 'CGERAL', channel_type: 'channel', user: 'UDEV', text: '<@UBOT> resolve isso', ts: '40.2', thread_ts: '40.1' };
const OPCOES = { canaisLivres: [], limiteHora: 20, canaisDeTickets: ['CTIC'], time: 'developers' };

test('marcado numa thread, ele abre o card, assume e no fim chama quem marcou para revisar', async (t) => {
  let decisao: Decisao = { tipo: 'trabalho' };
  const m = await montar(t, {
    time: async () => ({ id: 'SDEV', pessoas: ['UDEV'] }),
    projetos: () => [{ id: 'hofos', nome: 'HofOS' }, { id: 'site', nome: 'Site' }],
    analisar: async (x) => (assert.deepEqual([x.assumir, x.forcar], [true, true]), { ...FICHA, projeto: 'site', confirmacao: 'Peguei: vou fazer a agenda abrir no celular e te chamo aqui.' }),
    ler: async (c) => ({ registrar: true, responder: false, duvida: '', sugestao: '', ajuste: c.texto.includes('azul'), aprovou: c.texto === 'aprovado' }),
  });
  m.slack.contexto = async () => [{ user: 'U2', text: 'a agenda não abre no celular', ts: '40.1', files: [PRINT] }];
  m.slack.perfil = async (id) => ({ id, nome: id, daEquipe: true });
  const tickets = criarTickets(m.deps);
  const pedidos: unknown[] = [];
  const atender = criarAtendimento(m.slack, { responder: async () => null, decidir: async (p) => (pedidos.push(p.pode), decisao) }, OPCOES, tickets, async () => undefined);
  // O app_mention chega sem os arquivos; o message, com eles.
  await Promise.all([atender({ ...NA_THREAD, type: 'app_mention', channel_type: undefined }, false), atender({ ...NA_THREAD, files: [{ ...PRINT, id: 'F2', name: 'outro.png' }] }, false)]);
  assert.deepEqual(pedidos, [{ trabalho: true, pesquisa: true }]);
  assert.deepEqual([criadas(m.hofos), m.cards.length, m.cards[0].projeto], [1, 1, 'site']);
  assert.deepEqual((m.cards[0].imagens as Array<{ nome: string }>).map((i) => i.nome), ['outro.png', 'Tela-do-erro.png']);
  assert.deepEqual(m.kanban.feito, ['iniciou']);
  assert.deepEqual([m.falas.length, m.falas[0].texto, m.falas[0].thread], [1, 'Peguei: vou fazer a agenda abrir no celular e te chamo aqui.', '40.1']);

  // Ficou pronto: primeiro o que mudou na tela, depois o pedido de revisão com os botões.
  m.kanban.aprovacao = { versao: 'v1', publica: true };
  m.kanban.prints = [{ nome: 'a.png', conteudo: PNG, legenda: 'Agenda aberta no celular' }];
  await tickets.retomar();
  await tickets.retomar();
  assert.deepEqual(m.enviados, [{ thread: '40.1', nomes: ['a.png'], comentario: 'O que mudou na tela:\n• Agenda aberta no celular' }]);
  assert.equal(m.falas.length, 2, 'pede uma vez só');
  assert.equal(m.falas[1].texto, '<@UDEV> A agenda agora abre no celular. Pode revisar?');
  const botoes = m.falas[1].blocos?.find((b) => b.type === 'actions');
  assert.equal(botoes?.block_id, 'revisao');
  assert.deepEqual(botoes?.elements.map((e: any) => [e.text.text, JSON.parse(e.value)]), [
    ['Aprovar e publicar', { t: 'CGERAL:40.2', v: 'v1', r: 'aprovar' }],
    ['Pedir ajuste', { t: 'CGERAL:40.2', v: 'v1', r: 'ajustar' }],
  ]);

  // Texto nunca publica, e só quem é do time aprova.
  await atender({ ...NA_THREAD, text: 'aprovado', ts: '40.3' }, false);
  assert.match(m.falas[2].texto, /falta só alguém do time clicar/);
  await tickets.revisar('CGERAL:40.2', 'v1', 'aprovar', { id: 'U2', nome: 'Leidi' });
  assert.match(m.falas[3].texto, /^<@U2> Só alguém do time/);
  await tickets.revisar('CGERAL:40.2', 'v0', 'aprovar', { id: 'UDEV', nome: 'Dev' });
  assert.deepEqual(m.kanban.feito, ['iniciou']);

  // Pediram ajuste por escrito: vai para o card e a equipe volta a trabalhar.
  await atender({ ...NA_THREAD, text: 'deixa azul', ts: '40.4' }, false);
  assert.deepEqual(m.kanban.feito, ['iniciou', 'ajuste']);
  assert.equal(m.noCard.at(-1)?.texto, 'deixa azul');
  assert.match(m.falas.at(-1)!.texto, /vou ajustar/);
  assert.match(JSON.stringify(m.atualizadas.at(-1)), /Pediram ajuste/);

  // Entrega nova, revisão nova. Aprovou: publica, some o botão, e o "pronto" não repete os prints.
  m.kanban.aprovacao = { versao: 'v2', publica: true };
  await tickets.retomar();
  assert.equal(m.enviados.length, 2);
  await Promise.all([1, 2].map(() => tickets.revisar('CGERAL:40.2', 'v2', 'aprovar', { id: 'UDEV', nome: 'Dev' })));
  assert.deepEqual(m.kanban.feito.slice(2), ['aprovado por Dev']);
  assert.match(JSON.stringify(m.atualizadas.at(-1)?.blocos), /Dev escolheu: \*Aprovar\*/);
  m.kanban.concluido = true;
  await tickets.retomar();
  assert.match(m.falas.at(-1)!.texto, /^<@UDEV> A agenda voltou a abrir/);
  assert.equal(m.enviados.length, 2);

  // Depois de pronto, marcaram de novo pedindo mais: ele reabre o card.
  decisao = { tipo: 'resposta', texto: 'não deveria passar por aqui' };
  m.deps.ler = async () => ({ registrar: true, responder: false, duvida: '', sugestao: '', assumir: true });
  await atender({ ...NA_THREAD, text: '<@UBOT> faz no tablet também', ts: '40.9' }, false);
  assert.equal(m.kanban.feito.at(-1), 'iniciou');
  assert.equal(m.noCard.at(-1)?.texto, '@Estagiário faz no tablet também');
});

test('quem marcou não é do time: a revisão chama o grupo; card que travou ou foi desfeito avisa uma vez', async (t) => {
  const m = await montar(t, { time: async () => ({ id: 'SDEV', pessoas: ['UDEV'] }) });
  const tickets = criarTickets(m.deps);
  await tickets.abrir({ ...mensagem, usuario: 'ULEIDI', assumir: true });
  m.kanban.situacao = { coluna: 'testes', estado: 'erro', motivo: 'O <teste> falhou 3 vezes', acompanha: true };
  await tickets.retomar();
  await tickets.retomar();
  assert.equal(m.falas.length, 2);
  assert.match(m.falas[1].texto, /^<!subteam\^SDEV> Parei no meio/);
  assert.match(JSON.stringify(m.falas[1].blocos), /O &lt;teste&gt; falhou/);
  m.kanban.situacao = { coluna: 'desenvolvimento', estado: 'rodando', desfeitos: 1, acompanha: true };
  await tickets.retomar();
  await tickets.retomar();
  assert.match(m.falas[2].texto, /voltei tudo ao que era antes/);
  m.kanban.aprovacao = { versao: 'v1', publica: true };
  await tickets.retomar();
  assert.match(m.falas[3].texto, /^<!subteam\^SDEV> A agenda agora abre/);
  assert.equal(m.enviados.length, 0, 'nada mudou na tela: nenhum print');
  // Aprovaram pelo kanban: os botões somem.
  m.kanban.aprovacao = undefined;
  await tickets.retomar();
  assert.match(JSON.stringify(m.atualizadas.at(-1)?.blocos), /pelo kanban/);
  assert.equal(m.falas.length, 4);
});

test('o que não se resolve no código fica no Backlog e o time é chamado', async (t) => {
  const m = await montar(t, { time: async () => ({ id: 'SDEV', pessoas: [] }), analisar: async () => ({ ...FICHA, equipeResolve: false }) });
  await criarTickets(m.deps).abrir({ ...mensagem, usuario: 'ULEIDI', assumir: true });
  assert.deepEqual(m.kanban.feito, []);
  assert.equal(m.falas.length, 1);
  assert.match(m.falas[0].texto, /^<!subteam\^SDEV> Registrei, mas não consigo tocar sozinho/);
});

test('Slack fora do ar na hora de pedir a revisão: tenta de novo, sem repetir os prints', async (t) => {
  const m = await montar(t, { time: async () => ({ id: 'SDEV', pessoas: ['ULEIDI'] }) });
  const tickets = criarTickets(m.deps);
  await tickets.abrir({ ...mensagem, usuario: 'ULEIDI', assumir: true });
  m.kanban.aprovacao = { versao: 'v1', publica: true };
  m.kanban.prints = [{ nome: 'a.png', conteudo: PNG }];
  const { responder } = m.slack;
  m.slack.responder = async () => { throw new Error('ETIMEDOUT'); };
  await tickets.retomar();
  m.slack.responder = responder;
  await tickets.retomar();
  assert.equal(m.falas.length, 2);
  assert.equal(m.enviados.length, 1);
});

test('pesquisa: só o time pede, uma por vez, e o relatório vai como arquivo na conversa', async (t) => {
  const m = await montar(t);
  const arquivos: Array<{ nome: string; conteudo: Buffer }> = [];
  m.slack.enviarArquivos = async (_c, thread, a, comentario) => (arquivos.push(...a), void m.enviados.push({ thread, nomes: a.map((x) => x.nome), comentario }));
  let soltar!: () => void;
  const relatorio = { titulo: 'Fulana de Tal', subtitulo: '', resumo: ['<script>alert(1)</script>'], numeros: [], secoes: [], naoAchei: [], mensagem: 'Achei — tudo certo <!channel>.' };
  const pesquisar = criarPesquisador(m.slack, 'time', async () => ({ pessoas: ['UDEV'] }), () => new Promise((ok) => (soltar = () => ok(relatorio))));
  const p = { canal: 'C1', thread: '1.0', nome: 'Dev', texto: 'tudo sobre a Fulana' };
  await pesquisar({ ...p, usuario: 'U2' });
  assert.match(m.falas[0].texto, /só o time/);
  const andando = pesquisar({ ...p, usuario: 'UDEV' });
  while (!soltar) await new Promise((ok) => setTimeout(ok, 2));
  await pesquisar({ ...p, usuario: 'UDEV' });
  assert.match(m.falas[2].texto, /pesquisa anterior/);
  soltar();
  await andando;
  assert.match(arquivos[0].nome, /^fulana-de-tal-\d{4}-\d\d-\d\d\.html$/);
  assert.equal(m.enviados[0].comentario, '<@UDEV> Achei, tudo certo &lt;!channel&gt;.');
  assert.doesNotMatch(arquivos[0].conteudo.toString(), /<script/);
});

test('pesquisa: o reinício no meio não deixa ninguém esperando, e ela não recomeça para sempre', async (t) => {
  const m = await montar(t);
  m.slack.enviarArquivos = async (_c, thread, a, comentario) => void m.enviados.push({ thread, nomes: a.map((x) => x.nome), comentario });
  const arquivo = path.join(m.deps.pasta, 'pesquisas.json');
  const relatorio = { titulo: 'Fulana', subtitulo: '', resumo: [], numeros: [], secoes: [], naoAchei: [], mensagem: 'Pronto.' };
  const criar = (fazer: () => Promise<typeof relatorio>) => criarPesquisador(m.slack, 'todos', async () => undefined, fazer, arquivo);
  const caindo = async (): Promise<typeof relatorio> => { throw new ErroDeAgente(503, 'desligando', 'o servidor está reiniciando'); };
  const naFila = async () => JSON.parse(await fs.readFile(arquivo, 'utf8')) as unknown[];

  await criar(caindo)({ canal: 'C1', thread: '1.0', nome: 'Dev', texto: 'tudo sobre a Fulana', usuario: 'UDEV' });
  assert.deepEqual([m.falas.length, (await naFila()).length], [1, 1], 'só avisou que ia pesquisar, e guardou o pedido');
  await criar(async () => relatorio).retomar();
  assert.deepEqual([m.falas.length, m.enviados.length, (await naFila()).length], [1, 1, 0]);

  await criar(caindo)({ canal: 'C1', thread: '1.0', nome: 'Dev', texto: 'de novo', usuario: 'UDEV' });
  await criar(caindo).retomar();
  await criar(async () => assert.fail('já tentou duas vezes')).retomar();
  assert.match(m.falas.at(-1)!.texto, /<@UDEV> Fui reiniciado/);
  assert.equal((await naFila()).length, 0);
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
