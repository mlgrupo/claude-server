import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

// O config lê o ambiente ao ser importado: tudo aponta para uma pasta descartável.
const raiz = await fs.mkdtemp(path.join(os.tmpdir(), 'quadro-test-'));
Object.assign(process.env, { DATA_DIR: raiz, APP_PASSWORD: 'senha-de-teste-123', APP_URL: 'https://os-devs.teste' });
const loja = await import('./equipe/loja.js');
const { quadroDoServidor } = await import('./quadro.js');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

after(async () => {
  await loja.esperarGravacoes();
  await fs.rm(raiz, { recursive: true, force: true });
});

test('o ticket vira um card parado no Backlog, com imagens, sem duplicar', async () => {
  await loja.iniciarLoja();
  loja.criarProjeto({ nome: 'HofOS', repos: [{ url: 'https://github.com/exemplo/hofos' }] });
  const quadro = quadroDoServidor('hofos');
  const ticket = {
    titulo: 'Agenda não abre', descricao: 'Erro 500', prioridade: 'normal', externoId: 'HOF-1', autor: 'Leidi', links: ['https://hofos.exemplo/HOF-1'],
    imagens: [{ nome: 'tela.png', conteudo: PNG }, { nome: 'falsa.png', conteudo: Buffer.from('não é imagem') }],
  };
  const { numero, url } = await quadro.enviar(ticket);
  assert.equal(url, `https://os-devs.teste/#/tarefas/${numero}`);
  assert.equal((await quadro.enviar(ticket)).numero, numero);
  assert.equal(loja.listarCards().length, 1);
  const card = loja.obterCard(String(numero));
  assert.deepEqual([card.coluna, card.estado, card.prioridade, card.externoId], ['backlog', 'parado', 'media', 'HOF-1']);
  assert.match(card.descricao, /Erro 500[\s\S]*HOF-1/);
  assert.deepEqual(card.comentarios.map((c) => [c.autor, c.tipo, c.prints?.map((p) => p.legenda)]), [['Leidi', 'comentario', ['tela.png']]]);

  await quadro.comentar(numero, { autor: 'Eros', texto: 'é no celular', imagens: [] });
  assert.equal(card.comentarios[1].texto, 'é no celular');

  // A pergunta técnica fica no kanban; a do pedido vai para quem pediu, com as opções.
  loja.comentar(card, { autor: 'Backend', papel: 'backend', tipo: 'pergunta', texto: 'Índice novo ou cache?', seguiuCom: 'índice', chave: 's1' });
  loja.comentar(card, { autor: 'Orquestrador', papel: 'orquestrador', tipo: 'pergunta', texto: 'Qual tela?', opcoes: ['A do dia', 'A do mês'], para: 'solicitante', chave: 'missao' });
  assert.deepEqual(quadro.perguntas(numero).map((p) => [p.texto, p.opcoes]), [['Qual tela?', ['A do dia', 'A do mês']]]);
  assert.deepEqual(quadro.situacao(numero), { coluna: 'backlog', estado: 'parado', motivo: undefined, desfeitos: 0, acompanha: false });
  // Sem ambiente de teste, ele não começa: fica no Backlog, com o motivo.
  assert.match(JSON.stringify(quadro.iniciar(numero)), /"ok":false.*ambiente/);
  // Se alguém arrastar depois, quem pediu no Slack continua conferindo antes de publicar.
  assert.deepEqual([card.coluna, card.pedeAprovacao], ['backlog', true]);
  // O que escreverem na thread é a resposta.
  await quadro.comentar(numero, { autor: 'Leidi', texto: 'a do mês', imagens: [] });
  assert.deepEqual([card.comentarios.at(-1)?.tipo, card.comentarios.at(-1)?.autor, quadro.perguntas(numero).length], ['resposta', 'Leidi', 0]);

  assert.equal(quadro.concluido(numero), false);
  card.coluna = 'concluido';
  assert.equal(quadro.concluido(numero), true);
  // Concluído, mas o código ainda não entrou na main: quem pediu não recebe "pronto".
  card.missao = { resumo: 'A agenda abre no celular.', analise: '', criterios: [], planoDeTeste: [] };
  card.entrega = { branch: 'b', em: '', repos: [{ nome: 'hofos', commits: 1, publicado: true }] };
  assert.equal(quadro.concluido(numero), false);
  assert.doesNotMatch(quadro.entregue(numero), /publicada/);
  card.entrega.repos[0].principal = 'abc';
  assert.equal(quadro.concluido(numero), true);
  assert.match(quadro.entregue(numero), /A agenda abre no celular\.[\s\S]*acabou de ser publicada/);
  // Os prints da solução são os do Tester.
  loja.comentar(card, { autor: 'Tester 1', papel: 'tester', tipo: 'print', texto: 'filtro', prints: [await loja.guardarPrint(card, PNG, 'Filtro: por mês')] });
  assert.deepEqual((await quadro.prints(numero)).map((p) => [p.nome, p.conteudo.length]), [['Filtro por mês.png', PNG.length]]);
  card.mudouTela = false;
  assert.deepEqual(await quadro.prints(numero), [], 'a tela não mudou: nada a mostrar');
  loja.apagarCard(card);
  assert.equal(quadro.concluido(numero), undefined);
  assert.equal(quadro.situacao(numero), undefined);
  await quadro.comentar(numero, { autor: 'Eros', texto: 'card apagado não derruba nada', imagens: [] });
  await assert.rejects(quadroDoServidor('outro').enviar(ticket), /projeto "outro" não existe/);
});
