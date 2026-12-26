// =============================================================================
// Git da equipe. Cada projeto tem um clone base por repositório, e cada card
// trabalha em worktrees próprias, na branch dele: dois cards nunca mexem nos
// mesmos arquivos.
//
//   <workspace>/projetos/<projeto>/base/<repo>          clone
//   <workspace>/projetos/<projeto>/<projeto>-<nº>/<repo>  worktree do card
//
// O nome da pasta do card é o nome da sala dele no escritório.
// =============================================================================

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ambienteDoProjeto, config } from '../config.js';
import { comLimites } from '../limites.js';
import { slug } from './loja.js';
import { ErroDaEquipe, type Card, type Entrega, type Projeto, type Repo, type RepoEntregue } from './tipos.js';

const executar = promisify(execFile);

export const pastaDoProjeto = (p: Pick<Projeto, 'id'>) => path.join(config.workspaceDir, 'projetos', p.id);
export const pastaBase = (p: Pick<Projeto, 'id'>, r: Pick<Repo, 'nome'>) => path.join(pastaDoProjeto(p), 'base', r.nome);
export const pastaDoCard = (p: Pick<Projeto, 'id'>, card: Pick<Card, 'numero'>) =>
  path.join(pastaDoProjeto(p), `${p.id}-${card.numero}`);

export function branchDoCard(card: Pick<Card, 'numero' | 'titulo'>): string {
  return `os-devs/${card.numero}-${slug(card.titulo, 40) || 'card'}`;
}

const temBranch = (base: string, branch: string) =>
  git(base, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).then(() => true, () => false);

/** A branch do card. Quem começou antes da troca de nome do sistema continua na dele (habblaud/…), com o trabalho que já fez. */
async function branchEmUso(projeto: Projeto, card: Card): Promise<string> {
  if (card.entrega?.branch) return card.entrega.branch;
  const nova = branchDoCard(card);
  const antiga = nova.replace(/^os-devs\//, 'habblaud/');
  for (const repo of projeto.repos) if (await temBranch(pastaBase(projeto, repo), antiga)) return antiga;
  return nova;
}

/** Comandos no mesmo clone base disputam travas do git: um por vez em cada projeto. */
const filas = new Map<string, Promise<unknown>>();
function emFila<T>(chave: string, fn: () => Promise<T>): Promise<T> {
  const proxima = (filas.get(chave) ?? Promise.resolve()).then(fn, fn);
  const fim = proxima.catch(() => undefined);
  filas.set(chave, fim);
  void fim.then(() => {
    if (filas.get(chave) === fim) filas.delete(chave);
  });
  return proxima;
}

/** Guarda a saída inteira: quem conserta a recusa de um push precisa dela, não só do fim. */
class ErroDoComando extends ErroDaEquipe {
  constructor(status: number, mensagem: string, readonly saida: string) {
    super(status, mensagem);
  }
}

interface Opcoes {
  limiteMs?: number;
  /** Roda código do repositório (testes das travas): usa a parcela de processador dos agentes. */
  pesado?: boolean;
  signal?: AbortSignal;
}

async function rodar(cmd: 'git' | 'gh' | 'npm', args: string[], cwd: string, { limiteMs = 120_000, pesado = false, signal }: Opcoes = {}): Promise<string> {
  const env = { ...ambienteDoProjeto(), GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GIT_SSH_COMMAND: 'ssh -oBatchMode=yes' };
  const [comando, argumentos] = pesado ? comLimites(cmd, args, { cede: true }) : [cmd, args];
  try {
    const { stdout } = await executar(comando, argumentos, { cwd, env: env as NodeJS.ProcessEnv, timeout: limiteMs, maxBuffer: 32 * 1024 * 1024, signal });
    return stdout.trim();
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string; killed?: boolean };
    const saida = [e.stdout, e.stderr].map((x) => x?.trim()).filter(Boolean).join('\n') || e.message;
    if (e.killed && !signal?.aborted) throw new ErroDoComando(504, `${cmd} ${args[0]} passou de ${limiteMs / 1000} s`, saida);
    throw new ErroDoComando(502, explicar(e.stderr?.trim() || e.message), saida);
  }
}

