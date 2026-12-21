// =============================================================================
// O mapa do Cérebro: as notas viram pontos e os links entre elas, linhas.
//
// Junta o cérebro do OS-Devs com os cofres do Obsidian que estiverem entre os
// repositórios dos projetos (pasta .obsidian na raiz). Os cofres são só para
// leitura: quem escreve neles é o próprio time, pelo GitHub.
// =============================================================================

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from './config.js';
import { atualizarBase, pastaBase } from './equipe/repos.js';
import { listarProjetos } from './equipe/loja.js';

const executar = promisify(execFile);

export interface Nota {
  /** "<cérebro>/<caminho>": também é o endereço dela na tela. */
  id: string;
  titulo: string;
  cerebro: string;
  /** Pasta de primeiro ou segundo nível, para agrupar ("Decisões"). Vazio: raiz. */
  grupo: string;
  caminho: string;
  em?: string;
}

export interface Cerebro {
  id: string;
  nome: string;
  notas: number;
}

export interface Mapa {
  cerebros: Cerebro[];
  notas: Nota[];
  /** Pares de posições em `notas`. */
  ligacoes: Array<[number, number]>;
}

interface Fonte {
  id: string;
  nome: string;
  pasta: string;
  /** Projeto do OS-Devs a que o cofre pertence. */
  projeto?: string;
}

interface Lida extends Nota {
  arquivo: string;
  alvos: string[];
}

const OS_DEVS = 'os-devs';
const MAX_NOTAS = 6_000;
const MAX_BYTES = 2 * 1024 * 1024;
/** De quanto em quanto tempo olha se o cofre mudou no GitHub, e quanto a tela espera por isso. */
const ATUALIZAR_MS = 5 * 60_000;
const ESPERAR_MS = 5_000;

const chaveDe = (nome: string) => nome.normalize('NFC').toLowerCase().trim();
const semExtensao = (nome: string) => nome.replace(/\.md$/i, '');

// ---------------------------------------------------------------------------
// Ler uma nota
// ---------------------------------------------------------------------------

const semCodigo = (texto: string) => texto.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');

