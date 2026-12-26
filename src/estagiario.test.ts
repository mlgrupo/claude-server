import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { ErroDeAgente } from './agentes.js';
import { comoResponder, criarAtendimento, criarEstagiario, criarFonte, horaDoResumo, lerAgenda, type EventoDoSlack, type FonteDeTarefas, type Pergunta } from './estagiario.js';
import { assinaturaValida, criarSlack, escreverTexto, lerTexto, semTravessao, type PerfilDoSlack, type Slack } from './slack.js';
import { CODIGO_DE_TAREFA, acharPessoa, comHofOS, detalharTarefa, mapaEmTexto, montarMapa, semSegredos, type ChamarHofOS, type Mapa, type Tarefa } from './tarefas.js';

const AGORA = Date.parse('2026-12-18T15:00:00-03:00');

function tarefa(codigo: string, extra: Partial<Tarefa> = {}): Tarefa {
  return {
    codigo,
    titulo: `Título de ${codigo}`,
    area: codigo.split('-')[0],
    status: 'Em andamento',
    categoria: 'EM_ANDAMENTO',
    statusDesde: '2026-12-16T14:17:08.104Z',
    responsaveis: [{ nome: 'Ana Souza', email: 'anasouza@reconecta.com' }],
    etiquetas: [],
    prioridade: 'NORMAL',
    prazo: null,
    url: `https://hofos.exemplo/admin?tab=esteira&task=${codigo}`,
    ...extra,
  };
}

const mapa = (abertas: Tarefa[], entregues: Tarefa[] = []): Mapa => ({ atualizadoEm: Date.now(), abertas, entregues });

// ---- Tarefas ----

test('mapa percorre todas as páginas, tira etiqueta oculta e só conta entrega da semana', async () => {
  const pedidos: Array<Record<string, unknown>> = [];
  const chamar: ChamarHofOS = async (_f, args) => {
    pedidos.push(args);
    if (args.categoria === 'CONCLUIDO') {
      return {
        itens: [
          tarefa('HOF-9', { categoria: 'CONCLUIDO', status: 'Concluído', statusDesde: '2026-12-17T12:00:00.000Z' }),
          tarefa('HOF-8', { categoria: 'CONCLUIDO', status: 'Concluído', statusDesde: '2026-10-01T12:00:00.000Z' }),
        ],
        proximoCursor: null,
      };
    }
    return args.cursor
      ? { itens: [tarefa('HOF-2'), tarefa('HOF-3', { etiquetas: ['Seguranca'] })], proximoCursor: null }
      : { itens: [tarefa('HOF-1'), tarefa('HOF-2')], proximoCursor: 'p2' };
  };
  const m = await montarMapa(chamar, ['seguranca'], AGORA);
  assert.deepEqual(m.abertas.map((t) => t.codigo), ['HOF-1', 'HOF-2']);
  assert.deepEqual(m.entregues.map((t) => t.codigo), ['HOF-9']);
  assert.equal(pedidos.length, 3);
  assert.equal(pedidos[1].cursor, 'p2');
});

test('a conta de serviço do HofOS não aparece como pessoa', async () => {
  const chamar: ChamarHofOS = async (_f, args) =>
    args.categoria === 'CONCLUIDO'
      ? { itens: [] }
      : { itens: [tarefa('HOF-1', { responsaveis: [{ nome: 'Administrador Sistema', email: 'admin@reconecta.com.br' }] })] };
  const texto = mapaEmTexto(await montarMapa(chamar, [], AGORA), AGORA);
  assert.doesNotMatch(texto, /Administrador/);
  assert.match(texto, /HOF-1 \|.*\| sem pessoa definida/);
});

test('mapa em texto marca atraso e entrega as contas prontas', () => {
  const texto = mapaEmTexto(
    mapa([
      tarefa('HOF-1', { prazo: '2026-12-17' }),
      tarefa('HOF-2', { prazo: '2026-12-18' }),
      tarefa('MPP-1', { categoria: 'A_FAZER', status: 'A fazer', responsaveis: [] }),
    ]),
    AGORA,
  );
  assert.match(texto, /HOF-1 .*prazo 17\/12\/2026 \(ATRASADA\)/);
  assert.match(texto, /HOF-2 .*prazo 18\/12\/2026$/m);
  assert.match(texto, /Total: 3 abertas, 2 em andamento, 0 em revisão, 1 a fazer, 0 no backlog, 1 atrasadas/);
  assert.match(texto, /Ana Souza: 2 abertas/);
  assert.match(texto, /Sem pessoa definida: 1 abertas/);
});

