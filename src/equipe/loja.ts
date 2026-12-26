// =============================================================================
// Onde a equipe guarda tudo: projetos, cards, prints, segredos de teste e o log
// de cada execução. Arquivos JSON no volume, como o resto do OS-Devs:
//
//   /data/app/equipe/estado.json         próximo número de card
//   /data/app/equipe/projetos/<id>.json
//   /data/app/equipe/cards/<id>.json
//   /data/app/equipe/segredos/<id>.json  (600) variáveis do ambiente de teste
//   /data/app/equipe/prints/<card>/<arquivo>
//   /data/app/equipe/execucoes/<id>.jsonl
//
// A memória é a fonte da verdade enquanto o servidor roda; cada mudança vai
// para o disco numa fila por arquivo.
// =============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import {
  AUTONOMIAS,
  ErroDaEquipe,
  PRIORIDADES,
  ROTINAS,
  type Autonomia,
  type Card,
  type Comentario,
  type Mudanca,
  type Papel,
  type Prioridade,
  type Print,
  type Projeto,
  type Repo,
} from './tipos.js';

export const RAIZ = path.join(config.appDir, 'equipe');
const pasta = (nome: string) => path.join(RAIZ, nome);

const projetos = new Map<string, Projeto>();
const cards = new Map<string, Card>();
const segredos = new Map<string, Record<string, string>>();
let proximoNumero = 1;

// ---------------------------------------------------------------------------
// Disco
// ---------------------------------------------------------------------------

const escritas = new Map<string, Promise<void>>();

function naFilaDoArquivo(arquivo: string, fn: () => Promise<void>): Promise<void> {
  const proxima = (escritas.get(arquivo) ?? Promise.resolve())
    .then(fn)
    .catch((err) => console.error(`[equipe] falha ao gravar ${path.basename(arquivo)}:`, err))
    .finally(() => {
      if (escritas.get(arquivo) === proxima) escritas.delete(arquivo);
    });
  escritas.set(arquivo, proxima);
  return proxima;
}

