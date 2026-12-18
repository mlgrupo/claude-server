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
import { agentEnv, config } from '../config.js';
import { slug } from './loja.js';
import { ErroDaEquipe, type Card, type Entrega, type Projeto, type Repo } from './tipos.js';

const executar = promisify(execFile);

export const pastaDoProjeto = (p: Pick<Projeto, 'id'>) => path.join(config.workspaceDir, 'projetos', p.id);
const pastaBase = (p: Projeto, r: Repo) => path.join(pastaDoProjeto(p), 'base', r.nome);
export const pastaDoCard = (p: Pick<Projeto, 'id'>, card: Pick<Card, 'numero'>) =>
  path.join(pastaDoProjeto(p), `${p.id}-${card.numero}`);

export function branchDoCard(card: Pick<Card, 'numero' | 'titulo'>): string {
  return `habblaud/${card.numero}-${slug(card.titulo, 40) || 'card'}`;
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

async function rodar(cmd: 'git' | 'gh', args: string[], cwd: string, limiteMs = 120_000): Promise<string> {
  const env = { ...agentEnv(), GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GIT_SSH_COMMAND: 'ssh -oBatchMode=yes' };
  try {
    const { stdout } = await executar(cmd, args, { cwd, env: env as NodeJS.ProcessEnv, timeout: limiteMs, maxBuffer: 32 * 1024 * 1024 });
    return stdout.trim();
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string; killed?: boolean };
    if (e.killed) throw new ErroDaEquipe(504, `${cmd} ${args[0]} passou de ${limiteMs / 1000} s`);
    throw new ErroDaEquipe(502, explicar(e.stderr?.trim() || e.message));
  }
}

const git = (cwd: string, ...args: string[]) => rodar('git', args, cwd);

function explicar(erro: string): string {
  if (/could not read Username|Authentication failed|Permission denied \(publickey\)|Repository not found|terminal prompts disabled/i.test(erro)) {
    return `sem acesso ao repositório: confira o link e entre no GitHub com uma conta que tenha acesso (no Terminal: gh auth login e gh auth setup-git, ou a variável GH_TOKEN). Detalhe: ${erro.slice(-300)}`;
  }
  return erro.slice(-600);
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
        await rodar('git', ['fetch', '--prune', 'origin'], base, 10 * 60_000);
      } else {
        await fs.mkdir(path.dirname(base), { recursive: true });
        await fs.rm(base, { recursive: true, force: true }); // clone que parou no meio
        await rodar('git', ['clone', '--', repo.url, base], path.dirname(base), 20 * 60_000);
      }
    }
  });
}

/** Cria (ou reaproveita) a pasta do card, com cada repositório na branch dele. */
export function prepararPasta(projeto: Projeto, card: Card): Promise<string> {
  const destino = pastaDoCard(projeto, card);
  return emFila(projeto.id, async () => {
    await fs.mkdir(destino, { recursive: true });
    const branch = card.entrega?.branch ?? branchDoCard(card);
    for (const repo of projeto.repos) {
      const arvore = path.join(destino, repo.nome);
      if (existsSync(path.join(arvore, '.git'))) continue;
      const base = pastaBase(projeto, repo);
      await git(base, 'worktree', 'prune');
      const existe = await git(base, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).then(() => true, () => false);
      if (existe) await git(base, 'worktree', 'add', arvore, branch);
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

/** Publica a branch do card e abre (ou atualiza) um PR por repositório com mudança. */
export async function publicar(projeto: Projeto, card: Card, corpoDoPr: string): Promise<Entrega> {
  const entrega: Entrega = { branch: card.entrega?.branch ?? branchDoCard(card), repos: [], em: new Date().toISOString() };
  for (const repo of projeto.repos) {
    const arvore = path.join(pastaDoCard(projeto, card), repo.nome);
    if (!existsSync(arvore)) continue;
    const item: Entrega['repos'][number] = { nome: repo.nome, commits: 0, publicado: false };
    try {
      const alvo = await branchPadrao(pastaBase(projeto, repo), repo);
      entrega.branch = await git(arvore, 'rev-parse', '--abbrev-ref', 'HEAD');
      item.commits = Number(await git(arvore, 'rev-list', '--count', `origin/${alvo}..HEAD`));
      if (!item.commits) continue; // este repositório não mudou
      entrega.repos.push(item);
      await rodar('git', ['push', '--set-upstream', 'origin', `HEAD:refs/heads/${entrega.branch}`], arvore, 5 * 60_000);
      item.publicado = true;
      if (repo.url.startsWith('https://github.com/') || repo.url.startsWith('git@github.com:')) {
        item.pr = await abrirPr(arvore, alvo, entrega.branch, `#${card.numero} ${card.titulo}`, corpoDoPr);
      }
    } catch (err) {
      item.aviso = (err as Error).message;
      if (!entrega.repos.includes(item)) entrega.repos.push(item);
    }
  }
  return entrega;
}

async function abrirPr(arvore: string, alvo: string, branch: string, titulo: string, corpo: string): Promise<string> {
  const aberto = await rodar('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url', '--jq', '.[0].url // ""'], arvore);
  if (aberto) return aberto;
  const arquivo = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'habblaud-pr-')), 'corpo.md');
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