test('detalhe de tarefa oculta não sai nem pelo código, e segredo colado é removido', async () => {
  const chamar: ChamarHofOS = async (_f, { ref }) => ({
    ...tarefa(String(ref), ref === 'HOF-7' ? { etiquetas: ['seguranca'] } : {}),
    descricao: 'Usar senha: abacaxi e xoxb-1234567890-abcdefghijk do cliente 123.456.789-09. Palavra-chave: agendamento',
    comentarios: [
      { corpo: 'antigo', criadoEm: '2026-12-01T10:00:00Z' },
      { corpo: 'apagado', criadoEm: '2026-12-10T10:00:00Z', removido: true },
      { corpo: 'recente', criadoEm: '2026-12-09T10:00:00Z' },
    ],
  });
  assert.equal(await detalharTarefa(chamar, 'HOF-7', ['seguranca']), undefined);
  const texto = (await detalharTarefa(chamar, 'HOF-5', ['seguranca'])) as string;
  assert.doesNotMatch(texto, /abacaxi|xoxb|123\.456|apagado/);
  assert.match(texto, /Palavra-chave: agendamento/);
  assert.ok(texto.indexOf('recente') < texto.indexOf('antigo'));
});

test('semSegredos cobre chaves de API e JWT', () => {
  const limpo = semSegredos('token=abc123def456 eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0 sk-ant-api03-aaaaaaaaaaaa');
  assert.doesNotMatch(limpo, /abc123|eyJ|sk-ant/);
});

test('reconhece quem pergunta pelo usuário do e-mail ou pelo nome, e não chuta', () => {
  const m = mapa([
    tarefa('HOF-1', { responsaveis: [{ nome: 'Jardel Kahne', email: 'jardelkahne@reconectaoficial.com.br' }] }),
    tarefa('HOF-2', { responsaveis: [{ nome: 'Flávio Magalhães', email: 'flaviocordis@reconectaoficial.com.br' }] }),
  ]);
  assert.equal(acharPessoa({ nome: 'J', email: 'jardelKahne@outrodominio.com' }, m), 'Jardel Kahne');
  assert.equal(acharPessoa({ nome: 'Flavio Cordis Magalhaes' }, m), 'Flávio Magalhães');
  assert.equal(acharPessoa({ nome: 'Flávio' }, m), undefined);
  assert.equal(acharPessoa({ nome: 'Maria Lima', email: 'maria@x.com' }, m), undefined);
});

// ---- Texto do Slack ----

test('nenhuma mensagem sai com travessão', () => {
  for (const [antes, depois] of [
    ['Pronto — a agenda abre', 'Pronto, a agenda abre'],
    ['a agenda—que travava—abre', 'a agenda, que travava, abre'],
    ['Ficou pronto! — Confere aí.', 'Ficou pronto! Confere aí.'],
    ['das 10h – 12h, 10–12 pessoas', 'das 10h a 12h, 10 a 12 pessoas'],
    ['dia 12/12 — 3 cards', 'dia 12/12, 3 cards'],
    ['— primeira\n– segunda', '• primeira\n• segunda'],
    ['HofOS - agenda', 'HofOS, agenda'],
    ['pós-vendas e HOF-123', 'pós-vendas e HOF-123'],
    ['Feito —', 'Feito'],
  ]) assert.equal(semTravessao(antes), depois);
  assert.equal(escreverTexto('Oi — tudo certo\n- item - com traço', new Map(), CODIGO_DE_TAREFA), 'Oi, tudo certo\n• item, com traço');
});

test('o texto do modelo nunca vira menção e só código conhecido vira link', () => {
  const links = new Map([['HOF-1', 'https://hofos.exemplo/admin?tab=esteira&task=HOF-1']]);
  const saida = escreverTexto('## Oi\n**Pronto** <!channel> <@U123>\n- HOF-1 e HOF-999', links, CODIGO_DE_TAREFA);
  assert.equal(
    saida,
    '*Oi*\n*Pronto* &lt;!channel&gt; &lt;@U123&gt;\n• <https://hofos.exemplo/admin?tab=esteira&amp;task=HOF-1|HOF-1> e HOF-999',
  );
});

test('o texto do Slack chega legível ao modelo', () => {
  const nomes = new Map([['U1', 'Ana']]);
  assert.equal(
    lerTexto('<@U1> e <@U9> em <#C1|geral>: <https://x.com|site> <!subteam^S1|@developers> a &lt; b &amp; c', nomes),
    '@Ana e @alguém em #geral: site (https://x.com) @developers a < b & c',
  );
});