/** Uma escrita por vez em cada arquivo, sempre com o conteúdo do momento em que ela começa. */
export function gravar(arquivo: string, conteudo: () => string, modo = 0o644): Promise<void> {
  return naFilaDoArquivo(arquivo, async () => {
    await fs.mkdir(path.dirname(arquivo), { recursive: true });
    const tmp = `${arquivo}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmp, conteudo(), { encoding: 'utf8', mode: modo });
    await fs.rename(tmp, arquivo);
  });
}

function apagarArquivo(arquivo: string): void {
  void naFilaDoArquivo(arquivo, () => fs.rm(arquivo, { recursive: true, force: true }));
}

/** Espera tudo que está na fila de escrita (desligamento e testes). */
export async function esperarGravacoes(): Promise<void> {
  while (escritas.size) await Promise.all([...escritas.values()]);
}

async function lerPasta<T>(nome: string): Promise<Array<[string, T]>> {
  const saida: Array<[string, T]> = [];
  await fs.mkdir(pasta(nome), { recursive: true });
  for (const arquivo of await fs.readdir(pasta(nome))) {
    if (!arquivo.endsWith('.json')) continue;
    try {
      saida.push([arquivo.slice(0, -5), JSON.parse(await fs.readFile(path.join(pasta(nome), arquivo), 'utf8')) as T]);
    } catch (err) {
      console.error(`[equipe] ${nome}/${arquivo} ilegível, ignorado:`, (err as Error).message);
    }
  }
  return saida;
}

export async function iniciarLoja(): Promise<void> {
  projetos.clear();
  cards.clear();
  segredos.clear();
  for (const [, p] of await lerPasta<Projeto>('projetos')) projetos.set(p.id, p);
  for (const [, c] of await lerPasta<Card>('cards')) cards.set(c.id, c);
  await fs.mkdir(pasta('segredos'), { recursive: true, mode: 0o700 });
  for (const [id, s] of await lerPasta<Record<string, string>>('segredos')) segredos.set(id, s);
  let salvo = 0;
  try {
    salvo = Number(JSON.parse(await fs.readFile(path.join(RAIZ, 'estado.json'), 'utf8')).proximoNumero) || 0;
  } catch {
    // primeira vez
  }
  // Se o estado.json se perder, os números seguem do maior card que existe.
  proximoNumero = Math.max(salvo, 1, ...[...cards.values()].map((c) => c.numero + 1));
}

// ---------------------------------------------------------------------------
// Quem acompanha as mudanças (tela ao vivo e webhooks de saída)
// ---------------------------------------------------------------------------

type OuvinteDeMudanca = (m: Mudanca, card: Card | undefined, projeto: Projeto | undefined) => void;
const ouvintesDeMudanca = new Set<OuvinteDeMudanca>();
const ouvintesDoQuadro = new Set<() => void>();
let avisoPendente = false;

export function ouvirMudancas(f: OuvinteDeMudanca): () => void {
  ouvintesDeMudanca.add(f);
  return () => ouvintesDeMudanca.delete(f);
}

/** Avisa a tela (agrupando rajadas). */
export function avisarQuadro(): void {
  if (avisoPendente) return;
  avisoPendente = true;
  setTimeout(() => {
    avisoPendente = false;
    for (const f of ouvintesDoQuadro) f();
  }, 200).unref();
}

export function ouvirQuadro(f: () => void): () => void {
  ouvintesDoQuadro.add(f);
  return () => ouvintesDoQuadro.delete(f);
}

function anunciar(m: Mudanca, card?: Card, projeto?: Projeto): void {
  for (const f of ouvintesDeMudanca) {
    try {
      f(m, card, projeto ?? (card ? projetos.get(card.projetoId) : undefined));
    } catch (err) {
      console.error('[equipe] ouvinte de mudança falhou:', err);
    }
  }
  avisarQuadro();
}

// ---------------------------------------------------------------------------
// Projetos
// ---------------------------------------------------------------------------

export function slug(texto: string, max = 40): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
}

const BRANCH_OK = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,120}$/;

/** Aceita https e git@; recusa protocolo que executa comando, caminho local e credencial embutida. */
export function validarUrlDoRepo(url: string): string {
  const limpa = url.trim().replace(/\/+$/, '');
  if (/^git@[A-Za-z0-9.-]+:[A-Za-z0-9._/~-]+$/.test(limpa)) return limpa;
  let u: URL;
  try {
    u = new URL(limpa);
  } catch {
    throw new ErroDaEquipe(400, `link de repositório inválido: "${limpa.slice(0, 120)}". Use https://github.com/dono/repositorio`);
  }
  if (u.protocol !== 'https:') throw new ErroDaEquipe(400, 'o link do repositório precisa começar com https://');
  if (u.username || u.password) {
    throw new ErroDaEquipe(400, 'não coloque usuário ou token no link do repositório: entre no GitHub pelo terminal (gh auth login) ou use GH_TOKEN');
  }
  if (u.pathname.split('/').filter(Boolean).length < 2) throw new ErroDaEquipe(400, `falta o repositório no link: ${limpa}`);
  // Aceita o endereço copiado do navegador (…/tree/main, …/pulls).
  if (u.hostname === 'github.com') {
    const [dono, repo] = u.pathname.split('/').filter(Boolean);
    return `https://github.com/${dono}/${repo.replace(/\.git$/, '')}`;
  }
  return `${u.origin}${u.pathname}`;
}

export function lerRepos(bruto: unknown): Repo[] {
  if (!Array.isArray(bruto) || !bruto.length) throw new ErroDaEquipe(400, 'cadastre pelo menos um repositório');
  if (bruto.length > 12) throw new ErroDaEquipe(400, 'no máximo 12 repositórios por projeto');
  const usados = new Set<string>();
  return bruto.map((item) => {
    const r = (typeof item === 'string' ? { url: item } : (item ?? {})) as Record<string, unknown>;
    const url = validarUrlDoRepo(String(r.url ?? ''));
    const branch = String(r.branch ?? '').trim();
    if (branch && !BRANCH_OK.test(branch)) throw new ErroDaEquipe(400, `branch inválida: "${branch}"`);
    const base = slug(String(r.nome ?? '') || url.split(/[/:]/).pop()!.replace(/\.git$/, '')) || 'repo';
    let nome = base;
    for (let i = 2; usados.has(nome); i++) nome = `${base}-${i}`;
    usados.add(nome);
    return { nome, url, ...(branch ? { branch } : {}) };
  });
}

export function listarProjetos(): Projeto[] {
  return [...projetos.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

export function obterProjeto(id: string): Projeto {
  const p = projetos.get(id);
  if (!p) throw new ErroDaEquipe(404, 'projeto não encontrado');
  return p;
}

/** Acha pelo id, pelo nome (sem acento nem maiúscula) ou pelo link de um repositório. */
export function acharProjeto(ref: unknown): Projeto | undefined {
  const texto = typeof ref === 'string' ? ref.trim() : '';
  if (!texto) return undefined;
  const direto = projetos.get(texto) ?? listarProjetos().find((p) => slug(p.nome) === slug(texto));
  if (direto) return direto;
  try {
    const url = validarUrlDoRepo(texto);
    return listarProjetos().find((p) => p.repos.some((r) => r.url.toLowerCase() === url.toLowerCase()));
  } catch {
    return undefined;
  }
}

function salvarProjeto(p: Projeto): void {
  p.atualizadoEm = new Date().toISOString();
  void gravar(path.join(pasta('projetos'), `${p.id}.json`), () => JSON.stringify(p, null, 2));
  avisarQuadro();
}

const textoLimpo = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function lerSaude(v: unknown): string | undefined {
  const texto = textoLimpo(v, 500);
  if (!texto) return undefined;
  let u: URL;
  try {
    u = new URL(texto);
  } catch {
    throw new ErroDaEquipe(400, 'o endereço de saúde precisa ser um link completo, como https://meusistema.com/health');
  }
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw new ErroDaEquipe(400, 'o endereço de saúde precisa começar com https:// e não pode ter usuário nem senha');
  return u.toString();
}

/** O quanto o projeto anda sozinho. O que não veio no pedido fica como está. */
function aplicarAutonomia(p: Projeto, dados: Record<string, unknown>): void {
  if (dados.saude !== undefined) {
    const saude = lerSaude(dados.saude);
    if (saude) p.saude = saude;
    else delete p.saude;
  }
  if (dados.autonomia !== undefined) {
    const nivel = Number(dados.autonomia) as Autonomia;
    if (!AUTONOMIAS.includes(nivel)) throw new ErroDaEquipe(400, 'a autonomia vai de 0 a 2');
    p.autonomia = nivel;
  }
  // Sem ter como saber se quebrou, publicar sozinho seria publicar às cegas.
  if (p.autonomia === 2 && !p.saude) throw new ErroDaEquipe(400, 'para publicar sozinho, preencha o endereço de saúde do sistema: é por ele que a equipe percebe que quebrou algo e desfaz');
  if (dados.rotinas !== undefined) {
    if (!Array.isArray(dados.rotinas)) throw new ErroDaEquipe(400, 'mande as rotinas numa lista');
    p.rotinas = ROTINAS.filter((r) => (dados.rotinas as unknown[]).includes(r));
  }
}

export function criarProjeto(dados: Record<string, unknown>): Projeto {
  const nome = textoLimpo(dados.nome, 80);
  if (!nome) throw new ErroDaEquipe(400, 'dê um nome ao projeto');
  const base = slug(nome);
  if (!base) throw new ErroDaEquipe(400, 'o nome do projeto precisa ter letras ou números');
  if (listarProjetos().some((p) => slug(p.nome) === base)) throw new ErroDaEquipe(409, `já existe um projeto chamado "${nome}"`);
  let id = base;
  for (let i = 2; projetos.has(id); i++) id = `${base}-${i}`;
  const agora = new Date().toISOString();
  const projeto: Projeto = {
    id,
    nome,
    descricao: textoLimpo(dados.descricao, 4000),
    instrucoes: textoLimpo(dados.instrucoes, 20_000),
    repos: lerRepos(dados.repos),
    ambiente: { status: 'pendente' },
    criadoEm: agora,
    atualizadoEm: agora,
  };
  aplicarAutonomia(projeto, dados);
  projetos.set(id, projeto);
  salvarProjeto(projeto);
  return projeto;
}

export function editarProjeto(id: string, dados: Record<string, unknown>): { projeto: Projeto; mudouRepos: boolean } {
  const p = obterProjeto(id);
  const repos = dados.repos !== undefined ? lerRepos(dados.repos) : p.repos;
  // Numa cópia: se algo aqui for recusado, o projeto fica como estava.
  const novo = { ...p };
  aplicarAutonomia(novo, dados);
  if (dados.nome !== undefined) {
    const nome = textoLimpo(dados.nome, 80);
    if (!slug(nome)) throw new ErroDaEquipe(400, 'dê um nome ao projeto');
    if (listarProjetos().some((o) => o.id !== id && slug(o.nome) === slug(nome))) throw new ErroDaEquipe(409, `já existe um projeto chamado "${nome}"`);
    p.nome = nome;
  }
  if (dados.descricao !== undefined) p.descricao = textoLimpo(dados.descricao, 4000);
  if (dados.instrucoes !== undefined) p.instrucoes = textoLimpo(dados.instrucoes, 20_000);
  Object.assign(p, { saude: novo.saude, autonomia: novo.autonomia, rotinas: novo.rotinas });
  const mudouRepos = JSON.stringify(repos) !== JSON.stringify(p.repos);
  p.repos = repos;
  salvarProjeto(p);
  return { projeto: p, mudouRepos };
}

export function definirAmbiente(id: string, status: Projeto['ambiente']['status'], mensagem?: string): void {
  const p = projetos.get(id);
  if (!p) return;
  p.ambiente = { status, atualizadoEm: new Date().toISOString(), ...(mensagem ? { mensagem } : {}) };
  salvarProjeto(p);
  anunciar({ evento: 'projeto.ambiente', dados: { status, mensagem: mensagem ?? null } }, undefined, p);
}

export function apagarProjeto(id: string): void {
  obterProjeto(id);
  projetos.delete(id);
  segredos.delete(id);
  apagarArquivo(path.join(pasta('projetos'), `${id}.json`));
  apagarArquivo(path.join(pasta('segredos'), `${id}.json`));
  avisarQuadro();
}

// ---- Variáveis do ambiente de teste (nunca voltam pela API; só os nomes) ----

// Mexer nestas quebraria o próprio agente ou daria acesso ao que é do servidor.
const VARIAVEL_RESERVADA = /^(PATH|HOME|USER|SHELL|LD_.*|NODE_OPTIONS|CLAUDE.*|ANTHROPIC.*|HABBLAUD.*|GIT_.*|PLAYWRIGHT_.*)$/;

export function nomesDasVariaveis(id: string): string[] {
  return Object.keys(segredos.get(id) ?? {}).sort();
}

export function variaveisDoProjeto(id: string): Record<string, string> {
  return { ...(segredos.get(id) ?? {}) };
}

/** Valor null remove a variável; texto cria ou troca. */
export function definirVariaveis(id: string, mudancas: unknown): string[] {
  obterProjeto(id);
  if (!mudancas || typeof mudancas !== 'object' || Array.isArray(mudancas)) throw new ErroDaEquipe(400, 'mande um objeto {"NOME": "valor"}');
  const atual = variaveisDoProjeto(id);
  for (const [nome, valor] of Object.entries(mudancas)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(nome)) throw new ErroDaEquipe(400, `nome de variável inválido: "${nome.slice(0, 80)}"`);
    if (VARIAVEL_RESERVADA.test(nome)) throw new ErroDaEquipe(400, `${nome} é reservada pelo servidor`);
    if (valor === null) delete atual[nome];
    else if (typeof valor === 'string' && valor.length <= 20_000) atual[nome] = valor;
    else throw new ErroDaEquipe(400, `valor inválido para ${nome}`);
  }
  segredos.set(id, atual);
  void gravar(path.join(pasta('segredos'), `${id}.json`), () => JSON.stringify(segredos.get(id) ?? {}), 0o600);
  return nomesDasVariaveis(id);
}

/** Troca os valores dos segredos do projeto por ••• (log ao vivo, comentários, webhooks). */
export function mascarar(projetoId: string, texto: string): string {
  let saida = texto;
  for (const valor of Object.values(segredos.get(projetoId) ?? {})) {
    if (valor.length >= 6) saida = saida.split(valor).join('•••');
  }
  return saida;
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

export function listarCards(): Card[] {
  return [...cards.values()];
}

/** Pelo id ou pelo número. */
export function acharCard(ref: string): Card | undefined {
  return cards.get(ref) ?? (/^\d{1,9}$/.test(ref) ? listarCards().find((c) => c.numero === Number(ref)) : undefined);
}

export function obterCard(ref: string): Card {
  const c = acharCard(ref);
  if (!c) throw new ErroDaEquipe(404, 'card não encontrado');
  return c;
}

export function acharPorExternoId(projetoId: string, externoId: string): Card | undefined {
  return listarCards().find((c) => c.projetoId === projetoId && c.externoId === externoId);
}

function gravarCard(card: Card): void {
  card.atualizadoEm = new Date().toISOString();
  void gravar(path.join(pasta('cards'), `${card.id}.json`), () => JSON.stringify(card, null, 2));
}

/** Salva e, se houver algo para contar, anuncia (tela e webhooks). */
export function salvarCard(card: Card, ...mudancas: Mudanca[]): void {
  if (!cards.has(card.id)) return; // apagado no meio do caminho
  gravarCard(card);
  for (const m of mudancas) anunciar(m, card);
  if (!mudancas.length) avisarQuadro();
}

export function lerPrioridade(v: unknown, padrao: Prioridade = 'media'): Prioridade {
  const texto = slug(String(v ?? ''));
  if (!texto) return padrao;
  const apelidos: Record<string, Prioridade> = {
    urgent: 'urgente', critica: 'urgente', critical: 'urgente', highest: 'urgente',
    high: 'alta', medium: 'media', normal: 'media', low: 'baixa', lowest: 'baixa',
  };
  const p = apelidos[texto] ?? (texto as Prioridade);
  return PRIORIDADES.includes(p) ? p : padrao;
}

/** Tempo para as imagens do pedido chegarem e para quem criou o card desistir, antes de ele começar sozinho. */
export const ESPERA_PARA_COMECAR_MS = 60_000;

export function criarCard(
  dados: { titulo: unknown; descricao?: unknown; projetoId: string; prioridade?: unknown; externoId?: string; autor?: string; rotina?: Card['rotina'] },
  origem: Card['origem'],
  tipo: Card['tipo'] = 'tarefa',
): Card {
  const titulo = textoLimpo(dados.titulo, 200).replace(/\s+/g, ' ');
  if (!titulo) throw new ErroDaEquipe(400, 'dê um título ao card');
  const projeto = obterProjeto(dados.projetoId);
  const agora = new Date().toISOString();
  const card: Card = {
    id: crypto.randomUUID(),
    numero: proximoNumero++,
    tipo,
    titulo,
    descricao: textoLimpo(dados.descricao, 50_000),
    projetoId: projeto.id,
    prioridade: lerPrioridade(dados.prioridade),
    coluna: 'backlog',
    estado: 'parado',
    ordem: Date.now(),
    origem,
    ...(dados.externoId ? { externoId: dados.externoId } : {}),
    ...(dados.rotina ? { rotina: dados.rotina } : {}),
    // Só card novo começa sozinho: o Backlog antigo ninguém põe para andar de uma vez.
    ...(tipo === 'tarefa' && projeto.autonomia ? { iniciarEm: new Date(Date.now() + ESPERA_PARA_COMECAR_MS).toISOString() } : {}),
    criadoEm: agora,
    atualizadoEm: agora,
    rodada: 1,
    subtarefas: [],
    retomadas: {},
    comentarios: [],
    execucoes: [],
  };
  cards.set(card.id, card);
  void gravar(path.join(RAIZ, 'estado.json'), () => JSON.stringify({ proximoNumero }));
  salvarCard(card, { evento: 'card.criado', dados: { origem, autor: dados.autor ?? null } });
  return card;
}

export function editarCard(card: Card, dados: Record<string, unknown>): void {
  const mudou: Record<string, unknown> = {};
  if (dados.titulo !== undefined) {
    const titulo = textoLimpo(dados.titulo, 200).replace(/\s+/g, ' ');
    if (!titulo) throw new ErroDaEquipe(400, 'o título não pode ficar vazio');
    if (titulo !== card.titulo) mudou.titulo = { de: card.titulo, para: titulo };
    card.titulo = titulo;
  }
  if (dados.descricao !== undefined) {
    const descricao = textoLimpo(dados.descricao, 50_000);
    if (descricao !== card.descricao) mudou.descricao = { para: descricao };
    card.descricao = descricao;
  }
  if (dados.prioridade !== undefined) {
    const prioridade = lerPrioridade(dados.prioridade, card.prioridade);
    if (prioridade !== card.prioridade) mudou.prioridade = { de: card.prioridade, para: prioridade };
    card.prioridade = prioridade;
  }
  if (dados.projetoId !== undefined && dados.projetoId !== card.projetoId) {
    if (card.missao || card.execucoes.length) throw new ErroDaEquipe(409, 'a equipe já começou este card: não dá para trocar o projeto');
    const novo = obterProjeto(String(dados.projetoId));
    mudou.projeto = { de: card.projetoId, para: novo.id };
    card.projetoId = novo.id;
  }
  if (Object.keys(mudou).length) salvarCard(card, { evento: 'card.editado', dados: mudou });
}

export function apagarCard(card: Card): void {
  cards.delete(card.id);
  apagarArquivo(path.join(pasta('cards'), `${card.id}.json`));
  apagarArquivo(path.join(pasta('prints'), card.id));
  for (const e of card.execucoes) apagarArquivo(arquivoDaExecucao(e.id));
  anunciar({ evento: 'card.apagado', dados: {} }, card);
}

/** Perguntas da equipe que ninguém respondeu ainda. */
export const perguntasAbertas = (card: Card) => card.comentarios.filter((c) => c.tipo === 'pergunta' && c.aberta);

export function comentar(
  card: Card,
  c: { autor: string; papel?: Papel; tipo: Comentario['tipo']; texto: string; prints?: Print[]; seguiuCom?: string; chave?: string; opcoes?: string[]; para?: Comentario['para'] },
  ...outras: Mudanca[]
): Comentario {
  const comentario: Comentario = {
    id: crypto.randomUUID(),
    em: new Date().toISOString(),
    autor: c.autor,
    ...(c.papel ? { papel: c.papel } : {}),
    tipo: c.tipo,
    texto: mascarar(card.projetoId, c.texto).slice(0, 20_000),
    ...(c.prints?.length ? { prints: c.prints } : {}),
    ...(c.tipo === 'pergunta' ? { aberta: true } : {}),
    ...(c.seguiuCom ? { seguiuCom: mascarar(card.projetoId, c.seguiuCom).slice(0, 4_000) } : {}),
    ...(c.chave ? { chave: c.chave } : {}),
    ...(c.tipo === 'pergunta' && c.opcoes?.length ? { opcoes: c.opcoes.map((o) => mascarar(card.projetoId, o).slice(0, 300)).slice(0, 5) } : {}),
    ...(c.tipo === 'pergunta' && c.para === 'solicitante' ? { para: 'solicitante' as const } : {}),
  };
  card.comentarios.push(comentario);
  salvarCard(card, { evento: 'card.comentario', dados: { comentario } }, ...outras);
  return comentario;
}

// ---------------------------------------------------------------------------
// Prints
// ---------------------------------------------------------------------------

const MAX_PRINT = 12 * 1024 * 1024;

export function tipoDaImagem(b: Buffer): 'png' | 'jpg' | 'webp' | 'gif' | undefined {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.length > 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'gif';
  return undefined;
}

export async function guardarPrint(card: Card, conteudo: Buffer, legenda: string): Promise<Print> {
  if (conteudo.length > MAX_PRINT) throw new ErroDaEquipe(413, 'a imagem passa de 12 MB');
  const ext = tipoDaImagem(conteudo);
  if (!ext) throw new ErroDaEquipe(400, 'o arquivo não é uma imagem PNG, JPEG, WebP ou GIF');
  const arquivo = `${crypto.randomUUID()}.${ext}`;
  await fs.mkdir(path.join(pasta('prints'), card.id), { recursive: true });
  await fs.writeFile(path.join(pasta('prints'), card.id, arquivo), conteudo);
  return { arquivo, legenda: mascarar(card.projetoId, legenda.trim()).slice(0, 300) };
}

/** Caminho no disco, só para nome gerado por guardarPrint. */
export function caminhoDoPrint(cardId: string, arquivo: string): string | undefined {
  if (!/^[a-f0-9-]{36}$/.test(cardId) || !/^[a-f0-9-]{36}\.(png|jpg|webp|gif)$/.test(arquivo)) return undefined;
  return path.join(pasta('prints'), cardId, arquivo);
}

// ---------------------------------------------------------------------------
// Log de cada execução (o "ao vivo" do card)
// ---------------------------------------------------------------------------

export interface EventoDaExecucao {
  em: string;
  tipo: 'texto' | 'ferramenta' | 'erro' | 'aviso';
  nome?: string;
  /** O que o comando faz, nas palavras do agente. */
  resumo?: string;
  texto: string;
}

export function arquivoDaExecucao(id: string): string {
  return path.join(pasta('execucoes'), `${id}.jsonl`);
}

export async function anotarNaExecucao(id: string, evento: EventoDaExecucao): Promise<void> {
  await fs.mkdir(pasta('execucoes'), { recursive: true });
  await fs.appendFile(arquivoDaExecucao(id), `${JSON.stringify(evento)}\n`);
}

export async function lerExecucao(id: string, max = 600): Promise<EventoDaExecucao[]> {
  try {
    const linhas = (await fs.readFile(arquivoDaExecucao(id), 'utf8')).split('\n').filter(Boolean);
    return linhas.slice(-max).flatMap((l) => {
      try {
        return [JSON.parse(l) as EventoDaExecucao];
      } catch {
        return []; // linha cortada por uma queda
      }
    });
  } catch {
    return [];
  }
}