const git = (cwd: string, ...args: string[]) => rodar('git', args, cwd);
const deuCerto = (cwd: string, ...args: string[]) => git(cwd, ...args).then(() => true, () => false);

const SEM_ACESSO = /could not read Username|Authentication failed|Permission denied \(publickey\)|Repository not found|terminal prompts disabled/i;

function explicar(erro: string): string {
  if (SEM_ACESSO.test(erro)) {
    return `sem acesso ao repositório: confira o link e entre no GitHub com uma conta que tenha acesso (no Terminal: gh auth login e gh auth setup-git, ou a variável GH_TOKEN). Detalhe: ${erro.slice(-300)}`;
  }
  return erro.slice(-600);
}

/**
 * O repositório não aceitou o trabalho, e quem resolve são os devs: uma trava do
 * push (changelog, testes) ou conflito com o que entrou na branch principal.
 */
export class RecusaDoRepositorio extends ErroDaEquipe {
  constructor(readonly repo: string, readonly tipo: 'travas' | 'conflito', readonly alvo: string, readonly detalhe: string) {
    super(409, tipo === 'travas' ? `as travas do repositório ${repo} recusaram o push` : `o trabalho conflita com o que entrou na ${alvo} de ${repo}`);
  }
}

/** Tudo o que barrou a publicação, de uma vez: consertar um repositório por volta custaria um teste inteiro em cada. */
export class PublicacaoRecusada extends ErroDaEquipe {
  constructor(readonly recusas: RecusaDoRepositorio[]) {
    super(409, recusas.map((r) => r.message).join('; '));
  }
}

/** Faz em todos, juntando as recusas. Outro erro para na hora. */
async function emCada<T>(itens: T[], fazer: (item: T) => Promise<void>): Promise<void> {
  const recusas: RecusaDoRepositorio[] = [];
  for (const item of itens) {
    try {
      await fazer(item);
    } catch (err) {
      if (!(err instanceof RecusaDoRepositorio)) throw err;
      recusas.push(err);
    }
  }
  if (recusas.length) throw new PublicacaoRecusada(recusas);
}

/** Alguém publicou entre a nossa leitura e o nosso push. */
class AlvoAndou extends ErroDaEquipe {}

/** As travas do push rodam os testes do projeto. */
const LIMITE_DO_PUSH_MS = 20 * 60_000;

async function empurrar(arvore: string, repo: string, alvo: string, args: string[], signal?: AbortSignal): Promise<void> {
  try {
    await rodar('git', ['push', ...args], arvore, { limiteMs: LIMITE_DO_PUSH_MS, pesado: true, signal });
  } catch (err) {
    const { saida } = err as ErroDoComando;
    if (signal?.aborted || !/failed to push some refs/.test(saida)) throw err;
    // O git marca com "! [...]" a branch que o GitHub não aceitou. Sem essa linha, quem barrou foi o hook, aqui mesmo.
    if (/^ ! \[remote rejected\]/m.test(saida)) throw new ErroDaEquipe(409, `o GitHub não deixa publicar direto na ${alvo} de ${repo}: ${saida.slice(-400)}`);
    if (/^ ! \[rejected\]/m.test(saida)) throw new AlvoAndou(409, `a branch mudou no GitHub enquanto eu publicava ${repo}`);
    throw new RecusaDoRepositorio(repo, 'travas', alvo, saida.slice(-6_000));
  }
}

