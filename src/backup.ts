// =============================================================================
// Cópia diária do que não dá para refazer: o kanban, os tickets, as conversas e o
// cérebro. Fica no mesmo volume, então protege de arquivo corrompido ou apagado por
// engano, e não da perda do volume: para isso existe o backup do Railway.
//
// Ficam de fora os logins e segredos (não se espalha credencial em mais um lugar) e
// o que é grande ou descartável: prints, anexos, registros de execução e clones.
// =============================================================================

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from './config.js';

const executar = promisify(execFile);
const GUARDAR = 7;
const NOME = /^os-devs-\d{4}-\d{2}-\d{2}\.tar\.gz$/;
const FORA = ['app/equipe/prints', 'app/equipe/execucoes', 'app/equipe/segredos', 'app/equipe/integracoes.json', 'app/anexos'];

export const pastaDosBackups = () => path.join(config.dataDir, 'backups');
const hoje = (agora: number) => new Date(agora).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** Faz a cópia do dia, se ainda não existe, e apaga as mais antigas. Devolve o arquivo criado. */
export async function fazerBackup(agora = Date.now()): Promise<string | undefined> {
  const pasta = pastaDosBackups();
  const destino = path.join(pasta, `os-devs-${hoje(agora)}.tar.gz`);
  await fs.mkdir(pasta, { recursive: true, mode: 0o700 });
  if (await fs.stat(destino).then(() => true, () => false)) return undefined;
  const relativo = (p: string) => path.relative(config.dataDir, p).split(path.sep).join('/');
  const origens = [];
  for (const p of [config.appDir, config.brainDir]) if (await fs.stat(p).then(() => true, () => false)) origens.push(relativo(p));
  // O cérebro pode estar fora do volume, por configuração: aí não é desta cópia.
  const dentro = origens.filter((p) => p && !p.startsWith('..'));
  if (!dentro.length) return undefined;
  // Nomes relativos à pasta de trabalho: o tar do Windows lê "C:" como nome de máquina.
  const parcial = `backups/${path.basename(destino)}.parcial`;
  try {
    await executar('tar', ['-czf', parcial, ...FORA.map((f) => `--exclude=${f}`), '--exclude=*.tmp', ...dentro], { cwd: config.dataDir, timeout: 10 * 60_000 }).catch((err: Error & { code?: number }) => {
      // 1: um arquivo mudou enquanto era lido. A cópia vale: os arquivos são trocados inteiros, nunca escritos pela metade.
      if (err.code !== 1) throw err;
    });
    await fs.chmod(path.join(config.dataDir, parcial), 0o600);
    await fs.rename(path.join(config.dataDir, parcial), destino);
  } finally {
    await fs.rm(path.join(config.dataDir, parcial), { force: true });
  }
  const antigos = (await fs.readdir(pasta)).filter((n) => NOME.test(n)).sort().slice(0, -GUARDAR);
  for (const n of antigos) await fs.rm(path.join(pasta, n), { force: true });
  return destino;
}

export function iniciarBackup(): void {
  const rodar = () =>
    void fazerBackup().then(
      (arquivo) => arquivo && console.log(`[backup] cópia do dia: ${arquivo}`),
      (err: Error) => console.error('[backup] falhou:', err.message.slice(0, 300)),
    );
  setTimeout(rodar, 2 * 60_000).unref();
  setInterval(rodar, 60 * 60_000).unref();
}
