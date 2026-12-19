import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cabeMaisUm, comLimites, lerProcessadores, parcela } from './limites.js';

test('cada processo recebe a sua parcela de processadores, em rodízio', () => {
  assert.deepEqual(lerProcessadores('0-3,8,10-11\n'), [0, 1, 2, 3, 8, 10, 11]);
  const todos = lerProcessadores('0-47');
  assert.deepEqual(parcela(todos, 0), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(parcela(todos, 7), [42, 43, 44, 45, 46, 47]);
  assert.deepEqual(parcela(todos, 8), [0, 1, 2, 3, 4, 5]);
  assert.equal(parcela(lerProcessadores('0-3'), 0), undefined, 'máquina pequena: usa tudo');
});

test('o comando continua o mesmo, com os limites na frente', () => {
  const [comando, args] = comLimites('codex', ['exec', '--json'], { cede: true });
  assert.deepEqual([comando, ...args].slice(-3), ['codex', 'exec', '--json']);
});

test('só começa mais um agente com folga de memória e de processos', () => {
  const GB = 1024 ** 3;
  const uso = (gb: number, processos: number) => ({ memoria: { usado: gb * GB, limite: 30 * GB }, processos: { usado: processos, limite: 1000 } });
  assert.equal(cabeMaisUm(0, uso(5, 200)), true);
  assert.equal(cabeMaisUm(7, uso(1, 30)), true, 'oito de uma vez, com a máquina livre');
  assert.equal(cabeMaisUm(0, uso(21, 200)), false);
  assert.equal(cabeMaisUm(4, uso(12, 200)), false, 'os que acabaram de começar ainda vão crescer');
  assert.equal(cabeMaisUm(0, uso(5, 700)), false);
  assert.equal(cabeMaisUm(50, {}), true, 'fora do container, vale só o limite de agentes');
});
