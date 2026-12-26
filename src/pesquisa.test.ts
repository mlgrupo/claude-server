import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pesquisar, podeLer, type Leitor, type Passo } from './pesquisa.js';
import { desenharRelatorio, lerNumero, nomeDoArquivo, type Relatorio, type SecaoDoRelatorio } from './relatorio.js';

const VAZIO: Relatorio = { titulo: 'x', subtitulo: '', resumo: [], numeros: [], secoes: [], naoAchei: [], mensagem: 'ok' };
const secao = (s: Partial<SecaoDoRelatorio>): SecaoDoRelatorio => ({ titulo: 't', tipo: 'texto', texto: '', itens: [], eventos: [], colunas: [], linhas: [], fonte: '', ...s });

test('só passa o que o HofOS marca como leitura e tem nome de leitura', () => {
  assert.equal(podeLer('buscar_lead', true), true);
  assert.equal(podeLer('musa_ver_agenda', true), true);
  for (const [nome, leitura] of [
    ['buscar_lead', undefined], ['editar_contato', true], ['preparar_campanha_de_email', true], ['confirmar_envio_de_email', true],
    ['listar_credenciais_das_automacoes_da_clinica', true], ['listar_feature_flags', true], ['ultimos_erros_do_sistema', true], ['verificar_dominio_curto', true],
  ] as const) assert.equal(podeLer(nome, leitura), false, nome);
});

function leitorFalso(ler: Leitor['ler']): <T>(usar: (l: Leitor) => Promise<T>) => Promise<T> {
  const ferramentas = ['buscar_lead', 'ler_conversa', 'listar_negocios'].map((nome) => ({ nome, descricao: `faz ${nome}`, argumentos: { type: 'object', properties: { [`arg_${nome}`]: {} } } }));
  return (usar) => usar({ ferramentas, ler });
}

test('a pesquisa consulta em rodadas, não repete, não inventa consulta e leva os erros de volta ao modelo', async () => {
  const lidas: string[] = [];
  const prompts: string[] = [];
  const passos: Passo[] = [
    { abrir: ['ler_conversa', 'nao_existe'], consultas: [{ ferramenta: 'buscar_lead', argumentos: '{"nome":"Fulana"}' }, { ferramenta: 'excluir_contato', argumentos: '{}' }, { ferramenta: 'listar_negocios', argumentos: '[1]' }], pronto: false },
    { abrir: [], consultas: [{ ferramenta: 'buscar_lead', argumentos: '{"nome":"Fulana"}' }, { ferramenta: 'ler_conversa', argumentos: '{"id":"1"}' }, { ferramenta: 'listar_negocios', argumentos: '{}' }], pronto: false },
    { abrir: [], consultas: [], pronto: true },
  ];
  let final = '';
  const r = await pesquisar(
    { pedido: 'tudo sobre a Fulana', nome: 'Dev' },
    leitorFalso(async (nome) => {
      lidas.push(nome);
      if (nome === 'listar_negocios') throw new Error('[FALTA_EMPRESA] passe empresaId');
      return nome === 'ler_conversa' ? `senha: abacaxi123 ${'y'.repeat(60_000)}` : 'achei a Fulana';
    }),
    { passo: async (p) => (prompts.push(p), passos.shift()!), relatorio: async (p) => ((final = p), { ...VAZIO, titulo: 'Fulana' }) },
  );
  assert.equal(r.titulo, 'Fulana');
  assert.deepEqual(lidas, ['buscar_lead', 'ler_conversa', 'listar_negocios']);
  // Os argumentos só aparecem depois de abrir a consulta.
  assert.doesNotMatch(prompts[0], /arg_ler_conversa/);
  assert.match(prompts[1], /arg_ler_conversa/);
  assert.match(final, /achei a Fulana/);
  assert.match(final, /excluir_contato[\s\S]*Não existe consulta com esse nome/);
  assert.match(final, /JSON válido/);
  assert.match(final, /FALTA_EMPRESA/);
  assert.match(final, /\[cortado/);
  assert.doesNotMatch(final, /abacaxi123/);
});

test('a pesquisa tem fim, mesmo que o modelo nunca diga que terminou', async () => {
  let consultas = 0;
  let rodadas = 0;
  await pesquisar(
    { pedido: 'x', nome: 'Dev' },
    leitorFalso(async () => (consultas++, 'z')),
    { passo: async () => (rodadas++, { abrir: [], consultas: Array.from({ length: 20 }, (_, i) => ({ ferramenta: 'buscar_lead', argumentos: `{"p":${rodadas * 100 + i}}` })), pronto: false }), relatorio: async () => VAZIO },
  );
  assert.ok(rodadas <= 8 && consultas <= 40, `${rodadas} rodadas, ${consultas} consultas`);
});

test('o relatório escapa tudo, não tem script e desenha cada tipo de seção', () => {
  const ruim = '<img src=x onerror=alert(1)>"\'';
  const html = desenharRelatorio(
    {
      titulo: ruim, subtitulo: ruim, resumo: [ruim], numeros: [{ rotulo: ruim, valor: ruim, detalhe: ruim }], naoAchei: [ruim], mensagem: '',
      secoes: [
        secao({ tipo: 'texto', texto: `um\n${ruim}`, fonte: ruim }),
        secao({ tipo: 'ficha', itens: [{ rotulo: ruim, valor: '' }] }),
        secao({ tipo: 'linha_do_tempo', eventos: [{ data: ruim, titulo: ruim, texto: ruim }] }),
        secao({ tipo: 'tabela', titulo: ruim, colunas: ['Nome', 'Valor'], linhas: [[ruim, 'R$ 1.200,00'], ['só uma célula']] }),
        secao({ tipo: 'barras', itens: [{ rotulo: ruim, valor: '10' }, { rotulo: 'b', valor: '5' }] }),
        secao({ tipo: 'tabela', titulo: 'Seção vazia some' }),
      ],
    },
    ruim,
  );
  assert.doesNotMatch(html, /<img|<script|onerror=alert\(1\)>/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /width:100\.0%[\s\S]*width:50\.0%/);
  assert.match(html, /<td class="num">R\$ 1\.200,00/);
  assert.match(html, /sem registro/);
  assert.doesNotMatch(html, /Seção vazia some/);
});

test('barras só com número em tudo; números e nome do arquivo em português', () => {
  const html = desenharRelatorio({ ...VAZIO, secoes: [secao({ tipo: 'barras', itens: [{ rotulo: 'a', valor: '3' }, { rotulo: 'b', valor: 'muitas' }] })] }, 'Dev');
  assert.doesNotMatch(html, /class="barra"/);
  assert.match(html, /<dt>b<\/dt><dd>muitas/);
  assert.deepEqual(['R$ 1.234,50', '1.234', '12,5%', '3.5', 'nada', '2 reuniões.'].map(lerNumero), [1234.5, 1234, 12.5, 3.5, undefined, 2]);
  assert.equal(nomeDoArquivo('Tudo sobre a Dra. Ângela!', Date.parse('2026-12-26T12:00:00Z')), 'tudo-sobre-a-dra-angela-2026-12-26.html');
});
