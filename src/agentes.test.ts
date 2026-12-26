import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ErroCodex, type ResultadoCodex } from './codex-agente.js';
import {
  ErroDeAgente,
  escolherAgente,
  eventosDoResultadoCodex,
  erroCodexParaErroDeAgente,
  executarAgente,
  painelDosAgentes,
  reservarPedidoCodex,
  reservarTrocaDeContaCodex,
  type PedidoDeAgente,
} from './agentes.js';

function pedido(): PedidoDeAgente {
  return {
    id: `pedido-${Date.now()}`,
    agente: escolherAgente({ agente: 'rapido' }),
    sistema: 'Classifique o dado.',
    prompt: 'Dado da clínica.',
    imagens: [],
    origem: 'automatico',
    assunto: 'Teste',
    empresa: 'Clínica teste',
    feature: 'cadencia.temperatura',
    cliente: 'teste',
    prazo: Date.now() + 30_000,
    privado: true,
  };
}

test('roteamento HofOS recusa pedido sem assinatura Codex', async () => {
  const anterior = process.env.CODEX_HOME;
  const caminho = process.env.PATH;
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'os-devs-agentes-test-'));
  try {
    process.env.CODEX_HOME = pasta;
    // O Codex conta como instalado mesmo onde não está, como na CI: o que falta aqui é a assinatura.
    await fs.writeFile(path.join(pasta, 'codex'), '');
    process.env.PATH = `${pasta}${path.delimiter}${caminho}`;
    await assert.rejects(executarAgente(pedido()), (err: unknown) => {
      assert(err instanceof ErroDeAgente);
      assert.equal(err.status, 503);
      assert.equal(err.codigo, 'sem_assinatura_codex');
      return true;
    });
  } finally {
    process.env.PATH = caminho;
    if (anterior === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = anterior;
    await fs.rm(pasta, { recursive: true, force: true });
  }
});

test('roteamento HofOS preserva contrato de eventos com resultado Codex', () => {
  const resposta: ResultadoCodex = {
    modelo: 'gpt-test',
    resposta: '{"ok":true}',
    structuredOutput: { ok: true },
    usage: { input_tokens: 10, output_tokens: 4 },
    eventos: [{ type: 'turn.completed', command: 'não pode vazar' }],
  };
  const eventos = eventosDoResultadoCodex(resposta) as Array<Record<string, unknown>>;
  assert.deepEqual(eventos[0], {
    type: 'system',
    subtype: 'init',
    model: 'gpt-test',
    session_id: null,
    provider: 'codex',
  });
  assert.deepEqual(eventos[1], {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: '{"ok":true}',
    structured_output: { ok: true },
    usage: { input_tokens: 10, output_tokens: 4 },
  });
  assert(!JSON.stringify(eventos).includes('não pode vazar'));
});

test('falha de login Codex vira 503 sem guardar conteúdo interno dos eventos', () => {
  const erro = erroCodexParaErroDeAgente(
    new ErroCodex('autenticacao', 'Codex não está autenticado', [
      { type: 'thread.started', model: 'gpt-test', command: 'segredo' },
      { type: 'item.completed', item: { text: 'conteúdo privado' } },
    ]),
  );
  assert.equal(erro.status, 503);
  assert.equal(erro.codigo, 'sem_assinatura_codex');
  assert.equal(erro.eventos?.length, 2);
  assert(!JSON.stringify(erro.eventos).includes('segredo'));
  assert(!JSON.stringify(erro.eventos).includes('conteúdo privado'));
});

test('reserva de pedido e troca de conta Codex são mutuamente exclusivas', () => {
  const liberarPedido = reservarPedidoCodex();
  assert(liberarPedido);
  assert.equal(reservarTrocaDeContaCodex(), null);
  liberarPedido();

  const liberarTroca = reservarTrocaDeContaCodex();
  assert(liberarTroca);
  assert.equal(reservarPedidoCodex(), null);
  liberarTroca();
});

test('pedido HofOS é recusado enquanto uma troca de conta Codex está reservada', async () => {
  const liberarTroca = reservarTrocaDeContaCodex();
  assert(liberarTroca);
  try {
    await assert.rejects(executarAgente(pedido()), (err: unknown) => {
      assert(err instanceof ErroDeAgente);
      assert.equal(err.status, 503);
      assert.equal(err.codigo, 'troca_conta_codex');
      return true;
    });
  } finally {
    liberarTroca();
  }
});

test('painel informa quando falta assinatura Codex', async () => {
  const anterior = process.env.CODEX_HOME;
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'os-devs-painel-sem-codex-'));
  try {
    process.env.CODEX_HOME = pasta;
    assert.equal(painelDosAgentes().credencial, 'sem_assinatura_codex');
  } finally {
    if (anterior === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = anterior;
    await fs.rm(pasta, { recursive: true, force: true });
  }
});

test('painel informa assinatura Codex ativa', async () => {
  const anterior = process.env.CODEX_HOME;
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'os-devs-painel-codex-'));
  try {
    process.env.CODEX_HOME = pasta;
    await fs.writeFile(
      path.join(pasta, 'auth.json'),
      JSON.stringify({ tokens: { refresh_token: 'refresh-test', account_id: 'acct-test' } }),
    );
    assert.equal(painelDosAgentes().credencial, 'assinatura_codex');
  } finally {
    if (anterior === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = anterior;
    await fs.rm(pasta, { recursive: true, force: true });
  }
});
