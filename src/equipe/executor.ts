// =============================================================================
// Roda um agente da equipe: uma sessão do Claude Code com o papel, as skills e
// as ferramentas dele. A sessão fica no disco, então aparece no escritório com
// o nome do agente e o card, e pode ser retomada depois de uma resposta ou de
// um deploy.
// =============================================================================

import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { query, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { registrarLimite } from '../agentes.js';
import { agentEnv, config } from '../config.js';
import { NEEDS_HUMAN_TOOLS, describeError, previewResult, summarizeTool } from '../runner.js';
import { servidorDoKanban, type Contexto } from './ferramentas.js';
import { anotarNaExecucao, mascarar, variaveisDoProjeto, type EventoDaExecucao } from './loja.js';
import { contextoDoProjeto } from './memoria.js';
import { instrucoesDoSistema, papeis, pluginsDoPapel } from './papeis.js';

export interface PedidoDeExecucao {
  id: string;
  ctx: Contexto;
  titulo: string;
  prompt: string;
  /** Sessão a retomar. */
  sessao?: string;
  abort: AbortController;
  aoAbrirSessao: (sessao: string) => void;
  aoVivo: (evento: EventoDaExecucao) => void;
}

export interface FimDaExecucao {
  ok: boolean;
  erro?: string;
  passos?: number;
}

/** Faixa de 20 portas de cada card, fora das do Habblaud. */
export const portaDoCard = (numero: number) => 20_000 + (numero % 600) * 20;

/**
 * Ambiente do agente: o do servidor, sem os segredos dele, sem o que faria o
 * projeto testado se confundir com o Habblaud (PORT, NODE_ENV…) e sem a chave do
 * GitHub (quem publica é o servidor, depois do Tester), mais as variáveis de teste.
 */
export function ambienteDoAgente(ctx: Contexto, tmp: string): Record<string, string | undefined> {
  const env = agentEnv();
  for (const k of ['PORT', 'NODE_ENV', 'APP_URL', 'DATA_DIR', 'ESCRITORIO_HOSTS', 'GH_TOKEN', 'GITHUB_TOKEN']) delete env[k];
  const porta = String(portaDoCard(ctx.card.numero));
  return {
    ...env,
    ...variaveisDoProjeto(ctx.projeto.id),
    PORT: porta,
    HABBLAUD_PORTA: porta,
    HABBLAUD_CARD: ctx.card.id,
    HABBLAUD_CARD_DIR: ctx.pasta,
    HABBLAUD_TMP: tmp,
    HABBLAUD_PRINTS: path.join(tmp, 'prints'),
  };
}

const MAX_COBRANCAS = 2;

const pastaTemporaria = (cardId: string) => path.join(os.tmpdir(), 'habblaud-equipe', cardId);

/** Prints de trabalho, banco de teste e afins do card. */
export async function limparTemporarios(cardId: string): Promise<void> {
  await fs.rm(pastaTemporaria(cardId), { recursive: true, force: true });
}

export async function executarAgenteDaEquipe(p: PedidoDeExecucao): Promise<FimDaExecucao> {
  const { ctx } = p;
  const papel = papeis.get(ctx.papel)!;
  const tmp = pastaTemporaria(ctx.card.id);
  await fs.mkdir(path.join(tmp, 'prints'), { recursive: true });

  const anotar = (e: Omit<EventoDaExecucao, 'em'>) => {
    const evento = { em: new Date().toISOString(), ...e, texto: mascarar(ctx.projeto.id, e.texto).slice(0, 4000) };
    p.aoVivo(evento);
    void anotarNaExecucao(p.id, evento).catch(() => undefined);
  };

  // Entrada em fluxo: mantém as ferramentas do kanban ligadas até o fim e deixa
  // cobrar a entrega na mesma sessão, se o agente encerrar sem entregar.
  const mensagens: string[] = [p.prompt];
  let acordar: () => void = () => undefined;
  let encerrado = false;
  const encerrar = () => {
    encerrado = true;
    acordar();
  };
  async function* entrada(): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      const texto = mensagens.shift();
      if (texto !== undefined) yield { type: 'user', message: { role: 'user', content: texto }, parent_tool_use_id: null };
      else if (encerrado) return;
      else await new Promise<void>((r) => (acordar = r));
    }
  }

  const options: Options = {
    cwd: ctx.pasta,
    model: papel.modelo,
    effort: papel.esforco,
    title: p.titulo,
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: instrucoesDoSistema(ctx.papel, ctx.projeto, await contextoDoProjeto(ctx.projeto)) },
    settingSources: ['user', 'project', 'local'],
    additionalDirectories: [config.brainDir, tmp],
    plugins: pluginsDoPapel(ctx.papel),
    mcpServers: { kanban: servidorDoKanban(ctx) },
    disallowedTools: [...NEEDS_HUMAN_TOOLS, ...(ctx.papel === 'orquestrador' ? ['Write', 'Edit', 'NotebookEdit'] : [])],
    abortController: p.abort,
    env: ambienteDoAgente(ctx, tmp),
    stderr: (d: string) => process.stderr.write(`[equipe ${ctx.autor}] ${d}`),
    ...(p.sessao ? { resume: p.sessao } : {}),
  };

  let cobrancas = 0;
  let passos = 0;
  let fim: FimDaExecucao = { ok: false, erro: 'o agente encerrou sem responder' };

  const tratar = (msg: SDKMessage): void => {
    if (msg.type === 'rate_limit_event') {
      registrarLimite(msg.rate_limit_info as unknown as Record<string, unknown>);
      return;
    }
    if (msg.type === 'system' && msg.subtype === 'init') {
      p.aoAbrirSessao(msg.session_id);
      return;
    }
    if (msg.type === 'assistant') {
      if (msg.error) anotar({ tipo: 'erro', texto: describeError(msg.error) });
      for (const bloco of msg.message.content as unknown as Array<Record<string, unknown>>) {
        if (bloco.type === 'text' && typeof bloco.text === 'string' && bloco.text.trim()) anotar({ tipo: 'texto', texto: bloco.text.trim() });
        else if (bloco.type === 'tool_use') {
          const descricao = (bloco.input as { description?: unknown } | undefined)?.description;
          anotar({
            tipo: 'ferramenta',
            nome: String(bloco.name).replace(/^mcp__kanban__/, ''),
            ...(bloco.name === 'Bash' && typeof descricao === 'string' && descricao ? { resumo: mascarar(ctx.projeto.id, descricao).slice(0, 200) } : {}),
            texto: summarizeTool(String(bloco.name), bloco.input),
          });
        }
      }
      return;
    }
    if (msg.type === 'user') {
      const conteudo = msg.message.content;
      if (!Array.isArray(conteudo)) return;
      for (const bloco of conteudo as unknown as Array<Record<string, unknown>>) {
        if (bloco.type === 'tool_result' && bloco.is_error === true) anotar({ tipo: 'erro', texto: previewResult(bloco.content).slice(0, 600) });
      }
      return;
    }
    if (msg.type === 'result') {
      passos += msg.num_turns;
      const ok = msg.subtype === 'success' && !msg.is_error;
      fim = { ok, passos, ...(ok ? {} : { erro: msg.subtype === 'success' ? msg.result : msg.errors?.join('\n') || msg.subtype }) };
      if (ok && !ctx.resultado && cobrancas < MAX_COBRANCAS) {
        cobrancas++;
        anotar({ tipo: 'aviso', texto: 'Encerrou sem entregar: pedi para concluir a etapa.' });
        mensagens.push('Você encerrou sem usar a ferramenta de entrega do seu papel, e sem ela a etapa conta como falha. Se terminou, entregue agora. Se não terminou, continue. Se falta uma resposta da pessoa, não espere: siga com a opção mais segura, diga qual foi e entregue.');
        acordar();
      } else encerrar();
    }
  };

  let estourou = false;
  const relogio = setTimeout(() => {
    estourou = true;
    p.abort.abort();
  }, config.equipeLimiteMs);
  try {
    for await (const msg of query({ prompt: entrada(), options })) tratar(msg);
  } catch (err) {
    if (!ctx.resultado) fim = { ok: false, passos, erro: (err as Error).message };
  } finally {
    encerrar();
    clearTimeout(relogio);
    await encerrarProcessosDoCard(ctx.card.id);
  }
  if (estourou && !ctx.resultado) return { ok: false, passos, erro: `passou do limite de ${config.equipeLimiteMs / 60_000} min` };
  if (fim.ok && !ctx.resultado) return { ok: false, passos, erro: 'o agente encerrou sem entregar a etapa' };
  return fim;
}