test('assinatura do Slack: vale a certa, recusa corpo trocado e replay', () => {
  const corpo = Buffer.from('{"a":1}');
  const carimbo = String(Math.floor(AGORA / 1000));
  const assinatura = `v0=${crypto.createHmac('sha256', 'segredo').update(`v0:${carimbo}:{"a":1}`).digest('hex')}`;
  assert.equal(assinaturaValida('segredo', corpo, { carimbo, assinatura }, AGORA), true);
  assert.equal(assinaturaValida('segredo', Buffer.from('{"a":2}'), { carimbo, assinatura }, AGORA), false);
  assert.equal(assinaturaValida('outro', corpo, { carimbo, assinatura }, AGORA), false);
  assert.equal(assinaturaValida('segredo', corpo, { carimbo, assinatura }, AGORA + 6 * 60_000), false);
  assert.equal(assinaturaValida('segredo', corpo, {}, AGORA), false);
});

// ---- Quais mensagens são para ele ----

test('responde privado e menção, ouve canal livre e thread dele, ignora o resto', () => {
  const base: EventoDoSlack = { type: 'message', user: 'U1', text: 'oi', ts: '1.1', channel: 'C1', channel_type: 'channel' };
  const ver = (e: Partial<EventoDoSlack>, participa = false) => comoResponder({ ...base, ...e }, 'UBOT', ['CLIVRE'], () => participa);
  assert.equal(ver({ channel_type: 'im' }), 'chamado');
  assert.equal(ver({ type: 'app_mention', text: '<@UBOT> oi' }), 'chamado');
  assert.equal(ver({ text: 'ei <@UBOT>' }), 'chamado');
  assert.equal(ver({ channel: 'CLIVRE' }), 'ouvindo');
  assert.equal(ver({ thread_ts: '1.0' }, true), 'ouvindo');
  assert.equal(ver({ thread_ts: '1.0' }), null);
  assert.equal(ver({}), null);
  assert.equal(ver({ channel_type: 'im', user: 'UBOT' }), null);
  assert.equal(ver({ channel_type: 'im', bot_id: 'B1' }), null);
  assert.equal(ver({ channel_type: 'im', subtype: 'message_changed' }), null);
});

function slackFalso(perfil: Partial<PerfilDoSlack> = {}) {
  const falas: Array<{ canal: string; texto: string; thread?: string }> = [];
  const slack: Slack = {
    identidade: async () => ({ usuario: 'UBOT', time: 'T1' }),
    perfil: async (id) => ({ id, nome: 'Ana Souza', daEquipe: true, ...perfil }),
    grupo: async () => ({ id: 'S1', pessoas: [] }),
    contexto: async () => [{ user: 'U1', text: 'antes', ts: '0.9' }],
    responder: async (canal, texto, thread) => (falas.push({ canal, texto, thread }), `9.${falas.length}`),
    atualizar: async () => undefined,
    abrirJanela: async () => undefined,
    publicarInicio: async () => undefined,
    enviarArquivos: async () => undefined,
    reagir: async () => undefined,
    link: async () => 'https://slack.exemplo/p1',
    baixar: async () => Buffer.alloc(0),
  };
  return { slack, falas };
}

const mencao: EventoDoSlack = { type: 'app_mention', user: 'U1', text: '<@UBOT> e aí?', ts: '1.1', channel: 'C1' };

test('menção repetida (app_mention + message + reenvio) tem uma resposta só, na thread', async () => {
  const { slack, falas } = slackFalso();
  const perguntas: Pergunta[] = [];
  const atender = criarAtendimento(slack, { responder: async (p) => (perguntas.push(p), 'resposta') }, { canaisLivres: [], limiteHora: 30 });
  await Promise.all([atender(mencao, false), atender({ ...mencao, type: 'message', channel_type: 'channel' }, false), atender(mencao, false)]);
  assert.deepEqual(falas, [{ canal: 'C1', texto: 'resposta', thread: '1.1' }]);
  assert.equal(perguntas[0].texto, '@Estagiário e aí?');
  // Dentro da thread em que ele já falou, continua sem precisar marcar.
  await atender({ type: 'message', channel_type: 'channel', user: 'U1', text: 'e a outra?', ts: '1.2', thread_ts: '1.1', channel: 'C1' }, false);
  assert.equal(falas.length, 2);
  assert.deepEqual(perguntas[1].conversa, ['Ana Souza: antes']);
});

