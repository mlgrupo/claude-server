import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

// O config lê o ambiente ao ser importado: tudo aponta para uma pasta descartável.
// No Windows, os caminhos entram em URL e em script de shell: barra normal serve nos dois.
const raiz = (await fs.mkdtemp(path.join(os.tmpdir(), 'cerebro-test-'))).replaceAll('\\', '/');
Object.assign(process.env, {
  DATA_DIR: raiz, APP_PASSWORD: 'senha-de-teste-123', GIT_CONFIG_GLOBAL: path.join(raiz, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
});
const { alvosDosLinks, abrirNota, cofresParaOPrompt, mapaDoCerebro } = await import('./cerebro.js');
const { config } = await import('./config.js');
const loja = await import('./equipe/loja.js');
const { pastaBase } = await import('./equipe/repos.js');

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
async function escrever(pasta: string, notas: Record<string, string>): Promise<void> {
  for (const [nome, texto] of Object.entries(notas)) {
    await fs.mkdir(path.dirname(path.join(pasta, nome)), { recursive: true });
    await fs.writeFile(path.join(pasta, nome), texto);
  }
  git(pasta, 'add', '-A');
  git(pasta, 'commit', '-qm', 'notas');
}

const origem = path.join(raiz, 'origem');
before(async () => {
  await fs.writeFile(path.join(raiz, 'gitconfig'), `[user]\n\tname = T\n\temail = t@t\n[init]\n\tdefaultBranch = main\n[url "${raiz}/"]\n\tinsteadOf = https://git.teste/org/\n`);
  for (const p of [config.brainDir, origem]) {
    await fs.mkdir(p, { recursive: true });
    git(p, 'init', '-q');
  }
  await escrever(config.brainDir, {
    'INDEX.md': '# Índice\n- [Deploy](notas/deploy.md)\n',
    'notas/deploy.md': '---\ntitulo: Como sobe\n---\nVeja [[Fila de envio]] e [[nao-existe]].',
    'projetos/crm/mapa.md': '# Mapa',
    'projetos/crm/decisoes.md': '# Decisões',
  });
  await escrever(origem, {
    '.obsidian/app.json': '{"userIgnoreFilters":["_sistema/"]}',
    '.claude/skills/x/SKILL.md': 'fora do mapa',
    '_sistema/lixo.md': 'fora do mapa',
    'Home.md': '# CRM\n[[Fila de envio|a fila]]',
    'CRM/Decisões/Fila de envio.md': 'Trata da [[Arquitetura/Visão geral#Filas]] e de [[fila de ENVIO]].\n```\n[[Home]]\n```',
    'CRM/Arquitetura/Visão geral.md': '| a | [[Home\\|capa]] |',
  });
  await loja.iniciarLoja();
  const p = loja.criarProjeto({ nome: 'CRM', repos: ['https://git.teste/org/origem'] });
  await fs.mkdir(path.dirname(pastaBase(p, p.repos[0])), { recursive: true });
  git(raiz, 'clone', '-q', 'https://git.teste/org/origem', pastaBase(p, p.repos[0]));
});
after(async () => {
  await loja.esperarGravacoes();
  await fs.rm(raiz, { recursive: true, force: true });
});

test('acha os links do Obsidian e os de markdown, e ignora código e endereço de fora', () => {
  assert.deepEqual(
    alvosDosLinks('[[A]] [[B#parte|apelido]] ![[C]] | [[D\\|x]] | `[[não]]` [t](notas/e%20f.md#x) [fora](https://x.com/y.md)\n```\n[[não]]\n```'),
    ['A', 'B', 'C', 'D', 'notas/e f.md'],
  );
});

test('junta os dois cérebros num mapa só, sem as pastas escondidas', async () => {
  const m = await mapaDoCerebro();
  assert.deepEqual(m.cerebros, [{ id: 'os-devs', nome: 'OS-Devs', notas: 4 }, { id: 'crm', nome: 'CRM', notas: 3 }]);
  const nomes = m.ligacoes.map((par) => par.map((i) => m.notas[i].titulo).sort().join(' + ')).sort();
  assert.deepEqual(nomes, [
    'CRM + Fila de envio',
    'CRM + Visão geral',
    'CRM + mapa',
    'Como sobe + Fila de envio',
    'Como sobe + Índice',
    'Fila de envio + Visão geral',
    'decisoes + mapa',
  ]);
  const fila = m.notas.find((n) => n.titulo === 'Fila de envio')!;
  assert.deepEqual([fila.id, fila.grupo], ['crm/CRM/Decisões/Fila de envio.md', 'Decisões']);
  assert.match(fila.em!, /^\d{4}-\d\d-\d\dT/);
  assert.equal(JSON.stringify(m).includes(raiz), false, 'o caminho no servidor não vai para a tela');
});

test('abre a nota com o destino de cada link, e só o que está no mapa', async () => {
  const nota = (await abrirNota('os-devs/notas/deploy.md'))!;
  assert.deepEqual(nota.links, { 'Fila de envio': 'crm/CRM/Decisões/Fila de envio.md' });
  assert.match(nota.conteudo, /nao-existe/);
  for (const id of ['os-devs/../app/app.json', 'crm/.obsidian/app.json', 'crm/_sistema/lixo.md', '', 'x']) assert.equal(await abrirNota(id), undefined, id);
});

test('nota nova no GitHub aparece, e o agente do chat sabe onde procurar', async (t) => {
  await escrever(origem, { 'CRM/Decisões/Nova.md': '[[Home]]' });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6 * 60_000 });
  const m = await mapaDoCerebro();
  assert.ok(m.notas.some((n) => n.titulo === 'Nova'));
  assert.match(await cofresParaOPrompt(), /- CRM: .*origem \(4 notas\)/);
});
