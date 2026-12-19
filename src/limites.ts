// =============================================================================
// O servidor divide uma máquina só entre o chat, o HofOS e a equipe. Aqui ficam
// os freios para muita coisa andar junto sem derrubar o resto:
//
// - cada processo pesado enxerga poucos processadores. Codex, jest, vitest e afins
//   abrem uma thread por processador que veem: com os 48 daqui, um Codex passa de
//   50, e o container aceita 1000 no total;
// - a equipe cede a vez no processador e, se a memória acabar, é dela que o
//   sistema tira, nunca do servidor;
// - antes de começar mais um agente, confere se há folga de memória e de processos.
// =============================================================================

import { existsSync, readFileSync } from 'node:fs';

const PROCESSADORES_POR_PROCESSO = 6;
/** Acima disto da memória ou dos processos do container, ninguém novo começa. */
const CHEIO = 0.75;
/** O que um agente recém-começado ainda vai ocupar (instalar, subir banco, compilar). */
const RESERVA = { memoria: 2.5 * 1024 ** 3, processos: 60 };

/** "0-3,8,10-11" → [0,1,2,3,8,10,11] */
export function lerProcessadores(lista: string): number[] {
  return lista
    .trim()
    .split(',')
    .filter(Boolean)
    .flatMap((faixa) => {
      const [de, ate = de] = faixa.split('-').map(Number);
      return Number.isInteger(de) && Number.isInteger(ate) ? Array.from({ length: ate - de + 1 }, (_, i) => de + i) : [];
    });
}

const ler = (arquivo: string): string | undefined => {
  try {
    return readFileSync(arquivo, 'utf8');
  } catch {
    return undefined;
  }
};

const linux = process.platform === 'linux';
const temTaskset = linux && existsSync('/usr/bin/taskset');
const temPrioridade = linux && existsSync('/usr/bin/nice') && existsSync('/usr/bin/choom');
const processadores = lerProcessadores(/^Cpus_allowed_list:\s*(.+)$/m.exec(ler('/proc/self/status') ?? '')?.[1] ?? '');
let proxima = 0;

/** A próxima parcela de processadores, em rodízio. Undefined: a máquina já é pequena. */
export function parcela(todos = processadores, vez = proxima++): number[] | undefined {
  if (todos.length <= PROCESSADORES_POR_PROCESSO) return undefined;
  return Array.from({ length: PROCESSADORES_POR_PROCESSO }, (_, i) => todos[(vez * PROCESSADORES_POR_PROCESSO + i) % todos.length]);
}

/** O mesmo comando, com uma parcela dos processadores. `cede`: perde a vez para o servidor (os agentes da equipe). */
export function comLimites(comando: string, args: string[], { cede = false } = {}): [string, string[]] {
  const cpus = temTaskset ? parcela() : undefined;
  const partes = [
    ...(cpus ? ['/usr/bin/taskset', '-c', cpus.join(',')] : []),
    ...(cede && temPrioridade ? ['/usr/bin/nice', '-n', '5', '/usr/bin/choom', '-n', '500', '--'] : []),
    comando,
    ...args,
  ];
  return [partes[0], partes.slice(1)];
}

export interface Uso {
  usado: number;
  limite: number;
}

/** Uso do container (cgroup v2). Undefined: sem limite, ou fora de um container. */
function usoDoContainer(): { memoria?: Uso; processos?: Uso } {
  const numero = (nome: string) => {
    const n = Number(ler(`/sys/fs/cgroup/${nome}`)?.trim() || NaN);
    return Number.isFinite(n) ? n : undefined;
  };
  // Cache de arquivo o sistema devolve quando precisa: não conta como ocupada.
  const cache = Number(/^inactive_file (\d+)$/m.exec(ler('/sys/fs/cgroup/memory.stat') ?? '')?.[1] ?? 0);
  const uso = (atual: string, maximo: string, desconto = 0): Uso | undefined => {
    const usado = numero(atual);
    const limite = numero(maximo);
    return usado !== undefined && limite ? { usado: Math.max(0, usado - desconto), limite } : undefined;
  };
  return { memoria: uso('memory.current', 'memory.max', cache), processos: uso('pids.current', 'pids.max') };
}

/** Cabe mais um agente? `recentes`: os que começaram há pouco e ainda não ocuparam o que vão ocupar. */
export function cabeMaisUm(recentes: number, uso = usoDoContainer()): boolean {
  const cabe = (u: Uso | undefined, reserva: number) => !u || u.usado + (recentes + 1) * reserva <= u.limite * CHEIO;
  return cabe(uso.memoria, RESERVA.memoria) && cabe(uso.processos, RESERVA.processos);
}