test('gente de fora não recebe tarefa nenhuma', async () => {
  for (const [perfil, canalExterno] of [[{ daEquipe: false }, false], [{}, true]] as const) {
    const { slack, falas } = slackFalso(perfil);
    let consultou = false;
    const atender = criarAtendimento(slack, { responder: async () => ((consultou = true), 'segredo') }, { canaisLivres: ['C1'], limiteHora: 30 });
    await atender(mencao, canalExterno);
    await atender({ ...mencao, type: 'message', text: 'sem marcar', ts: '2.2' }, canalExterno);
    assert.equal(consultou, false);
    assert.equal(falas.length, 1);
    assert.match(falas[0].texto, /equipe da Reconecta/);
  }
});

test('limite por hora e falhas viram recado simples, sem detalhe técnico', async () => {
  const { slack, falas } = slackFalso();
  const erros = [new Error('ECONNREFUSED 10.0.0.1'), new ErroDeAgente(429, 'fila_cheia', 'x')];
  const atender = criarAtendimento(slack, { responder: async () => { throw erros.shift(); } }, { canaisLivres: [], limiteHora: 2 });
  for (const ts of ['1.1', '1.2', '1.3']) await atender({ ...mencao, ts }, false);
  assert.match(falas[0].texto, /Não consegui consultar/);
  assert.doesNotMatch(falas[0].texto, /ECONN/);
  assert.match(falas[1].texto, /bastante gente/);
  assert.match(falas[2].texto, /nesta hora/);
});

// ---- A conversa com o modelo ----

function fonteFalsa(m: Mapa, pedidas: string[][] = []): FonteDeTarefas {
  return {
    mapa: async () => m,
    detalhes: async (c) => (pedidas.push(c), new Map(c.filter((x) => x !== 'HOF-404').map((x) => [x, `por dentro de ${x}`]))),
    estado: () => ({ atualizadoEm: null, abertas: 0, entregues: 0 }),
  };
}

test('abre a tarefa citada, faz no máximo uma rodada extra e põe o link', async () => {
  const pedidas: string[][] = [];
  const prompts: string[] = [];
  const e = criarEstagiario(fonteFalsa(mapa([tarefa('HOF-1'), tarefa('HOF-2')]), pedidas), async (_s, prompt) => {
    prompts.push(prompt);
    return { responder: true, resposta: 'Está sendo feito (HOF-1).', consultar: ['HOF-2', 'HOF-404', 'lixo'] };
  });
  const r = await e.responder({ texto: 'como está a hof-1?', nome: 'Ana Souza' });
  assert.deepEqual(pedidas, [['HOF-1'], ['HOF-2', 'HOF-404']]);
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /por dentro de HOF-1/);
  assert.match(prompts[1], /HOF-404: não encontrada/);
  assert.match(prompts[0], /nas tarefas aparece como "Ana Souza"/);
  assert.match(r as string, /\|HOF-1>\)\.$/);
});

test('decide entre responder, pegar o trabalho e pesquisar, só no que a conversa permite', async () => {
  const prompts: string[] = [];
  const com = (pedido: 'trabalho' | 'pesquisa', resposta = '') =>
    criarEstagiario(fonteFalsa(mapa([])), async (_s, p) => (prompts.push(p), { responder: true, resposta, consultar: [], pedido, pesquisa: pedido === 'pesquisa' ? 'tudo sobre a Fulana' : '' }), 'Estagiário', async () => []);
  const p = { texto: 'vê isso', nome: 'Ana' };
  assert.deepEqual(await com('trabalho').decidir({ ...p, pode: { trabalho: true, pesquisa: true } }), { tipo: 'trabalho' });
  assert.deepEqual(await com('pesquisa').decidir({ ...p, pode: { trabalho: true, pesquisa: true } }), { tipo: 'pesquisa', pedido: 'tudo sobre a Fulana' });
  assert.deepEqual(await com('trabalho', 'Abre com /ticket.').decidir({ ...p, pode: { trabalho: false, pesquisa: false } }), { tipo: 'resposta', texto: 'Abre com /ticket.' });
  assert.match(prompts[2], /NÃO pode assumir trabalho e NÃO pode pesquisar/);
});

test('mensagem que não é para ele fica sem resposta', async () => {
  const e = criarEstagiario(fonteFalsa(mapa([])), async () => ({ responder: false, resposta: '', consultar: ['HOF-1'] }));
  assert.equal(await e.responder({ texto: 'bom dia gente', nome: 'Ana' }), null);
});