/**
 * Servidores que o agente deixou rodando (npm run dev, postgres…) levam a marca
 * HABBLAUD_CARD no ambiente. Duas subtarefas do mesmo card podem rodar juntas:
 * quem chama só limpa quando a última termina (ver cardEmUso).
 */
let cardEmUso: (cardId: string) => number = () => 1;
export function definirCardEmUso(f: (cardId: string) => number): void {
  cardEmUso = f;
}

async function encerrarProcessosDoCard(cardId: string): Promise<void> {
  if (process.platform !== 'linux' || cardEmUso(cardId) > 1) return;
  const marca = `HABBLAUD_CARD=${cardId}`;
  const achar = async (): Promise<number[]> => {
    const pids: number[] = [];
    for (const nome of await fs.readdir('/proc')) {
      const pid = Number(nome);
      if (!Number.isInteger(pid) || pid === process.pid) continue;
      try {
        if ((await fs.readFile(`/proc/${pid}/environ`, 'latin1')).split('\0').includes(marca)) pids.push(pid);
      } catch {
        // processo de outro usuário ou que já saiu
      }
    }
    return pids;
  };
  const sinalizar = (pids: number[], sinal: NodeJS.Signals) => {
    for (const pid of pids) {
      try {
        process.kill(pid, sinal);
      } catch {
        // já saiu
      }
    }
  };
  const pids = await achar();
  if (!pids.length) return;
  sinalizar(pids, 'SIGTERM');
  await new Promise((r) => setTimeout(r, 2_000));
  sinalizar(await achar(), 'SIGKILL');
}

/** O helper de print está instalado? (aviso na subida; sem ele o Tester não prova nada) */
export function printDisponivel(): boolean {
  try {
    execFileSync('habblaud-print', ['--help'], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}