/** Para onde a nota aponta: [[Nota]], [[Nota#parte|apelido]] e [texto](nota.md). */
export function alvosDosLinks(texto: string): string[] {
  const limpo = semCodigo(texto);
  const alvos = [...limpo.matchAll(/\[\[([^\]|#^]+)[^\]]*\]\]/g)].map((m) => m[1].replace(/\\$/, '').trim());
  for (const [, alvo] of limpo.matchAll(/\]\(<?([^)>#]+\.md)(?:#[^)>]*)?>?\)/gi)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(alvo)) continue;
    try {
      alvos.push(decodeURIComponent(alvo));
    } catch {
      alvos.push(alvo);
    }
  }
  return [...new Set(alvos.filter(Boolean))];
}

function tituloDe(texto: string, arquivo: string): string {
  const cabecalho = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto)?.[1];
  const escrito = cabecalho && /^(?:titulo|title):\s*["']?(.+?)["']?\s*$/m.exec(cabecalho)?.[1];
  if (escrito) return escrito;
  const nome = semExtensao(path.basename(arquivo)).normalize('NFC');
  // Nome que não diz nada sozinho: vale o título escrito dentro.
  if (/^(index|readme|home|claude|agents)$/i.test(nome)) {
    const h1 = /^#\s+(.+)$/m.exec(texto)?.[1]?.trim();
    const pasta = path.basename(path.dirname(arquivo));
    return h1 ?? (pasta && pasta !== '.' ? `${nome} (${pasta})` : nome);
  }
  return nome;
}

async function listar(pasta: string): Promise<string[]> {
  const achados: string[] = [];
  // O que o próprio Obsidian esconde neste cofre.
  const escondidos = await fs
    .readFile(path.join(pasta, '.obsidian', 'app.json'), 'utf8')
    .then((s) => ((JSON.parse(s) as { userIgnoreFilters?: string[] }).userIgnoreFilters ?? []).filter((f) => !f.startsWith('/')))
    .catch(() => [] as string[]);
  async function andar(dir: string): Promise<void> {
    for (const e of (await fs.readdir(path.join(pasta, dir), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.name.startsWith('.') || e.name === 'node_modules' || escondidos.some((f) => `${rel}/`.startsWith(f))) continue;
      if (e.isDirectory()) await andar(rel);
      else if (e.isFile() && /\.md$/i.test(e.name) && achados.length < MAX_NOTAS) achados.push(rel);
    }
  }
  await andar('');
  return achados;
}

/** Quando cada nota mudou, pelo git: num clone, a data do arquivo é a do clone. */
async function datas(pasta: string): Promise<Map<string, string>> {
  const quando = new Map<string, string>();
  try {
    const { stdout } = await executar('git', ['-C', pasta, '-c', 'core.quotepath=false', 'log', '--format=%x00%cI', '--name-only', '--', '*.md'], { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 });
    for (const bloco of stdout.split('\0').slice(1)) {
      const [em, ...arquivos] = bloco.split('\n').filter(Boolean);
      for (const a of arquivos) if (!quando.has(a)) quando.set(a, em);
    }
  } catch {
    // Sem git, a nota só fica sem data.
  }
  return quando;
}

/** "HofOS/Decisões/x.md" → "Decisões". Uma pasta solta na raiz agrupa por ela mesma. */
function grupoDe(caminho: string): string {
  const pastas = caminho.split('/').slice(0, -1);
  return (pastas[1] ?? pastas[0] ?? '').normalize('NFC');
}

async function lerFonte(f: Fonte): Promise<Lida[]> {
  const [arquivos, quando] = await Promise.all([listar(f.pasta), datas(f.pasta)]);
  const notas: Lida[] = [];
  for (const caminho of arquivos) {
    const arquivo = path.join(f.pasta, caminho);
    if ((await fs.stat(arquivo)).size > MAX_BYTES) continue;
    const texto = await fs.readFile(arquivo, 'utf8');
    notas.push({
      id: `${f.id}/${caminho}`,
      titulo: tituloDe(texto, caminho),
      cerebro: f.id,
      grupo: f.id === OS_DEVS && caminho.startsWith('projetos/') ? 'Projetos' : f.id === OS_DEVS ? 'Aprendizados' : grupoDe(caminho),
      caminho,
      em: quando.get(caminho),
      arquivo,
      alvos: alvosDosLinks(texto),
    });
  }
  return notas;
}

// ---------------------------------------------------------------------------
// Ligar
// ---------------------------------------------------------------------------

/** Acha a nota de um link do jeito do Obsidian: pelo nome, em qualquer pasta, ou pelo caminho. */
function resolvedor(notas: Lida[]) {
  const porNome = new Map<string, number[]>();
  const porCaminho = new Map<string, number>();
  notas.forEach((n, i) => {
    const nome = chaveDe(semExtensao(path.posix.basename(n.caminho)));
    porNome.set(nome, [...(porNome.get(nome) ?? []), i]);
    porCaminho.set(`${n.cerebro}/${chaveDe(semExtensao(n.caminho))}`, i);
  });
  return (de: Lida, alvo: string): number | undefined => {
    const limpo = chaveDe(semExtensao(alvo));
    const relativo = porCaminho.get(`${de.cerebro}/${path.posix.normalize(path.posix.join(path.posix.dirname(chaveDe(de.caminho)), limpo))}`);
    const direto = relativo ?? porCaminho.get(`${de.cerebro}/${limpo.replace(/^\//, '')}`);
    if (direto !== undefined) return direto;
    const candidatas = (porNome.get(path.posix.basename(limpo)) ?? []).filter((i) => !limpo.includes('/') || chaveDe(semExtensao(notas[i].caminho)).endsWith(limpo.replace(/^(\.\.?\/)+/, '')));
    // Do mesmo cérebro primeiro; entre iguais, a de caminho mais curto.
    const nota = (i: number) => (notas[i].cerebro === de.cerebro ? 0 : 1_000) + notas[i].caminho.length;
    return candidatas.sort((a, b) => nota(a) - nota(b))[0];
  };
}

export function montarMapa(fontes: Fonte[], notas: Lida[]): Mapa {
  const achar = resolvedor(notas);
  const pares = new Map<string, [number, number]>();
  const ligar = (a: number | undefined, b: number | undefined) => {
    if (a === undefined || b === undefined || a === b) return;
    const par: [number, number] = a < b ? [a, b] : [b, a];
    pares.set(par.join(), par);
  };
  notas.forEach((n, i) => n.alvos.forEach((alvo) => ligar(i, achar(n, alvo))));
  // O que ninguém escreve, mas se sabe: as notas de um projeto andam juntas, e o cofre dele entra pela capa.
  const onde = new Map(notas.map((n, i) => [n.id, i]));
  notas.forEach((n, i) => {
    const projeto = n.cerebro === OS_DEVS && /^projetos\/([^/]+)\//.exec(n.caminho)?.[1];
    if (!projeto) return;
    const mapa = onde.get(`${OS_DEVS}/projetos/${projeto}/mapa.md`);
    ligar(i, mapa);
    if (i !== mapa) return;
    for (const f of fontes) {
      if (f.projeto === projeto) ligar(i, ['Home.md', 'README.md', 'INDEX.md', 'index.md'].map((c) => onde.get(`${f.id}/${c}`)).find((x) => x !== undefined));
    }
  });
  return {
    cerebros: fontes.map((f) => ({ id: f.id, nome: f.nome, notas: notas.filter((n) => n.cerebro === f.id).length })),
    notas: notas.map(({ arquivo: _arquivo, alvos: _alvos, ...n }) => n),
    ligacoes: [...pares.values()],
  };
}

// ---------------------------------------------------------------------------
// O que está no servidor
// ---------------------------------------------------------------------------

function cofres(): Array<Fonte & { atualizar: () => Promise<void> }> {
  return listarProjetos().flatMap((p) => {
    const dele = p.repos.filter((r) => existsSync(path.join(pastaBase(p, r), '.obsidian')));
    return dele.map((r) => ({
      id: dele.length > 1 ? `${p.id}-${r.nome}` : p.id,
      nome: dele.length > 1 ? `${p.nome} (${r.nome})` : p.nome,
      pasta: pastaBase(p, r),
      projeto: p.id,
      atualizar: () => atualizarBase(p, r),
    }));
  });
}

const buscadoEm = new Map<string, number>();

/** Traz o que mudou no GitHub, sem prender a tela: se demorar, ela mostra o que já tem. */
async function atualizarCofres(): Promise<void> {
  const velhos = cofres().filter((c) => Date.now() - (buscadoEm.get(c.pasta) ?? 0) > ATUALIZAR_MS);
  if (!velhos.length) return;
  const todos = Promise.all(
    velhos.map((c) => {
      buscadoEm.set(c.pasta, Date.now());
      return c.atualizar().catch((err: Error) => console.warn(`[cerebro] ${c.nome} fica como estava: ${err.message}`));
    }),
  );
  await Promise.race([todos, new Promise((r) => setTimeout(r, ESPERAR_MS).unref())]);
}

const guardadas = new Map<string, { versao: string; notas: Lida[] }>();

async function versaoDe(pasta: string): Promise<string> {
  return executar('git', ['-C', pasta, 'rev-parse', 'HEAD'], { timeout: 10_000 }).then(
    ({ stdout }) => stdout.trim(),
    () => String(Date.now()),
  );
}

async function notasDe(f: Fonte): Promise<Lida[]> {
  const versao = await versaoDe(f.pasta);
  const antes = guardadas.get(f.pasta);
  if (antes?.versao === versao) return antes.notas;
  const notas = await lerFonte(f);
  guardadas.set(f.pasta, { versao, notas });
  return notas;
}

async function tudo(): Promise<{ fontes: Fonte[]; notas: Lida[] }> {
  const fontes: Fonte[] = [{ id: OS_DEVS, nome: 'OS-Devs', pasta: config.brainDir }, ...cofres()];
  return { fontes, notas: (await Promise.all(fontes.map(notasDe))).flat() };
}

export async function mapaDoCerebro(): Promise<Mapa> {
  await atualizarCofres();
  const { fontes, notas } = await tudo();
  return montarMapa(fontes, notas);
}

/** O texto de uma nota e para onde cada link dela leva. Só abre o que está no mapa. */
export async function abrirNota(id: string): Promise<(Nota & { conteudo: string; links: Record<string, string> }) | undefined> {
  const { notas } = await tudo();
  const nota = notas.find((n) => n.id === id);
  if (!nota) return undefined;
  const achar = resolvedor(notas);
  const links: Record<string, string> = {};
  for (const alvo of nota.alvos) {
    const i = achar(nota, alvo);
    if (i !== undefined) links[alvo] = notas[i].id;
  }
  const { arquivo, alvos: _alvos, ...resto } = nota;
  return { ...resto, conteudo: await fs.readFile(arquivo, 'utf8'), links };
}

/** Para o agente do chat: onde estão os cofres dos projetos e como procurar neles. */
export async function cofresParaOPrompt(): Promise<string> {
  const linhas = await Promise.all(cofres().map(async (c) => `- ${c.nome}: ${c.pasta} (${(await notasDe(c)).length} notas)`));
  if (!linhas.length) return '';
  return `
## Cérebro dos projetos (só leitura)
Cada projeto abaixo tem um cofre do Obsidian com decisões, arquitetura, incidentes e passo a passo, escrito pelo time. Antes de responder ou mexer em algo do projeto, procure nele com Grep e leia as notas do assunto. [[Nome]] é o arquivo "Nome.md", em qualquer pasta. Não edite estas pastas: elas são cópias do GitHub.
${linhas.join('\n')}`;
}

// ---------------------------------------------------------------------------
// Busca: o Estagiário consulta os cofres antes de responder no Slack
// ---------------------------------------------------------------------------

/** Notas que não saem para a empresa inteira: segurança, acessos, rascunhos e modelos. */
const RESERVADA = /segur|secur|secret|segredo|credenc|senha|password|token|acesso|_rules|templates?\/|inbox\//i;
const PALAVRAS_VAZIAS = new Set(
  'para pela pelo pelas pelos como quando onde qual quais quem porque sobre entre esse essa esses essas este esta estes estas isso isto aquilo voce voces tenho temos fazer feito ainda mais menos muito muita muitos muitas tudo todo toda todos todas cada mesmo mesma depois antes agora hoje ontem amanha preciso precisa queria quero gostaria sabe saber pode podem consegue conseguir oque estagiario'.split(' '),
);
const normalizar = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

interface Indexada {
  nota: Lida;
  titulo: string;
  corpo: string;
}
const indices = new Map<string, { versao: string; itens: Indexada[] }>();

async function indiceDe(f: Fonte): Promise<Indexada[]> {
  const versao = await versaoDe(f.pasta);
  const antes = indices.get(f.pasta);
  if (antes?.versao === versao) return antes.itens;
  const itens: Indexada[] = [];
  for (const nota of await notasDe(f)) {
    if (RESERVADA.test(nota.caminho)) continue;
    const texto = await fs.readFile(nota.arquivo, 'utf8').catch(() => '');
    itens.push({ nota, titulo: normalizar(nota.titulo), corpo: texto.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '') });
  }
  indices.set(f.pasta, { versao, itens });
  return itens;
}

/** Os termos que valem a busca: palavras de 4 letras ou mais, sem as vazias. */
export function termosDaBusca(texto: string): string[] {
  const palavras = normalizar(texto).match(/[a-z0-9]{4,}/g) ?? [];
  return [...new Set(palavras.filter((p) => !PALAVRAS_VAZIAS.has(p)))].slice(0, 12);
}

/** O trecho da nota em volta da primeira menção, para caber no pedido ao modelo. */
function trecho(corpo: string, termos: string[], max: number): string {
  if (corpo.length <= max) return corpo.trim();
  const baixo = normalizar(corpo);
  const primeiro = Math.min(...termos.map((t) => baixo.indexOf(t)).filter((i) => i >= 0), corpo.length);
  const inicio = primeiro > max / 2 ? corpo.lastIndexOf('\n', primeiro - max / 4) + 1 : 0;
  return `${inicio > 0 ? '…' : ''}${corpo.slice(inicio, inicio + max).trim()}…`;
}

/**
 * As notas dos cofres dos projetos que mais falam do assunto. Fica de fora o que
 * trata de segurança e acessos: quem pergunta pode ser qualquer pessoa da empresa.
 */
export async function buscarNoCerebro(texto: string, max = 4, tamanho = 1_800): Promise<Array<{ titulo: string; caminho: string; trecho: string }>> {
  const termos = termosDaBusca(texto);
  if (!termos.length) return [];
  const itens = (await Promise.all(cofres().map((c) => indiceDe(c).catch(() => [])))).flat();
  const pontos = itens.map((i) => {
    let p = 0;
    let achados = 0;
    const corpo = normalizar(i.corpo);
    for (const t of termos) {
      const noTitulo = i.titulo.includes(t);
      const vezes = Math.min(corpo.split(t).length - 1, 5);
      if (noTitulo || vezes) achados++;
      p += (noTitulo ? 5 : 0) + vezes;
    }
    // Uma palavra só, repetida, não basta quando a pergunta tem várias.
    return { i, p: achados >= Math.min(2, termos.length) ? p * achados : 0 };
  });
  return pontos
    .filter((x) => x.p > 0)
    .sort((a, b) => b.p - a.p)
    .slice(0, max)
    .map(({ i }) => ({ titulo: i.nota.titulo, caminho: i.nota.caminho, trecho: trecho(i.corpo, termos, tamanho) }));
}