test('mapa é reaproveitado e, com o HofOS fora do ar sem mapa, a falha aparece', async () => {
  let leituras = 0;
  const conectar = (async (_u: string, _t: string, usar: (c: ChamarHofOS) => Promise<unknown>) => {
    leituras++;
    return usar(async () => ({ itens: [], proximoCursor: null }));
  }) as typeof comHofOS;
  const fonte = criarFonte(conectar, 'http://x', 't', []);
  await Promise.all([fonte.mapa(), fonte.mapa()]);
  await fonte.mapa();
  assert.equal(leituras, 1);
  const fora = criarFonte((async () => { throw new Error('fora do ar'); }) as typeof comHofOS, 'http://x', 't', []);
  await assert.rejects(fora.mapa(), /fora do ar/);
});

test('resumo do dia: formato da agenda, dia útil e janela de duas horas', () => {
  assert.deepEqual(lerAgenda('C0CTJQX6K8A@09:30'), { canal: 'C0CTJQX6K8A', minutos: 570 });
  assert.equal(lerAgenda('#tarefas@9h'), undefined);
  const em = (iso: string) => horaDoResumo(570, Date.parse(iso));
  assert.equal(em('2026-12-18T09:29:00-03:00'), false);
  assert.equal(em('2026-12-18T09:30:00-03:00'), true);
  assert.equal(em('2026-12-18T11:29:00-03:00'), true);
  assert.equal(em('2026-12-18T11:30:00-03:00'), false);
  assert.equal(em('2026-12-19T09:30:00-03:00'), false);
  assert.equal(horaDoResumo(570, Date.parse('2026-12-18T09:30:00-03:00'), 'Fri'), true);
  assert.equal(horaDoResumo(570, Date.parse('2026-12-17T09:30:00-03:00'), 'Fri'), false);
});

// ---- Fios de verdade: HTTP do MCP e da API do Slack ----

async function servir(tratar: (corpo: string, req: http.IncomingMessage, res: http.ServerResponse) => void) {
  const servidor = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (c) => (corpo += c)).on('end', () => tratar(corpo, req, res));
  });
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`, fechar: () => new Promise((ok) => servidor.close(ok)) };
}

test('cliente MCP fala o protocolo, manda a chave e entende recusa da ferramenta', async () => {
  const chaves = new Set<string | undefined>();
  const s = await servir((corpo, req, res) => {
    if (req.method !== 'POST') return void res.writeHead(405).end();
    chaves.add(req.headers.authorization);
    const m = JSON.parse(corpo) as { id?: number; method: string; params?: { name?: string; arguments?: { ref?: string }; protocolVersion?: string } };
    if (m.id === undefined) return void res.writeHead(202).end();
    const result =
      m.method === 'initialize'
        ? { protocolVersion: m.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'hofos', version: '1' } }
        : m.params?.arguments?.ref === 'HOF-0'
          ? { isError: true, content: [{ type: 'text', text: '[NAO_ENCONTRADO]' }] }
          : { content: [{ type: 'text', text: JSON.stringify({ ok: m.params?.name }) }] };
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  try {
    await comHofOS(s.url, 'chave-de-leitura', async (chamar) => {
      assert.deepEqual(await chamar('ver_task_da_esteira', { ref: 'HOF-1' }), { ok: 'ver_task_da_esteira' });
      await assert.rejects(chamar('ver_task_da_esteira', { ref: 'HOF-0' }), /NAO_ENCONTRADO/);
    });
    assert.deepEqual([...chaves], ['Bearer chave-de-leitura']);
  } finally {
    await s.fechar();
  }
});

test('cliente do Slack: convidado fica fora da equipe, erro da API vira exceção', async () => {
  const responder = (corpo: unknown) => new Response(JSON.stringify(corpo));
  const slack = criarSlack('xoxb-teste', (async (url: string, init: RequestInit) => {
    const metodo = url.split('/').pop();
    const dados = init.body as URLSearchParams;
    if (metodo === 'auth.test') return responder({ ok: true, user_id: 'UBOT', team_id: 'T1' });
    if (metodo === 'users.info') {
      return responder({ ok: true, user: { team_id: 'T1', is_restricted: dados.get('user') === 'UCONV', profile: { real_name: 'Ana', email: 'a@b.c' } } });
    }
    return responder({ ok: false, error: 'not_in_channel' });
  }) as unknown as typeof fetch);
  assert.deepEqual(await slack.perfil('U1'), { id: 'U1', nome: 'Ana', email: 'a@b.c', daEquipe: true });
  assert.equal((await slack.perfil('UCONV')).daEquipe, false);
  await assert.rejects(slack.responder('C1', 'oi'), /chat\.postMessage: not_in_channel/);
});