async function branchPadrao(base: string, repo: Repo): Promise<string> {
  if (repo.branch) return repo.branch;
  try {
    return (await git(base, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')).replace(/^origin\//, '');
  } catch {
    await git(base, 'remote', 'set-head', 'origin', '--auto');
    return (await git(base, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')).replace(/^origin\//, '');
  }
}

/** Clona o que falta e atualiza o resto. */
export function atualizarBases(projeto: Projeto): Promise<void> {
  return emFila(projeto.id, async () => {
    for (const repo of projeto.repos) {
      const base = pastaBase(projeto, repo);
      if (existsSync(path.join(base, '.git'))) {
        // O link pode ter mudado no cadastro.
        if ((await git(base, 'remote', 'get-url', 'origin')) !== repo.url) await git(base, 'remote', 'set-url', 'origin', repo.url);
        await rodar('git', ['fetch', '--prune', 'origin'], base, { limiteMs: 10 * 60_000 });
      } else {
        await fs.mkdir(path.dirname(base), { recursive: true });
        await fs.rm(base, { recursive: true, force: true }); // clone que parou no meio
        await rodar('git', ['clone', '--', repo.url, base], path.dirname(base), { limiteMs: 20 * 60_000 });
      }
    }
  });
}

/** Deixa os arquivos do clone base iguais aos do GitHub (quem lê direto dele é a tela Cérebro). */
export function atualizarBase(projeto: Projeto, repo: Repo): Promise<void> {
  return emFila(projeto.id, async () => {
    const base = pastaBase(projeto, repo);
    await git(base, 'fetch', '--prune', 'origin');
    await git(base, 'merge', '--ff-only', `origin/${await branchPadrao(base, repo)}`);
  });
}

/** Cria (ou reaproveita) a pasta do card, com cada repositório na branch dele. */
export function prepararPasta(projeto: Projeto, card: Card): Promise<string> {
  const destino = pastaDoCard(projeto, card);
  return emFila(projeto.id, async () => {
    await fs.mkdir(destino, { recursive: true });
    const branch = await branchEmUso(projeto, card);
    for (const repo of projeto.repos) {
      const arvore = path.join(destino, repo.nome);
      if (existsSync(path.join(arvore, '.git'))) continue;
      const base = pastaBase(projeto, repo);
      await git(base, 'worktree', 'prune');
      if (await temBranch(base, branch)) await git(base, 'worktree', 'add', arvore, branch);
      else await git(base, 'worktree', 'add', '--no-track', '-b', branch, arvore, `origin/${await branchPadrao(base, repo)}`);
    }
    return destino;
  });
}

/** O que ficou sem commit em cada repositório do card (vazio = limpo). */
export async function pendencias(projeto: Projeto, card: Card): Promise<string[]> {
  const saida: string[] = [];
  for (const repo of projeto.repos) {
    const arvore = path.join(pastaDoCard(projeto, card), repo.nome);
    if (!existsSync(arvore)) continue;
    const status = await git(arvore, 'status', '--porcelain');
    if (status) saida.push(`${repo.nome}:\n${status.split('\n').slice(0, 20).join('\n')}`);
  }
  return saida;
}

/** O que o card mudou em cada repositório, contra a branch principal. */
async function diferenca(projeto: Projeto, card: Card, ...opcoes: string[]): Promise<Array<{ repo: string; linhas: string[] }>> {
  const saida: Array<{ repo: string; linhas: string[] }> = [];
  for (const repo of projeto.repos) {
    const arvore = path.join(pastaDoCard(projeto, card), repo.nome);
    if (!existsSync(arvore)) continue;
    const alvo = await branchPadrao(pastaBase(projeto, repo), repo);
    const texto = await git(arvore, '-c', 'core.quotePath=false', 'diff', ...opcoes, `origin/${alvo}...HEAD`);
    saida.push({ repo: repo.nome, linhas: texto.split('\n').filter(Boolean) });
  }
  return saida;
}

const IMAGEM = /\.(png|jpe?g|webp|gif)$/i;
const PASTA_DE_TEXTO = /(^|\/)(docs?|documentacao|cerebro|changelogs?|evidencias?|prints?|screenshots?)\//i;
const NOME_DE_PRINT = /(print|screen-?shot|captura|evidencia)/i;

/** Imagens que o card criou e que parecem print de teste, e não parte do produto. */
export async function imagensNovas(projeto: Projeto, card: Card): Promise<string[]> {
  const novas = await diferenca(projeto, card, '--name-only', '--diff-filter=A');
  return novas.flatMap(({ repo, linhas }) => linhas.filter((l) => IMAGEM.test(l) && (PASTA_DE_TEXTO.test(l) || NOME_DE_PRINT.test(path.posix.basename(l)))).map((l) => `${repo}/${l}`));
}

/** Arquivos e linhas que o card mudou, para saber se é pequeno o bastante para publicar sozinho. */
export async function tamanhoDaMudanca(projeto: Projeto, card: Card): Promise<{ arquivos: string[]; linhas: number }> {
  const arquivos: string[] = [];
  let linhas = 0;
  for (const d of await diferenca(projeto, card, '--numstat', '--no-renames')) {
    for (const l of d.linhas) {
      const [mais, menos, ...nome] = l.split('\t');
      arquivos.push(`${d.repo}/${nome.join('\t')}`);
      // Arquivo binário vem com "-": não dá para saber o tamanho, então conta como grande.
      linhas += mais === '-' ? 1_000 : Number(mais) + Number(menos);
    }
  }
  return { arquivos, linhas };
}

const noGitHub = (repo: Repo) => repo.url.startsWith('https://github.com/') || repo.url.startsWith('git@github.com:');

/**
 * Publica a branch do card e abre (ou atualiza) um PR por repositório com mudança.
 * `recusas`: o que as travas dos repositórios barraram, para os devs resolverem.
 */
export async function publicar(projeto: Projeto, card: Card, corpoDoPr: string): Promise<{ entrega: Entrega; recusas: RecusaDoRepositorio[] }> {
  const entrega: Entrega = { branch: card.entrega?.branch ?? branchDoCard(card), repos: [], em: new Date().toISOString() };
  const recusas: RecusaDoRepositorio[] = [];
  for (const repo of projeto.repos) {
    const arvore = path.join(pastaDoCard(projeto, card), repo.nome);
    if (!existsSync(arvore)) continue;
    const anterior = card.entrega?.repos.find((r) => r.nome === repo.nome);
    const item: RepoEntregue = { nome: repo.nome, commits: 0, publicado: false };
    try {
      const alvo = await branchPadrao(pastaBase(projeto, repo), repo);
      item.alvo = alvo;
      entrega.branch = await git(arvore, 'rev-parse', '--abbrev-ref', 'HEAD');
      await buscarDoGitHub(projeto, arvore);
      item.commits = await faltaEntrar(arvore, alvo);
      if (!item.commits) {
        // Já entrou: numa aprovação anterior ou porque alguém publicou por fora.
        if (anterior?.commits) entrega.repos.push({ ...anterior, alvo, principal: anterior.principal ?? (await git(arvore, 'rev-parse', `origin/${alvo}`)) });
        continue;
      }
      entrega.repos.push(item);
      const sha = await git(arvore, 'rev-parse', 'HEAD');
      // Depois de um conflito resolvido, a branch foi reescrita. Só passa por cima do que o próprio sistema publicou.
      const reescreve = anterior?.sha ? [`--force-with-lease=refs/heads/${entrega.branch}:${anterior.sha}`] : [];
      await empurrar(arvore, repo.nome, alvo, [...reescreve, '--set-upstream', 'origin', `HEAD:refs/heads/${entrega.branch}`]);
      Object.assign(item, { publicado: true, sha });
      if (noGitHub(repo)) item.pr = await abrirPr(arvore, alvo, entrega.branch, `#${card.numero} ${card.titulo}`, corpoDoPr);
    } catch (err) {
      if (err instanceof RecusaDoRepositorio) recusas.push(err);
      item.aviso = (err as Error).message;
      if (!entrega.repos.includes(item)) entrega.repos.push(item);
    }
  }
  // Vem publicação nova: o que já estava no ar funcionava, e não se desfaz junto.
  if (aPublicar({ entrega }).length) for (const r of entrega.repos) if (r.principal) r.antiga = true;
  return { entrega, recusas };
}

/** O que a equipe terminou e ainda não está na branch principal. */
export const aPublicar = (card: Pick<Card, 'entrega'>): RepoEntregue[] => (card.entrega?.repos ?? []).filter((r) => r.commits > 0 && !r.principal);

const MAX_TENTATIVAS = 3;

/**
 * A pessoa aprovou: o trabalho entra na branch principal de cada repositório, por
 * cima do que já está lá e passando pelas travas dele, como se um dev desse o push.
 * Dá para chamar de novo: o que já entrou não entra duas vezes. `guardar` põe o card
 * no disco antes de cada push, para um reinício não perder o que entrou.
 */
export function levarParaPrincipal(projeto: Projeto, card: Card, signal: AbortSignal, guardar: () => Promise<void> = async () => undefined): Promise<void> {
  return emFila(`principal:${projeto.id}`, async () => {
    await prepararPasta(projeto, card);
    for (let tentativa = 1; ; tentativa++) {
      const prontos: Array<{ arvore: string; item: RepoEntregue; alvo: string }> = [];
      await emCada(aPublicar(card), async (item) => {
        const repo = projeto.repos.find((r) => r.nome === item.nome);
        if (!repo) throw new ErroDaEquipe(409, `o repositório ${item.nome} saiu do projeto: publique a branch ${card.entrega?.branch} por fora`);
        const arvore = path.join(pastaDoCard(projeto, card), repo.nome);
        const alvo = await branchPadrao(pastaBase(projeto, repo), repo);
        item.alvo = alvo;
        await alinhar(projeto, arvore, alvo, card.entrega!.branch, item);
        if (item.principal) return;
        await instalarDependencias(arvore, signal);
        prontos.push({ arvore, item, alvo });
      });
      const destino = (p: (typeof prontos)[number]) => ['origin', `HEAD:refs/heads/${p.alvo}`];
      try {
        // O primeiro só entra depois que as travas dos outros passarem: meia tarefa no ar é pior do que nenhuma.
        const ensaiar = (p: (typeof prontos)[number]) => empurrar(p.arvore, p.item.nome, p.alvo, ['--dry-run', ...destino(p)], signal);
        await emCada(prontos.slice(1), ensaiar).catch(async (err: Error) => {
          // Já vai voltar para os devs: aproveita e confere o primeiro também.
          if (err instanceof PublicacaoRecusada) await emCada(prontos.slice(0, 1), ensaiar).catch((e: Error) => e instanceof PublicacaoRecusada && err.recusas.unshift(...e.recusas));
          throw err;
        });
        for (const p of prontos) {
          const sha = await git(p.arvore, 'rev-parse', 'HEAD');
          const antes = await git(p.arvore, 'rev-parse', `origin/${p.alvo}`);
          p.item.enviando = { sha, antes };
          await guardar();
          await empurrar(p.arvore, p.item.nome, p.alvo, destino(p), signal);
          p.item.principal = sha;
          p.item.antes = antes;
          delete p.item.enviando;
          delete p.item.aviso;
          // Com os mesmos commits, o GitHub marca o pull request como aceito sozinho.
          const noPr = await git(p.arvore, 'rev-parse', `refs/remotes/origin/${card.entrega!.branch}`).catch(() => '');
          if (p.item.pr && noPr !== sha) {
            await rodar('gh', ['pr', 'close', p.item.pr, '--comment', `Publicado na ${p.alvo} em ${sha.slice(0, 9)}, por cima do que tinha entrado nela.`], p.arvore).catch((err: Error) =>
              console.warn(`[equipe] ${p.item.pr} continua aberto: ${err.message}`),
            );
          }
        }
        return;
      } catch (err) {
        if (!(err instanceof AlvoAndou) || tentativa >= MAX_TENTATIVAS) throw err;
      }
    }
  });
}

const buscarDoGitHub = (projeto: Projeto, arvore: string) => emFila(projeto.id, () => rodar('git', ['fetch', 'origin'], arvore, { limiteMs: 10 * 60_000 }));

/** Quantos commits do card ainda não estão na branch principal, contando como iguais os que entraram por cima de outra base. */
const faltaEntrar = async (arvore: string, alvo: string) => (await git(arvore, 'cherry', `origin/${alvo}`, 'HEAD')).split('\n').filter((l) => l.startsWith('+')).length;

/** Põe os commits do card em cima do que está hoje na branch principal. Se já estão lá, marca `principal`. */
async function alinhar(projeto: Projeto, arvore: string, alvo: string, branch: string, item: RepoEntregue): Promise<void> {
  await buscarDoGitHub(projeto, arvore);
  if (item.enviando) {
    // O servidor caiu entre o push e a anotação.
    const { sha, antes } = item.enviando;
    delete item.enviando;
    if (await deuCerto(arvore, 'merge-base', '--is-ancestor', sha, `origin/${alvo}`)) {
      Object.assign(item, { principal: sha, antes });
      return;
    }
  }
  if (!(await faltaEntrar(arvore, alvo))) {
    item.principal = await git(arvore, 'rev-parse', `origin/${alvo}`);
    return;
  }
  if (item.pr) {
    // Aceitaram o pull request no site.
    const aceito = await rodar('gh', ['pr', 'view', item.pr, '--json', 'mergeCommit', '--jq', '.mergeCommit.oid // ""'], arvore).catch(() => '');
    if (aceito) {
      item.principal = aceito;
      return;
    }
  }
  const remota = `refs/remotes/origin/${branch}`;
  if ((await deuCerto(arvore, 'rev-parse', '--verify', '--quiet', remota)) && (await git(arvore, 'rev-parse', remota)) !== item.sha && !(await deuCerto(arvore, 'merge-base', '--is-ancestor', remota, 'HEAD'))) {
    throw new ErroDaEquipe(409, `alguém mudou a branch ${branch} de ${item.nome} no GitHub. Para não perder essa mudança, aceite o pull request por lá e aprove de novo`);
  }
  if (!(await deuCerto(arvore, 'merge-base', '--is-ancestor', `origin/${alvo}`, 'HEAD'))) {
    try {
      await git(arvore, 'rebase', '--autostash', `origin/${alvo}`);
    } catch (err) {
      const arquivos = await git(arvore, 'diff', '--name-only', '--diff-filter=U').catch(() => '');
      await git(arvore, 'rebase', '--abort').catch(() => undefined);
      if (!arquivos) throw err;
      throw new RecusaDoRepositorio(item.nome, 'conflito', alvo, arquivos);
    }
  }
  if (!Number(await git(arvore, 'rev-list', '--count', `origin/${alvo}..HEAD`))) item.principal = await git(arvore, 'rev-parse', 'HEAD');
}

/** O que dá para desfazer: só o que o próprio sistema pôs na branch principal, na última publicação do card. */
export const daParaDesfazer = (card: Pick<Card, 'entrega'>): RepoEntregue[] => (card.entrega?.repos ?? []).filter((r) => r.principal && r.antes && !r.antiga);

/** Mudou o banco? Voltar o código não volta os dados, então quem decide é uma pessoa. */
export async function mexeuNoBanco(projeto: Projeto, card: Card): Promise<boolean> {
  for (const item of daParaDesfazer(card)) {
    const repo = projeto.repos.find((r) => r.nome === item.nome);
    if (!repo) continue;
    const arquivos = await git(pastaBase(projeto, repo), 'diff', '--name-only', item.antes!, item.principal!);
    if (/(^|\/)(migrations?|migracoes)\/|\.sql$|schema\.prisma$/im.test(arquivos)) return true;
  }
  return false;
}

/**
 * Tira o trabalho do card da branch principal com um commit que o desfaz (sem reescrever
 * a história), passando pelas travas do repositório. Na branch do card o trabalho
 * continua inteiro, para os devs consertarem e publicarem de novo. Dá para chamar de
 * novo depois de um reinício: `guardar` anota cada repositório que terminou.
 */
export function desfazerNaPrincipal(projeto: Projeto, card: Card, motivo: string, signal: AbortSignal, guardar: () => Promise<void> = async () => undefined): Promise<void> {
  return emFila(`principal:${projeto.id}`, async () => {
    await prepararPasta(projeto, card);
    const branch = card.entrega!.branch;
    // Do último publicado para o primeiro: quem usa sai antes de quem é usado.
    for (const item of daParaDesfazer(card).reverse()) {
      const repo = projeto.repos.find((r) => r.nome === item.nome);
      if (!repo) throw new ErroDaEquipe(409, `o repositório ${item.nome} saiu do projeto`);
      const arvore = path.join(pastaDoCard(projeto, card), repo.nome);
      const alvo = item.alvo ?? (await branchPadrao(pastaBase(projeto, repo), repo));
      const doCard = `${item.antes}..${item.principal}`;
      const marca = `Publicação desfeita: ${item.principal}`;
      const voltar = () => git(arvore, 'reset', '--hard', `origin/${alvo}`).catch(() => undefined);
      for (let tentativa = 1; ; tentativa++) {
        await buscarDoGitHub(projeto, arvore);
        if (!(await deuCerto(arvore, 'merge-base', '--is-ancestor', item.principal!, `origin/${alvo}`))) throw new ErroDaEquipe(409, `o trabalho deste card não está mais na ${alvo} de ${item.nome}`);
        await git(arvore, 'checkout', '-q', '-f', '-B', branch, `origin/${alvo}`);
        // Uma tentativa anterior já desfez, e o servidor caiu antes de anotar: desfazer de novo daria conflito.
        if (await git(arvore, 'log', '-1', '--format=%H', '--fixed-strings', `--grep=${marca}`, `${item.principal}..origin/${alvo}`)) break;
        try {
          await git(arvore, 'revert', '--no-commit', doCard);
        } catch (err) {
          await git(arvore, 'revert', '--abort').catch(() => undefined);
          await voltar();
          throw new ErroDaEquipe(409, `outra mudança veio depois, nos mesmos trechos de ${item.nome}, e não dá para desfazer sem alguém olhar (${(err as Error).message.slice(0, 200)})`);
        }
        // Sem diferença: alguém já tirou à mão.
        if (!(await deuCerto(arvore, 'diff', '--cached', '--quiet'))) {
          try {
            await git(arvore, 'commit', '-m', `Desfaz #${card.numero}: ${card.titulo}`, '-m', motivo.slice(0, 1_000), '-m', marca);
            await instalarDependencias(arvore, signal);
            await empurrar(arvore, item.nome, alvo, ['origin', `HEAD:refs/heads/${alvo}`], signal);
          } catch (err) {
            await voltar();
            if (err instanceof AlvoAndou && tentativa < MAX_TENTATIVAS) continue;
            throw err;
          }
        }
        break;
      }
      // O trabalho volta para a branch do card, em cima do que ficou na principal.
      await git(arvore, 'cherry-pick', '--no-commit', doCard);
      // Sem as travas do commit: é código que já passou por elas, e elas rodam de novo na próxima publicação.
      await git(arvore, '-c', 'core.hooksPath=/dev/null', 'commit', '-m', `Refaz #${card.numero}: ${card.titulo}`);
      delete item.principal;
      delete item.antes;
      delete item.pr;
      await guardar();
    }
  });
}

export interface SinaisDoGitHub {
  /** Conferências que falharam (testes, deploy). */
  ruins: string[];
  andando: number;
  total: number;
}

/** Os testes e o deploy que o GitHub mostra ao lado de um commit. Undefined: não é do GitHub, ou não deu para ler. */
export async function sinaisDoGitHub(projeto: Projeto, nome: string, sha: string): Promise<SinaisDoGitHub | undefined> {
  const repo = projeto.repos.find((r) => r.nome === nome);
  const dono = repo && noGitHub(repo) ? repo.url.replace(/^(https:\/\/github\.com\/|git@github\.com:)/, '').replace(/\.git$/, '') : undefined;
  if (!repo || !dono) return undefined;
  const base = pastaBase(projeto, repo);
  const ler = async (caminho: string, jq: string) => JSON.parse(await rodar('gh', ['api', `repos/${dono}/commits/${sha}/${caminho}`, '--jq', jq], base, { limiteMs: 30_000 })) as Array<[string, string]>;
  try {
    const testes = await ler('check-runs?per_page=100', '[.check_runs[] | [.name, (.conclusion // "andando")]]');
    const avisos = await ler('status?per_page=100', '[.statuses[] | [.context, .state]]');
    const todos = [...testes, ...avisos];
    return {
      ruins: [...new Set(todos.filter(([, s]) => ['failure', 'timed_out', 'startup_failure', 'error'].includes(s)).map(([n]) => n))],
      andando: todos.filter(([, s]) => ['andando', 'pending'].includes(s)).length,
      total: todos.length,
    };
  } catch (err) {
    console.warn(`[equipe] não li os testes de ${nome} no GitHub: ${(err as Error).message.slice(0, 200)}`);
    return undefined;
  }
}

export const temGitHub = (projeto: Projeto, nome: string) => projeto.repos.some((r) => r.nome === nome && noGitHub(r));

/** A pasta do card foi refeita (ele já tinha sido concluído): as travas precisam das dependências. O npm só grava esse arquivo no fim da instalação. */
async function instalarDependencias(arvore: string, signal: AbortSignal): Promise<void> {
  if (!existsSync(path.join(arvore, 'package-lock.json')) || existsSync(path.join(arvore, 'node_modules', '.package-lock.json'))) return;
  await rodar('npm', ['ci', '--no-audit', '--no-fund'], arvore, { limiteMs: 15 * 60_000, pesado: true, signal });
}

async function abrirPr(arvore: string, alvo: string, branch: string, titulo: string, corpo: string): Promise<string> {
  const aberto = await rodar('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url', '--jq', '.[0].url // ""'], arvore);
  if (aberto) return aberto;
  const arquivo = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'os-devs-pr-')), 'corpo.md');
  try {
    await fs.writeFile(arquivo, corpo);
    const saida = await rodar('gh', ['pr', 'create', '--base', alvo, '--head', branch, '--title', titulo.slice(0, 200), '--body-file', arquivo], arvore);
    return saida.split('\n').filter((l) => l.startsWith('http')).pop() ?? saida;
  } finally {
    await fs.rm(path.dirname(arquivo), { recursive: true, force: true });
  }
}

/** Tira as pastas do card. A branch e os commits continuam no clone base. */
export function limparPasta(projeto: Projeto, card: Card): Promise<void> {
  return emFila(projeto.id, async () => {
    for (const repo of projeto.repos) {
      const base = pastaBase(projeto, repo);
      const arvore = path.join(pastaDoCard(projeto, card), repo.nome);
      if (existsSync(base) && existsSync(arvore)) await git(base, 'worktree', 'remove', '--force', arvore).catch(() => undefined);
    }
    await fs.rm(pastaDoCard(projeto, card), { recursive: true, force: true });
  });
}

export function apagarPastaDoProjeto(projeto: Projeto): Promise<void> {
  return emFila(projeto.id, () => fs.rm(pastaDoProjeto(projeto), { recursive: true, force: true }));
}
