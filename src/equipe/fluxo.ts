// =============================================================================
// O fluxo do kanban.
//
//   Backlog ──(você arrasta)──► Orquestrador ──► Desenvolvimento ──► Testes ──► Sua aprovação ──(você)──► Concluído
//                                    ▲                  ▲                │              │
//                                    │ ajuste pedido    └── reprovado ───┘              └─ o código entra na main
//
// Aprovou, publicou: o card só chega em Concluído depois que o código entrou na
// branch principal. Se uma trava do repositório barrar, ele volta para os devs.
//
// Publicou, confere: por alguns minutos o sistema olha se algo quebrou (vigia.ts). Se
// quebrou e o projeto tem endereço de saúde, desfaz sozinho e devolve aos devs.
//
// Num projeto com autonomia, card novo sai do Backlog sozinho e, no nível 2, o que é
// pequeno e de risco baixo é publicado sem esperar ninguém (autonomia.ts).
//
// Pergunta não para o card: a equipe diz com o que vai seguir e continua. A resposta
// entra na etapa que perguntou; se ela já passou, o Orquestrador confere o que muda.
//
// O estado mora no card, não numa fila em memória: o despachante olha os cards
// e calcula o que dá para começar agora. Depois de um deploy, é só olhar de novo.
// =============================================================================

import crypto from 'node:crypto';
import { painelDosAgentes } from '../agentes.js';
import { config } from '../config.js';
import { porqueNaoPublicaSozinho } from './autonomia.js';
import { claudeLogado } from '../contas.js';
import { cabeMaisUm } from '../limites.js';
import { executarAgenteDaEquipe, limparTemporarios, printDisponivel, type FimDaExecucao } from './executor.js';
import type { Contexto, Resultado } from './ferramentas.js';
import {
  apagarCard,
  apagarProjeto,
  avisarQuadro,
  caminhoDoPrint,
  comentar,
  criarCard,
  definirAmbiente,
  esperarGravacoes,
  iniciarLoja,
  listarCards,
  listarProjetos,
  mascarar,
  nomesDasVariaveis,
  obterProjeto,
  perguntasAbertas,
  salvarCard,
  type EventoDaExecucao,
} from './loja.js';
import { escreverMemoria, registrarEntrega } from './memoria.js';
import {
  instrucoesDaRecusa,
  membros,
  papeis,
  pedidoDaMissao,
  pedidoDaSubtarefa,
  pedidoDeRetomada,
  pedidoDoAmbiente,
  pedidoDoTeste,
  recadoDaResposta,
  type AnexoDoCard,
  type Membro,
} from './papeis.js';
import {
  aPublicar,
  apagarPastaDoProjeto,
  atualizarBases,
  daParaDesfazer,
  desfazerNaPrincipal,
  levarParaPrincipal,
  limparPasta,
  mexeuNoBanco,
  pastaDoCard,
  prepararPasta,
  PublicacaoRecusada,
  publicar,
  RecusaDoRepositorio,
  tamanhoDaMudanca,
} from './repos.js';
import {
  ErroDaEquipe,
  NOME_DA_COLUNA,
  PRIORIDADES,
  type Card,
  type Coluna,
  type Comentario,
  type Estado,
  type Mudanca,
  type Papel,
  type PapelDev,
  type Print,
  type Projeto,
  type Subtarefa,
} from './tipos.js';
import { comecarVigia, estaNoAr, olhar } from './vigia.js';
import { iniciarWebhooks, pararWebhooks } from './webhooks.js';

const MAX_REINICIOS = 3;
/** Tempo para um agente novo ocupar a memória que vai usar. */
const AQUECENDO_MS = 3 * 60_000;
const SIGA_SEM_RESPOSTA =
  'Quem pediu preferiu não responder agora e pediu para a equipe seguir. Escolha a resposta mais provável pelo que está no card (a sua recomendação, se ela for segura), diga no resumo da missão qual foi e entregue a missão.';
const SIGA_SEM_ESPERAR =
  'A pessoa pediu para a equipe não parar esperando resposta: ela responde a sua pergunta nos comentários quando puder. Siga agora, conforme as suas instruções sobre perguntas, e diga com `comentar` qual opção você escolheu.';

// ---------------------------------------------------------------------------
// O que dá para começar agora
// ---------------------------------------------------------------------------

export interface Trabalho {
  chave: string;
  papel: Papel;
  sub?: Subtarefa;
}

interface EmAndamento {
  id: string;
  cardId: string;
  chave: string;
  repos: string[];
  membro: Membro;
  desde: string;
  abort: AbortController;
  atividade?: EventoDaExecucao;
  /** Por que foi interrompido de propósito (a pessoa parou ou respondeu, o servidor vai cair). */
  interrompido?: 'parada' | 'resposta' | 'desligando';
}

/**
 * As etapas do card que podem começar. Subtarefas em repositórios diferentes
 * andam juntas; no mesmo repositório, uma por vez (dois agentes no mesmo
 * diretório do git atropelam o commit um do outro).
 */
export function trabalhosProntos(card: Card, andando: Array<{ chave: string; repos: string[] }>): Trabalho[] {
  if (card.estado !== 'fila' && card.estado !== 'rodando') return [];
  if (card.coluna === 'desenvolvimento') {
    // Sobra de outra etapa (a pessoa arrastou no meio): espera terminar.
    if (andando.some((a) => !card.subtarefas.some((s) => s.id === a.chave))) return [];
    const ocupados = new Set(andando.flatMap((a) => a.repos));
    const prontos: Trabalho[] = [];
    for (const s of card.subtarefas) {
      if (s.status !== 'pendente' || andando.some((a) => a.chave === s.id)) continue;
      if (s.dependeDe.some((id) => card.subtarefas.find((x) => x.id === id)?.status !== 'feita')) continue;
      if (s.repos.some((r) => ocupados.has(r))) continue;
      for (const r of s.repos) ocupados.add(r);
      prontos.push({ chave: s.id, papel: s.papel, sub: s });
    }
    return prontos;
  }
  if (andando.length) return [];
  if (card.tipo === 'ambiente') return card.coluna === 'testes' ? [{ chave: 'ambiente', papel: 'tester' }] : [];
  if (card.coluna === 'orquestrador') return [{ chave: 'missao', papel: 'orquestrador' }];
  if (card.coluna === 'testes') return [{ chave: 'teste', papel: 'tester' }];
  return [];
}

/** Estado do card em desenvolvimento, pelas subtarefas. */
export function estadoDoDesenvolvimento(card: Card): Estado {
  if (card.estado === 'erro' || card.estado === 'parado') return card.estado;
  return card.subtarefas.some((s) => s.status === 'rodando') ? 'rodando' : 'fila';
}

// ---------------------------------------------------------------------------
// Despachante
// ---------------------------------------------------------------------------

const andamento = new Map<string, EmAndamento>();
const terminos = new Map<string, Promise<void>>();
let desligando = false;
let ligada = false;
let relogio: NodeJS.Timeout | undefined;
let relogioDaVigia: NodeJS.Timeout | undefined;
let executar = executarAgenteDaEquipe;

/** Os testes trocam o Claude por um agente de mentira. */
export function usarExecutor(f: typeof executarAgenteDaEquipe): void {
  executar = f;
}

const doCard = (id: string) => [...andamento.values()].filter((a) => a.cardId === id);
/** Cards aprovados que estão entrando na branch principal agora. */
const publicacoes = new Map<string, AbortController>();
export const equipeOcupada = () => andamento.size + publicacoes.size;

function membroLivre(papel: Papel): Membro | undefined {
  const ocupados = new Set([...andamento.values()].map((a) => a.membro.id));
  return membros().find((m) => m.papel === papel && !ocupados.has(m.id));
}

/** No Mac (desenvolvimento local) o login fica no Keychain, que a tela Contas não lê. */
const claudePronto = () => claudeLogado() || process.platform === 'darwin';

/** Há trabalho pronto e gente livre, mas a máquina está cheia. */
let semFolga = false;

export function despachar(): void {
  semFolga = false;
  if (!ligada || desligando || !claudePronto()) return;
  const peso = (c: Card) => PRIORIDADES.indexOf(c.prioridade);
  const naVez = listarCards()
    .filter((c) => c.estado === 'fila' || c.estado === 'rodando')
    .sort((a, b) => peso(a) - peso(b) || a.ordem - b.ordem);
  for (const card of naVez) {
    for (const t of trabalhosProntos(card, doCard(card.id))) {
      if (andamento.size >= config.equipeMaxSimultaneos) return;
      const membro = membroLivre(t.papel);
      if (!membro) continue;
      // Um sempre anda; os próximos, só com folga. Quem espera entra quando alguém terminar (ou na próxima volta do relógio).
      const recentes = [...andamento.values()].filter((a) => Date.now() - Date.parse(a.desde) < AQUECENDO_MS).length;
      if (andamento.size && !cabeMaisUm(recentes)) {
        semFolga = true;
        return;
      }
      comecar(card, t, membro);
    }
  }
}

function comecar(card: Card, t: Trabalho, membro: Membro): void {
  const item: EmAndamento = {
    id: crypto.randomUUID(),
    cardId: card.id,
    chave: t.chave,
    repos: t.sub?.repos ?? [],
    membro,
    desde: new Date().toISOString(),
    abort: new AbortController(),
  };
  andamento.set(item.id, item);
  const fim = trabalhar(card, t, item)
    .catch((err) => {
      console.error(`[equipe] card #${card.numero} (${t.chave}):`, err);
      falhar(card, t, `erro interno: ${(err as Error).message}`);
    })
    .finally(() => {
      andamento.delete(item.id);
      terminos.delete(item.id);
      avisarQuadro();
      despachar();
    });
  terminos.set(item.id, fim);
}

function mudarEstado(card: Card, estado: Estado, motivo?: string): Mudanca[] {
  const de = card.estado;
  card.estado = estado;
  if (motivo) card.motivo = motivo;
  else delete card.motivo;
  return de === estado && !motivo ? [] : [{ evento: 'card.estado', dados: { de, para: estado, motivo: motivo ?? null } }];
}

function mudarColuna(card: Card, coluna: Coluna): Mudanca[] {
  const de = card.coluna;
  if (de === coluna) return [];
  card.coluna = coluna;
  card.ordem = Date.now();
  return [{ evento: 'card.movido', dados: { de, para: coluna, deNome: NOME_DA_COLUNA[de], paraNome: NOME_DA_COLUNA[coluna] } }];
}

const TITULO_DA_ETAPA: Record<string, string> = { missao: 'Montando a missão', teste: 'Testando', ambiente: 'Preparando o ambiente' };

async function trabalhar(card: Card, t: Trabalho, item: EmAndamento): Promise<void> {
  const projeto = obterProjeto(card.projetoId);
  const retomada = (card.retomadas[t.chave] ??= { reinicios: 0, inicio: new Date().toISOString() });
  const retomou = Boolean(retomada.sessao);
  const execucao = {
    id: item.id,
    papel: t.papel,
    membro: item.membro.nome,
    chave: t.chave,
    titulo: t.sub?.titulo ?? TITULO_DA_ETAPA[t.chave],
    status: 'rodando' as Card['execucoes'][number]['status'],
    inicio: item.desde,
    fim: undefined as string | undefined,
    passos: undefined as number | undefined,
    resumo: undefined as string | undefined,
  };
  card.execucoes.push(execucao);
  const mudancas = mudarEstado(card, 'rodando');
  if (t.sub) {
    t.sub.status = 'rodando';
    mudancas.push({ evento: 'card.subtarefa', dados: { id: t.sub.id, titulo: t.sub.titulo, status: 'rodando', agente: item.membro.nome } });
  }
  salvarCard(card, ...mudancas);

  const encerrar = (status: typeof execucao.status, resumo?: string, passos?: number) => {
    execucao.status = status;
    execucao.fim = new Date().toISOString();
    execucao.passos = passos;
    execucao.resumo = resumo?.slice(0, 600);
  };

  let ctx: Contexto;
  let fim: FimDaExecucao;
  try {
    if (t.chave === 'ambiente') definirAmbiente(projeto.id, 'preparando');
    // Só no começo do card: depois, a branch já existe e o trabalho continua nela.
    if (!retomou && (t.chave === 'ambiente' || t.chave === 'missao')) await atualizarBases(projeto);
    const pasta = await prepararPasta(projeto, card);
    if (item.interrompido) throw new Error('interrompido');
    ctx = { card, projeto, papel: t.papel, autor: item.membro.nome, chave: t.chave, pasta, inicio: retomada.inicio };
    fim = await executar({
      id: item.id,
      ctx,
      titulo: `${item.membro.nome} · #${card.numero} ${t.sub?.titulo ?? card.titulo}`.slice(0, 120),
      prompt: retomou ? pedidoDeRetomada(retomada.recado) : pedidoDaEtapa(card, projeto, t),
      sessao: retomada.sessao,
      abort: item.abort,
      aoAbrirSessao: (sessao) => {
        // Já foi interrompida: o recado que chegou é para a próxima.
        if (item.interrompido) return;
        retomada.sessao = sessao;
        // O recado já está na conversa: numa nova retomada, ele não se repete.
        delete retomada.recado;
        salvarCard(card);
      },
      aoVivo: (evento) => {
        item.atividade = evento;
        for (const f of ouvintesAoVivo) f({ execucao: item.id, membro: item.membro.id, card: card.id, evento });
      },
    });
  } catch (err) {
    if (!item.interrompido) {
      encerrar('erro', (err as Error).message);
      falhar(card, t, (err as Error).message);
      return;
    }
    fim = { ok: false };
    ctx = { card, projeto, papel: t.papel, autor: item.membro.nome, chave: t.chave, pasta: pastaDoCard(projeto, card), inicio: retomada.inicio };
  }

  // Interrompido de propósito: quem interrompeu já decidiu o estado do card.
  if (item.interrompido) {
    encerrar(item.interrompido === 'desligando' ? 'interrompida' : item.interrompido, undefined, fim.passos);
    salvarCard(card);
    return;
  }
  // Perguntou a quem pediu e parou: a sessão fica guardada para continuar com a resposta.
  const esperando = !ctx.resultado && (ctx.esperando || perguntasAbertas(card).some((p) => p.para === 'solicitante' && p.chave === t.chave));
  if (esperando) {
    encerrar('pergunta', 'Perguntou a quem pediu e espera a resposta.', fim.passos);
    salvarCard(card, ...mudarEstado(card, 'esperando', 'Esperando a resposta de quem pediu para continuar.'));
    return;
  }
  if (ctx.resultado) {
    encerrar('ok', ctx.resultado.resumo, fim.passos);
    delete card.retomadas[t.chave];
    await aplicar(card, projeto, t, item.membro, ctx.resultado);
    return;
  }
  const erro = mascarar(projeto.id, fim.erro ?? 'falha desconhecida');
  encerrar('erro', erro, fim.passos);
  // Se nem a retomada deu certo, a próxima tentativa começa uma sessão nova.
  if (retomou) delete card.retomadas[t.chave];
  falhar(card, t, erro);
}

function anexosDoCard(card: Card): AnexoDoCard[] {
  return card.comentarios
    .filter((c) => (c.tipo === 'comentario' || c.tipo === 'resposta') && c.prints?.length)
    .flatMap((c) => c.prints!.map((p) => ({ caminho: caminhoDoPrint(card.id, p.arquivo) ?? '', legenda: p.legenda })))
    .filter((a) => a.caminho);
}

function pedidoDaEtapa(card: Card, projeto: Projeto, t: Trabalho): string {
  const anexos = anexosDoCard(card);
  if (t.chave === 'ambiente') return pedidoDoAmbiente(card, projeto, nomesDasVariaveis(projeto.id));
  if (t.chave === 'missao') {
    const outros = listarCards().filter((c) => c !== card && c.projetoId === card.projetoId && c.tipo === 'tarefa' && !['backlog', 'concluido'].includes(c.coluna));
    return pedidoDaMissao(card, anexos, outros);
  }
  if (t.chave === 'teste') return pedidoDoTeste(card, anexos);
  return pedidoDaSubtarefa(card, t.sub!, anexos);
}

function falhar(card: Card, t: Trabalho, motivo: string): void {
  if (t.sub && t.sub.status === 'rodando') t.sub.status = 'pendente';
  if (card.tipo === 'ambiente') definirAmbiente(card.projetoId, 'erro', motivo.slice(0, 500));
  comentar(card, { autor: 'Sistema', tipo: 'sistema', texto: `Etapa parada: ${motivo}` }, ...mudarEstado(card, 'erro', motivo.slice(0, 1000)));
}

// ---------------------------------------------------------------------------
// O que fazer com cada entrega
// ---------------------------------------------------------------------------

function novasSubtarefas(card: Card, rodada: number, lista: Array<Omit<Subtarefa, 'id' | 'status' | 'rodada' | 'dependeDe'> & { dependeDe: number[] }>): Subtarefa[] {
  // Número que nunca foi usado neste card: num ajuste, as que saíram da lista não podem emprestar o id (nem a sessão) para as novas.
  const base = Math.max(0, ...[...card.subtarefas.map((s) => s.id), ...card.execucoes.map((e) => e.chave)].map((id) => Number(/^s(\d+)$/.exec(id)?.[1] ?? 0)));
  return lista.map((s, i) => ({
    id: `s${base + i + 1}`,
    papel: s.papel,
    titulo: s.titulo,
    instrucoes: s.instrucoes,
    repos: [...new Set(s.repos)],
    dependeDe: s.dependeDe.map((n) => `s${base + n}`),
    status: 'pendente',
    rodada,
  }));
}

async function aplicar(card: Card, projeto: Projeto, t: Trabalho, membro: Membro, r: Resultado): Promise<void> {
  const quem = { autor: membro.nome, papel: t.papel };
  if (r.tipo === 'manter') {
    const volta = card.conferencia!.voltarPara;
    delete card.conferencia;
    comentar(card, { ...quem, tipo: 'atualizacao', texto: r.resumo }, ...mudarColuna(card, volta), ...mudarEstado(card, volta === 'aprovacao' ? 'parado' : 'fila'));
    return;
  }
  if (r.tipo === 'missao') {
    const ajuste = Boolean(card.missao);
    delete card.conferencia;
    card.missao = { resumo: r.resumo, analise: r.analise, criterios: r.criterios, planoDeTeste: r.planoDeTeste, risco: r.risco, motivoDoRisco: r.motivoDoRisco };
    delete card.criterios;
    const novas = novasSubtarefas(card, ajuste ? 2 : 1, r.subtarefas);
    // Num ajuste, o que tinha ficado por fazer da missão antiga sai: a nova já conta com isso.
    if (ajuste) {
      card.subtarefas = card.subtarefas.filter((s) => s.status === 'feita');
      card.retomadas = {};
    }
    card.subtarefas.push(...novas);
    card.rodada = 1;
    delete card.recusas;
    // Ninguém mandou começar, e um engano aqui sairia caro: alguém lê a missão antes de a equipe mexer.
    const confirmar = card.sozinho && r.risco === 'alto';
    const porque = `Risco alto${r.motivoDoRisco ? `: ${r.motivoDoRisco}` : ''}. Leia a missão e, se estiver certa, clique em Pode seguir.`;
    comentar(
      card,
      { ...quem, tipo: 'missao', texto: r.resumo },
      { evento: 'card.missao', dados: { missao: card.missao, subtarefas: novas.map(({ id, papel, titulo }) => ({ id, papel, titulo })) } },
      ...mudarColuna(card, 'desenvolvimento'),
      ...(confirmar ? mudarEstado(card, 'parado', porque) : mudarEstado(card, 'fila')),
    );
    if (confirmar) comentar(card, { autor: 'Sistema', tipo: 'sistema', texto: porque });
    return;
  }
  if (r.tipo === 'tarefa') {
    const sub = t.sub!;
    sub.status = 'feita';
    sub.resumo = r.resumo;
    const mudancas: Mudanca[] = [{ evento: 'card.subtarefa', dados: { id: sub.id, titulo: sub.titulo, status: 'feita', agente: membro.nome } }];
    if (card.subtarefas.every((s) => s.status === 'feita') && card.estado !== 'erro' && card.estado !== 'parado') {
      mudancas.push(...mudarColuna(card, 'testes'), ...mudarEstado(card, 'fila'));
    } else {
      const estado = estadoDoDesenvolvimento(card);
      mudancas.push(...mudarEstado(card, estado, estado === 'erro' ? card.motivo : undefined));
    }
    comentar(card, { ...quem, tipo: 'entrega', texto: `**${sub.titulo}**\n\n${r.resumo}` }, ...mudancas);
    return;
  }
  if (r.tipo === 'veredito') {
    card.criterios = r.criterios;
    card.mudouTela = r.mudouTela ?? false;
    const veredito: Mudanca = { evento: 'card.veredito', dados: { aprovado: r.aprovado, rodada: card.rodada, resumo: r.resumo, criterios: r.criterios, problemas: r.problemas } };
    if (!r.aprovado) {
      const texto = `**Devolvido para os devs**\n\n${r.resumo}\n\n${r.problemas.map((p) => `- **${p.titulo}** (${p.papel}): ${p.descricao}`).join('\n')}`;
      const limite = card.rodada - (card.recusas ?? 0) >= config.equipeRodadas;
      devolver(card, { ...quem, tipo: 'veredito', texto }, r.problemas, limite && `O Tester reprovou ${config.equipeRodadas} vezes. Leia o último veredito`, veredito);
      return;
    }
    comentar(card, { ...quem, tipo: 'veredito', texto: `**Aprovado nos testes**\n\n${r.resumo}` }, veredito);
    const { entrega, recusas } = await publicar(projeto, card, corpoDoPr(card, r.resumo));
    card.entrega = entrega;
    // Enquanto publicava, alguém pode ter tirado o card daqui (uma resposta, um arrastar).
    const segue = card.coluna === 'testes';
    if (segue && recusas.length) {
      devolverRecusas(card, recusas);
      return;
    }
    comentar(
      card,
      { autor: 'Sistema', tipo: 'entrega', texto: textoDaEntrega(card) },
      { evento: 'card.entrega', dados: { entrega: card.entrega } },
      // Se tudo já está na branch principal, não há o que aprovar.
      ...(segue ? [...mudarColuna(card, entrega.repos.length && !aPublicar(card).length ? 'concluido' : 'aprovacao'), ...mudarEstado(card, 'parado')] : []),
    );
    if (card.coluna === 'concluido') await concluir(card);
    else if (segue) await publicarSozinho(card, projeto);
    return;
  }
  await escreverMemoria(projeto, 'mapa', r.mapa);
  await escreverMemoria(projeto, 'ambiente', r.roteiro);
  definirAmbiente(projeto.id, r.situacao, r.situacao === 'parcial' ? r.resumo.slice(0, 500) : undefined);
  comentar(
    card,
    { ...quem, tipo: 'entrega', texto: `**Ambiente ${r.situacao === 'pronto' ? 'pronto' : 'pronto em parte'}**\n\n${r.resumo}` },
    ...mudarColuna(card, 'concluido'),
    ...mudarEstado(card, 'parado'),
  );
  await limparDisco(projeto, card);
}

/** O card volta para os devs com correções. No limite de rodadas, para e chama a pessoa. */
function devolver(
  card: Card,
  comentario: Parameters<typeof comentar>[1],
  problemas: Array<{ papel: PapelDev; titulo: string; descricao: string; repos: string[] }>,
  motivoDoLimite: string | false,
  ...mudancas: Mudanca[]
): void {
  card.rodada++;
  card.subtarefas.push(...novasSubtarefas(card, card.rodada, problemas.map((p) => ({ papel: p.papel, titulo: p.titulo, instrucoes: p.descricao, repos: p.repos, dependeDe: [] }))));
  comentar(
    card,
    comentario,
    ...mudancas,
    ...mudarColuna(card, 'desenvolvimento'),
    ...(motivoDoLimite
      ? mudarEstado(card, 'erro', `${motivoDoLimite}: para insistir, use Tentar de novo; para mudar o rumo, comente e arraste para o Orquestrador.`)
      : mudarEstado(card, 'fila')),
  );
}

/** Uma trava do repositório barrou o push, ou a branch principal mudou o mesmo trecho: os devs resolvem e o Tester confere. */
function devolverRecusas(card: Card, recusas: RecusaDoRepositorio[]): void {
  const problemas = recusas.map((r) => ({
    papel: [...card.subtarefas].reverse().find((s) => s.repos.includes(r.repo))?.papel ?? ('backend' as const),
    titulo: r.tipo === 'travas' ? `Passar nas travas de publicação de ${r.repo}` : `Resolver o conflito com a ${r.alvo} em ${r.repo}`,
    descricao: instrucoesDaRecusa(r, card.entrega?.branch ?? ''),
    repos: [r.repo],
  }));
  const texto = recusas
    .map((r) =>
      r.tipo === 'travas'
        ? `- **${r.repo}**: as travas do próprio repositório recusaram a publicação. A equipe vai corrigir e testar de novo.`
        : `- **${r.repo}**: outra mudança entrou na ${r.alvo} nos mesmos arquivos (${r.detalhe.split('\n').slice(0, 6).join(', ')}). A equipe vai juntar as duas e testar de novo.`,
    )
    .join('\n');
  card.recusas = (card.recusas ?? 0) + 1;
  const limite = card.recusas > config.equipeRodadas;
  devolver(card, { autor: 'Sistema', tipo: 'entrega', texto: `**Ainda não publiquei**\n\n${texto}` }, problemas, limite && `O repositório recusou a publicação ${card.recusas} vezes`, {
    evento: 'card.entrega',
    dados: { entrega: card.entrega },
  });
}

// ---------------------------------------------------------------------------
// Aprovado: o código entra na branch principal
// ---------------------------------------------------------------------------

/** Outro card do mesmo projeto está entrando no ar, ou ainda sendo conferido. */
const outraPublicacao = (card: Card): boolean =>
  listarCards().some((c) => c.id !== card.id && c.projetoId === card.projetoId && (publicacoes.has(c.id) || ['olhando', 'problema', 'desfazendo'].includes(c.vigia?.situacao ?? '')));

/** O card foi para o disco: um reinício a partir daqui sabe onde parou. */
async function guardarNoDisco(card: Card): Promise<void> {
  salvarCard(card);
  await esperarGravacoes();
}

/** Nível 2 de autonomia: o que é pequeno e de risco baixo não espera ninguém. O resto diz por que esperou. */
async function publicarSozinho(card: Card, projeto: Projeto): Promise<void> {
  if (projeto.autonomia !== 2 || !aPublicar(card).length) return;
  try {
    let espera = porqueNaoPublicaSozinho(card, projeto, await tamanhoDaMudanca(projeto, card), perguntasAbertas(card).length);
    if (!espera && !(await estaNoAr(projeto))) espera = 'o sistema não está respondendo agora';
    // Enquanto media, alguém pode ter mexido no card.
    if (card.coluna !== 'aprovacao' || card.estado !== 'parado') return;
    if (!espera && outraPublicacao(card)) {
      if (!card.esperaVez) comentar(card, { autor: 'Sistema', tipo: 'sistema', texto: 'Posso publicar sem esperar aprovação, mas outro card acabou de ser publicado. Publico assim que terminar de conferir aquele.' });
      card.esperaVez = true;
      salvarCard(card);
      return;
    }
    delete card.esperaVez;
    comentar(card, { autor: 'Sistema', tipo: 'sistema', texto: espera ? `Espero a sua aprovação: ${espera}.` : 'Mudança pequena e de risco baixo: publiquei sem esperar aprovação, como este projeto permite.' });
    if (!espera) publicarAprovado(card);
  } catch (err) {
    console.error(`[equipe] card #${card.numero} fica para a aprovação de uma pessoa:`, (err as Error).message);
  }
}

/** Só vai para a branch principal o que o Tester aprovou. */
const testado = (card: Card) => Boolean(card.criterios?.length) && card.criterios!.every((c) => c.ok) && card.subtarefas.every((s) => s.status === 'feita');

/** Serve também para um card já concluído que não chegou a entrar na branch principal. */
export function publicarAprovado(card: Card): void {
  if (publicacoes.has(card.id)) throw new ErroDaEquipe(409, 'este card já está sendo publicado');
  if (!aPublicar(card).length) throw new ErroDaEquipe(409, 'não há nada deste card para publicar');
  if (!['aprovacao', 'concluido'].includes(card.coluna) || !testado(card)) throw new ErroDaEquipe(409, 'só dá para publicar o que o Tester aprovou');
  const projeto = obterProjeto(card.projetoId);
  const controle = new AbortController();
  publicacoes.set(card.id, controle);
  delete card.esperaVez;
  salvarCard(card, ...mudarColuna(card, 'aprovacao'), ...mudarEstado(card, 'rodando'));
  let estava = true;
  const fim = estaNoAr(projeto)
    .then((ok) => {
      estava = ok;
      return levarParaPrincipal(projeto, card, controle.signal, () => guardarNoDisco(card));
    })
    .then(() => {
      card.vigia = comecarVigia(card, projeto, !estava);
      for (const p of perguntasAbertas(card)) delete p.aberta;
      comentar(
        card,
        { autor: 'Sistema', tipo: 'entrega', texto: textoDaPublicacao(card) },
        { evento: 'card.entrega', dados: { entrega: card.entrega } },
        ...mudarColuna(card, 'concluido'),
        ...mudarEstado(card, 'parado'),
      );
      fechar(card);
    })
    .catch((err: Error) => {
      // O servidor vai cair: quando ele voltar, a publicação recomeça de onde parou.
      if (desligando) return;
      const recusas = err instanceof PublicacaoRecusada ? err.recusas : err instanceof RecusaDoRepositorio ? [err] : [];
      if (recusas.length) {
        devolverRecusas(card, recusas);
        return;
      }
      console.error(`[equipe] publicação do card #${card.numero}:`, err);
      const entrou = card.entrega!.repos.filter((r) => r.principal).map((r) => r.nome);
      const motivo = mascarar(card.projetoId, `Não consegui publicar${entrou.length ? ` tudo (já entrou: ${entrou.join(', ')})` : ''}: ${err.message}`).slice(0, 1000);
      comentar(card, { autor: 'Sistema', tipo: 'sistema', texto: motivo }, ...mudarEstado(card, 'erro', motivo));
    })
    .finally(() => {
      publicacoes.delete(card.id);
      terminos.delete(card.id);
      avisarQuadro();
      despachar();
    });
  terminos.set(card.id, fim);
}

// ---------------------------------------------------------------------------
// Publicado: quebrou alguma coisa?
// ---------------------------------------------------------------------------

/** Na segunda vez que o mesmo card quebra a produção, insistir sozinho não vai resolver. */
const MAX_DESFEITOS = 2;
let vigiando = false;

/** Olha cada card publicado há pouco. O fluxo chama sozinho; os testes, na hora que querem. */
export async function vigiar(agora = Date.now()): Promise<void> {
  if (vigiando || desligando) return;
  vigiando = true;
  try {
    for (const card of listarCards()) {
      if (card.vigia?.situacao !== 'olhando' || publicacoes.has(card.id)) continue;
      const projeto = listarProjetos().find((p) => p.id === card.projetoId);
      if (!projeto) continue;
      const v = await olhar(card, projeto, agora);
      // Enquanto olhava, alguém pode ter tirado o card daqui.
      if (card.vigia?.situacao !== 'olhando' || desligando) continue;
      card.vigia = v;
      if (v.situacao === 'problema') await quebrou(card, projeto);
      else if (v.situacao !== 'olhando') salvarCard(card, { evento: 'card.vigia', dados: { vigia: v } });
      else salvarCard(card);
    }
    for (const card of listarCards()) {
      if (!card.esperaVez || outraPublicacao(card)) continue;
      const projeto = listarProjetos().find((p) => p.id === card.projetoId);
      if (projeto && card.coluna === 'aprovacao' && card.estado === 'parado') await publicarSozinho(card, projeto);
      else delete card.esperaVez;
      salvarCard(card);
    }
  } catch (err) {
    console.error('[equipe] conferência depois de publicar:', (err as Error).message);
  } finally {
    vigiando = false;
  }
}

async function quebrou(card: Card, projeto: Projeto): Promise<void> {
  const detalhe = card.vigia!.detalhe ?? 'Algo falhou depois da publicação.';
  const naoDesfaz = !projeto.saude
    ? 'este projeto não tem endereço de saúde cadastrado, então não desfiz sozinho'
    : daParaDesfazer(card).length !== (card.entrega?.repos ?? []).filter((r) => r.principal && !r.antiga).length
      ? 'parte do código entrou por fora do sistema, então não desfiz sozinho'
      : outraPublicacao(card)
        ? 'outro card deste projeto foi publicado quase junto, e não sei qual dos dois quebrou, então não desfiz sozinho'
      : (await mexeuNoBanco(projeto, card).catch(() => true))
        ? 'a mudança mexe no banco de dados, e voltar o código não volta os dados, então não desfiz sozinho'
        : undefined;
  if (naoDesfaz) {
    const motivo = `${detalhe} Confira: ${naoDesfaz}. Use Desfazer publicação se quiser voltar.`;
    comentar(card, { autor: 'Sistema', tipo: 'sistema', texto: motivo }, { evento: 'card.vigia', dados: { vigia: card.vigia } }, ...mudarEstado(card, 'erro', motivo));
    return;
  }
  desfazerPublicacao(card, detalhe);
}

/** Uma pessoa olhou e está tudo certo: o aviso sai. */
export function aceitarPublicacao(card: Card): void {
  if (card.vigia?.situacao !== 'problema') throw new ErroDaEquipe(409, 'não há problema aberto na publicação deste card');
  card.vigia = { ...card.vigia, situacao: 'ok' };
  comentar(card, { autor: 'Você', tipo: 'sistema', texto: 'Conferiu a publicação: está tudo certo.' }, { evento: 'card.vigia', dados: { vigia: card.vigia } }, ...mudarEstado(card, 'parado'));
}

/** Tira o card da branch principal e devolve para os devs. Pelo sistema, quando quebrou, ou por uma pessoa. */
export function desfazerPublicacao(card: Card, motivo: string, autor = 'Sistema'): void {
  if (publicacoes.has(card.id)) throw new ErroDaEquipe(409, 'este card está sendo publicado agora. Espere terminar');
  // Retomando depois de um reinício, pode ser que todos os repositórios já tenham voltado.
  const retomando = card.vigia?.situacao === 'desfazendo';
  if (card.coluna !== 'concluido' || (!retomando && !daParaDesfazer(card).length)) throw new ErroDaEquipe(409, 'só dá para desfazer o que o sistema publicou');
  const projeto = obterProjeto(card.projetoId);
  const publicados = (card.entrega?.repos ?? []).filter((r) => !r.antiga && r.commits && (r.antes || !r.principal)).map((r) => r.nome);
  const controle = new AbortController();
  publicacoes.set(card.id, controle);
  card.vigia = { desde: new Date().toISOString(), falhas: 0, ...card.vigia, situacao: 'desfazendo', detalhe: motivo };
  salvarCard(card, { evento: 'card.vigia', dados: { vigia: card.vigia } }, ...mudarEstado(card, 'rodando'));
  const fim = (fechamentos.get(card.id) ?? Promise.resolve())
    .then(() => desfazerNaPrincipal(projeto, card, motivo, controle.signal, () => guardarNoDisco(card)))
    .then(async () => {
      card.vigia = { ...card.vigia!, situacao: 'desfeito' };
      card.desfeitos = (card.desfeitos ?? 0) + 1;
      card.rodada = 1;
      delete card.recusas;
      card.retomadas = {};
      delete card.criterios;
      const problemas = publicados.map((repo) => ({
        papel: [...card.subtarefas].reverse().find((s) => s.repos.includes(repo))?.papel ?? ('backend' as const),
        titulo: `Consertar o que quebrou em produção (${repo})`,
        descricao: `Este card foi publicado e a publicação foi desfeita: ${motivo}\n\nO trabalho continua inteiro na branch do card. Descubra a causa antes de mexer: compare o ambiente de produção com o de teste (variáveis, build, versão, dados que já existem) e leia o log do deploy, se tiver acesso. Conserte, crie um teste que teria pego a falha e explique a causa no resumo. Se a causa não for deste card, diga isso com clareza.`,
        repos: [repo],
      }));
      devolver(
        card,
        { autor, tipo: 'sistema', texto: `**Publicação desfeita**\n\n${motivo}\n\nO código voltou ao que era antes, e a equipe vai consertar.` },
        problemas,
        card.desfeitos >= MAX_DESFEITOS && `A publicação deste card já foi desfeita ${card.desfeitos} vezes`,
        { evento: 'card.vigia', dados: { vigia: card.vigia } },
        { evento: 'card.entrega', dados: { entrega: card.entrega } },
      );
      await registrarEntrega(projeto, card.numero, `${card.titulo} (desfeito)`, motivo).catch((err: Error) => console.error('[equipe] memória:', err.message));
    })
    .catch((err: Error) => {
      // O servidor vai cair: quando voltar, recomeça de onde parou.
      if (desligando) return;
      console.error(`[equipe] desfazer o card #${card.numero}:`, err);
      card.vigia = { ...card.vigia!, situacao: 'problema' };
      const texto = mascarar(card.projetoId, `${motivo} Tentei desfazer a publicação e não consegui: ${err.message}`).slice(0, 1_000);
      comentar(card, { autor: 'Sistema', tipo: 'sistema', texto }, { evento: 'card.vigia', dados: { vigia: card.vigia } }, ...mudarEstado(card, 'erro', texto));
    })
    .finally(() => {
      publicacoes.delete(card.id);
      terminos.delete(card.id);
      avisarQuadro();
      despachar();
    });
  terminos.set(card.id, fim);
}

function textoDaPublicacao(card: Card): string {
  return card.entrega!.repos
    .filter((r) => r.principal && !r.antiga)
    .map((r) => `- **${r.nome}**: ${r.commits} ${r.commits === 1 ? 'commit' : 'commits'} na \`${r.alvo}\` (\`${r.principal!.slice(0, 9)}\`)`)
    .join('\n')
    .replace(/^/, '**Aprovado e publicado**\n\n');
}

async function limparDisco(projeto: Projeto, card: Card): Promise<void> {
  await limparPasta(projeto, card);
  await limparTemporarios(card.id);
}

function corpoDoPr(card: Card, resumoDoTeste: string): string {
  const abertas = perguntasAbertas(card);
  return [
    card.missao?.resumo ?? '',
    '',
    '## Critérios de aceite',
    ...(card.criterios ?? []).map((c) => `- [${c.ok ? 'x' : ' '}] ${c.criterio} — ${c.evidencia}`),
    '',
    '## Testes',
    resumoDoTeste,
    '',
    ...(abertas.length ? ['## Perguntas ainda sem resposta', ...abertas.map((p) => `${p.texto}\n\n**A equipe seguiu com:** ${p.seguiuCom ?? 'a opção mais segura'}`), ''] : []),
    `Card #${card.numero} do OS-Devs${config.appUrl ? `: ${config.appUrl}/#/tarefas/${card.numero}` : ''}`,
  ].join('\n');
}

function textoDaEntrega(card: Card): string {
  const e = card.entrega!;
  if (!e.repos.length) return 'Nenhum repositório mudou, então não há nada para publicar.';
  return e.repos
    .map((r) => {
      const commits = `${r.commits} ${r.commits === 1 ? 'commit' : 'commits'}`;
      if (r.principal) return `- **${r.nome}**: já está na \`${r.alvo}\``;
      if (r.pr) return `- **${r.nome}**: ${commits}, [abrir o pull request](${r.pr})`;
      if (r.publicado) return `- **${r.nome}**: ${commits} na branch \`${e.branch}\`${r.aviso ? `. Não consegui abrir o pull request: ${r.aviso}` : ''}`;
      return `- **${r.nome}**: ${commits} prontos na branch \`${e.branch}\`, mas não publiquei: ${r.aviso ?? 'motivo desconhecido'}`;
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// O que a pessoa faz
// ---------------------------------------------------------------------------

/** Interrompe o que estiver rodando no card (ou só algumas etapas), sem decidir o estado dele. */
function interromper(card: Card, motivo: 'parada' | 'resposta' = 'parada', chaves?: string[]): void {
  for (const a of doCard(card.id)) {
    if (chaves && !chaves.includes(a.chave)) continue;
    a.interrompido = motivo;
    a.abort.abort();
  }
  for (const s of card.subtarefas) if (s.status === 'rodando' && (!chaves || chaves.includes(s.id))) s.status = 'pendente';
}

/** Projeto com autonomia: o card novo que ninguém tocou sai do Backlog sozinho. */
export function comecarSozinhos(agora = Date.now()): void {
  for (const card of listarCards()) {
    if (!card.iniciarEm || Date.parse(card.iniciarEm) > agora) continue;
    const projeto = listarProjetos().find((p) => p.id === card.projetoId);
    if (card.coluna !== 'backlog' || !projeto?.autonomia) {
      delete card.iniciarEm;
      salvarCard(card);
      continue;
    }
    // O ambiente ainda não ficou pronto: tenta de novo na próxima volta.
    if (!['pronto', 'parcial'].includes(projeto.ambiente.status)) continue;
    card.sozinho = true;
    moverCard(card, 'orquestrador');
  }
}

export function moverCard(card: Card, coluna: Coluna, ordem?: number): void {
  if (coluna === card.coluna) {
    if (ordem !== undefined) {
      card.ordem = ordem;
      salvarCard(card);
    }
    return;
  }
  if (card.tipo === 'ambiente' && coluna !== 'concluido') {
    throw new ErroDaEquipe(409, 'o card de ambiente anda sozinho. Para refazer, use Preparar ambiente no projeto');
  }
  if (publicacoes.has(card.id)) throw new ErroDaEquipe(409, 'este card está sendo publicado agora. Espere terminar');
  if (card.coluna === 'aprovacao' && coluna === 'concluido' && aPublicar(card).length) {
    publicarAprovado(card);
    return;
  }
  const trabalhando = doCard(card.id).length > 0;
  let estado: Estado = 'parado';
  if (coluna === 'orquestrador') {
    const projeto = obterProjeto(card.projetoId);
    if (!['pronto', 'parcial'].includes(projeto.ambiente.status)) {
      const porque = projeto.ambiente.status === 'erro' ? 'falhou: abra o card de ambiente, resolva e tente de novo' : 'ainda está sendo preparado';
      throw new ErroDaEquipe(409, `o ambiente de teste do projeto ${projeto.nome} ${porque}`);
    }
    interromper(card);
    // Novo pedido ao Orquestrador: ele relê o card inteiro, com os comentários novos.
    delete card.retomadas.missao;
    delete card.retomadas.teste;
    estado = 'fila';
  } else if (coluna === 'desenvolvimento') {
    if (!card.missao) throw new ErroDaEquipe(409, 'este card ainda não tem missão. Arraste para o Orquestrador primeiro');
    if (card.subtarefas.every((s) => s.status === 'feita')) {
      throw new ErroDaEquipe(409, 'os devs já terminaram tudo. Para pedir um ajuste, comente o que quer mudar e arraste para o Orquestrador');
    }
    estado = 'fila';
  } else if (coluna === 'testes') {
    if (!card.missao || card.subtarefas.some((s) => s.status !== 'feita')) {
      throw new ErroDaEquipe(409, 'só dá para testar depois que os devs terminarem');
    }
    delete card.retomadas.teste;
    estado = 'fila';
  } else if (coluna === 'aprovacao') {
    throw new ErroDaEquipe(409, 'o card só chega em Sua aprovação depois que o Tester aprova');
  } else if (coluna === 'concluido' && trabalhando) {
    throw new ErroDaEquipe(409, 'a equipe está trabalhando neste card. Pare antes de concluir');
  }
  if (coluna === 'backlog') interromper(card);
  // Quem moveu decidiu o rumo: não há mais resposta para conferir, nem hora para começar sozinho.
  delete card.conferencia;
  if (!card.iniciarEm) delete card.sozinho;
  delete card.iniciarEm;
  if (card.vigia && coluna !== 'concluido') delete card.vigia;
  if (coluna === 'concluido') for (const p of perguntasAbertas(card)) delete p.aberta;
  const mudancas = [...mudarColuna(card, coluna), ...mudarEstado(card, estado)];
  if (ordem !== undefined) card.ordem = ordem;
  salvarCard(card, ...mudancas);
  if (coluna === 'concluido' && card.subtarefas.some((s) => s.status === 'feita') && (!card.entrega || aPublicar(card).length)) {
    comentar(card, { autor: 'Sistema', tipo: 'sistema', texto: 'Concluído sem publicar: o código deste card não entrou na branch principal.' });
  }
  if (coluna === 'concluido') fechar(card);
  despachar();
}

/** O fechamento apaga a pasta do card. Quem for usá-la de novo espera ele terminar. */
const fechamentos = new Map<string, Promise<void>>();
function fechar(card: Card): void {
  const fim = concluir(card).finally(() => fechamentos.get(card.id) === fim && fechamentos.delete(card.id));
  fechamentos.set(card.id, fim);
}

async function concluir(card: Card): Promise<void> {
  try {
    const projeto = obterProjeto(card.projetoId);
    if (card.missao) {
      const prs = (card.entrega?.repos ?? []).flatMap((r) => (r.pr || r.principal ? [`- ${r.nome}: ${r.principal ? `na ${r.alvo} em ${r.principal.slice(0, 9)}` : 'fora da branch principal'}${r.pr ? ` (${r.pr})` : ''}`] : []));
      await registrarEntrega(projeto, card.numero, card.titulo, [card.missao.resumo, ...(prs.length ? ['', ...prs] : [])].join('\n'));
    }
    await limparDisco(projeto, card);
  } catch (err) {
    console.error(`[equipe] fechamento do card #${card.numero}:`, err);
  }
}

export function pararCard(card: Card): void {
  if (publicacoes.has(card.id)) throw new ErroDaEquipe(409, 'a publicação não para no meio. Espere terminar');
  if (card.estado !== 'fila' && card.estado !== 'rodando' && card.estado !== 'esperando') throw new ErroDaEquipe(409, 'este card não está em andamento');
  interromper(card);
  if (card.tipo === 'ambiente') definirAmbiente(card.projetoId, 'erro', 'preparação parada por você');
  comentar(card, { autor: 'Você', tipo: 'sistema', texto: 'Parou o trabalho neste card.' }, ...mudarEstado(card, 'parado'));
}

/** Continua de onde parou, depois de um erro ou de uma parada. */
export function tentarDeNovo(card: Card): void {
  if (card.estado !== 'erro' && card.estado !== 'parado') throw new ErroDaEquipe(409, 'este card já está em andamento');
  if (!['orquestrador', 'desenvolvimento', 'testes'].includes(card.coluna)) throw new ErroDaEquipe(409, 'arraste o card para o Orquestrador para começar');
  for (const r of Object.values(card.retomadas)) r.reinicios = 0;
  if (card.coluna === 'desenvolvimento') {
    if (card.rodada > config.equipeRodadas) {
      card.rodada = 1;
      delete card.recusas;
    }
    if (card.subtarefas.every((s) => s.status === 'feita')) salvarCard(card, ...mudarColuna(card, 'testes'));
  }
  salvarCard(card, ...mudarEstado(card, 'fila'));
  despachar();
}

/**
 * Comentário de uma pessoa. Com pergunta em aberto, é a resposta dela.
 * `confirma`: ela só aceitou o que a equipe já está fazendo, então ninguém precisa parar.
 * `pergunta`: escolheu uma opção daquela pergunta, e só ela fica respondida.
 */
export function comentarComoPessoa(card: Card, texto: string, prints: Print[], { autor = 'Você', confirma = false, pergunta }: { autor?: string; confirma?: boolean; pergunta?: string } = {}): void {
  if (!texto.trim() && !prints.length) throw new ErroDaEquipe(400, 'escreva algo ou anexe uma imagem');
  const perguntas = perguntasAbertas(card).filter((p) => !pergunta || p.id === pergunta);
  for (const p of perguntas) delete p.aberta;
  comentar(card, { autor, tipo: perguntas.length ? 'resposta' : 'comentario', texto: texto.trim(), prints });
  if (confirma && card.estado === 'esperando') return seguirSemResposta(card);
  if (!perguntas.length || confirma) return;
  if (publicacoes.has(card.id)) {
    comentar(card, { autor: 'Sistema', tipo: 'sistema', texto: 'A resposta chegou durante a publicação, que segue. Se ela muda algo, arraste o card para o Orquestrador depois.' });
    return;
  }
  const imagens = prints.map((p) => caminhoDoPrint(card.id, p.arquivo)).filter(Boolean);
  const resposta = [texto.trim(), ...(imagens.length ? [`Imagens (abra com Read):\n${imagens.join('\n')}`] : [])].filter(Boolean).join('\n\n');
  encaminharResposta(card, perguntas, recadoDaResposta(perguntas, resposta));
  despachar();
}

/** Leva a resposta a quem perguntou. Se a etapa dele já passou, o Orquestrador confere se algo muda. */
function encaminharResposta(card: Card, perguntas: Comentario[], recado: string): void {
  const andando = card.estado === 'fila' || card.estado === 'rodando';
  const chaves = card.coluna === 'orquestrador' ? ['missao'] : perguntas.flatMap((p) => (p.chave && card.retomadas[p.chave] ? [p.chave] : []));
  for (const chave of chaves) {
    const r = card.retomadas[chave];
    // Sem sessão aberta, a etapa ainda vai começar e lê a resposta na conversa do card.
    if (r?.sessao) r.recado = [r.recado, recado].filter(Boolean).join('\n\n');
  }
  const passou = ['desenvolvimento', 'testes', 'aprovacao'].includes(card.coluna) && perguntas.some((p) => !p.chave || !chaves.includes(p.chave));
  if (passou && (andando || card.coluna === 'aprovacao')) {
    interromper(card, 'resposta');
    card.conferencia = { recado, voltarPara: card.coluna };
    delete card.retomadas.missao;
    salvarCard(card, ...mudarColuna(card, 'orquestrador'), ...mudarEstado(card, 'fila'));
  } else if (andando && chaves.length) {
    interromper(card, 'resposta', chaves);
    salvarCard(card, ...mudarEstado(card, card.coluna === 'desenvolvimento' ? estadoDoDesenvolvimento(card) : 'fila'));
  } else if (card.estado === 'esperando') {
    // A resposta que faltava chegou: a etapa continua da mesma conversa.
    salvarCard(card, ...mudarEstado(card, 'fila'));
  } else salvarCard(card);
}

/** Quem pediu mandou seguir sem responder: o Orquestrador escolhe e conta qual foi. */
function seguirSemResposta(card: Card): void {
  const r = card.retomadas.missao;
  if (r?.sessao) r.recado = [r.recado, SIGA_SEM_RESPOSTA].filter(Boolean).join('\n\n');
  salvarCard(card, ...mudarEstado(card, 'fila'));
  despachar();
}

export async function removerCard(card: Card): Promise<void> {
  if (publicacoes.has(card.id)) throw new ErroDaEquipe(409, 'este card está sendo publicado agora. Espere terminar');
  interromper(card);
  card.estado = 'parado';
  await Promise.all(doCard(card.id).map((a) => terminos.get(a.id)));
  const projeto = listarProjetos().find((p) => p.id === card.projetoId);
  if (projeto) await limparDisco(projeto, card);
  apagarCard(card);
}

/** Cria o card que clona, mapeia e deixa o projeto rodando. */
export function prepararAmbiente(projeto: Projeto): Card {
  const aberto = listarCards().find((c) => c.tipo === 'ambiente' && c.projetoId === projeto.id && c.coluna !== 'concluido');
  if (aberto) {
    if (aberto.estado === 'erro' || aberto.estado === 'parado') tentarDeNovo(aberto);
    return aberto;
  }
  const card = criarCard(
    { titulo: `Mapear e preparar o ambiente: ${projeto.nome}`, descricao: 'Clonar os repositórios, entender o projeto e deixar o ambiente de teste funcionando.', projetoId: projeto.id, prioridade: 'alta' },
    'sistema',
    'ambiente',
  );
  definirAmbiente(projeto.id, 'preparando');
  salvarCard(card, ...mudarColuna(card, 'testes'), ...mudarEstado(card, 'fila'));
  despachar();
  return card;
}

export async function removerProjeto(projeto: Projeto): Promise<void> {
  const abertos = listarCards().filter((c) => c.projetoId === projeto.id);
  if (abertos.some((c) => c.tipo === 'tarefa')) throw new ErroDaEquipe(409, 'apague os cards deste projeto antes de apagar o projeto');
  for (const c of abertos) await removerCard(c);
  await apagarPastaDoProjeto(projeto);
  apagarProjeto(projeto.id);
}

// ---------------------------------------------------------------------------
// Tela ao vivo
// ---------------------------------------------------------------------------

export interface EventoAoVivo {
  execucao: string;
  membro: string;
  card: string;
  evento: EventoDaExecucao;
}
const ouvintesAoVivo = new Set<(e: EventoAoVivo) => void>();

export function ouvirAoVivo(f: (e: EventoAoVivo) => void): () => void {
  ouvintesAoVivo.add(f);
  return () => ouvintesAoVivo.delete(f);
}

const MAX_CONCLUIDOS = 60;

function resumoDoCard(c: Card) {
  const comPrint = [...c.comentarios].reverse().find((x) => x.prints?.length);
  return {
    id: c.id,
    numero: c.numero,
    tipo: c.tipo,
    titulo: c.titulo,
    projetoId: c.projetoId,
    prioridade: c.prioridade,
    coluna: c.coluna,
    estado: c.estado,
    perguntas: perguntasAbertas(c).map((p) => ({ id: p.id, autor: p.autor, ...(p.para ? { para: p.para } : {}) })),
    motivo: c.motivo?.slice(0, 240),
    ordem: c.ordem,
    origem: c.origem,
    rodada: c.rodada,
    atualizadoEm: c.atualizadoEm,
    subtarefas: c.subtarefas.map((s) => ({ papel: s.papel, status: s.status })),
    comentarios: c.comentarios.length,
    prints: c.comentarios.reduce((n, x) => n + (x.prints?.length ?? 0), 0),
    ultimoPrint: comPrint?.prints?.at(-1)?.arquivo ?? null,
    risco: c.missao?.risco ?? null,
    vigia: c.vigia ? { situacao: c.vigia.situacao, detalhe: c.vigia.detalhe ?? null } : null,
    comecaSozinho: Boolean(c.iniciarEm),
    rotina: c.rotina ?? null,
    aPublicar: aPublicar(c).map(({ nome, alvo }) => ({ nome, alvo: alvo ?? 'main' })),
  };
}

export function quadro() {
  const todos = listarCards();
  const concluidos = todos.filter((c) => c.coluna === 'concluido').sort((a, b) => b.atualizadoEm.localeCompare(a.atualizadoEm));
  const visiveis = [...todos.filter((c) => c.coluna !== 'concluido'), ...concluidos.slice(0, MAX_CONCLUIDOS)];
  return {
    claude: claudePronto(),
    uso: painelDosAgentes().assinatura,
    maxSimultaneos: config.equipeMaxSimultaneos,
    semFolga,
    projetos: listarProjetos().map((p) => ({ ...p, variaveis: nomesDasVariaveis(p.id) })),
    cards: visiveis.map(resumoDoCard).sort((a, b) => a.ordem - b.ordem),
    concluidosOcultos: Math.max(0, concluidos.length - MAX_CONCLUIDOS),
    papeis: [...papeis.values()],
    equipe: membros().map((m) => {
      const a = [...andamento.values()].find((x) => x.membro.id === m.id);
      const card = a && todos.find((c) => c.id === a.cardId);
      return {
        ...m,
        trabalho: a && card ? { execucao: a.id, cardId: card.id, numero: card.numero, titulo: card.titulo, desde: a.desde, atividade: a.atividade ?? null } : null,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Liga e desliga
// ---------------------------------------------------------------------------

export async function iniciarEquipe(): Promise<void> {
  desligando = false;
  await iniciarLoja();
  await iniciarWebhooks();
  if (executar === executarAgenteDaEquipe && !printDisponivel()) {
    console.warn('[equipe] os-devs-print não está no PATH: o Tester não vai conseguir tirar prints.');
  }
  retomarInterrompidos();
  soltarQuemEsperava();
  ligada = true;
  relogio = setInterval(() => {
    comecarSozinhos();
    despachar();
  }, 15_000);
  relogio.unref();
  relogioDaVigia = setInterval(() => void vigiar(), 30_000);
  relogioDaVigia.unref();
  // Aprovados que o servidor deixou no meio do caminho: publicar de novo não repete o que já entrou.
  for (const card of listarCards()) {
    if (card.vigia?.situacao === 'desfazendo') {
      const { detalhe } = card.vigia;
      try {
        desfazerPublicacao(card, detalhe ?? 'Algo falhou depois da publicação.');
      } catch (err) {
        salvarCard(card, ...mudarEstado(card, 'erro', (err as Error).message));
      }
      continue;
    }
    if (card.coluna !== 'aprovacao' || card.estado !== 'rodando') continue;
    try {
      publicarAprovado(card);
    } catch (err) {
      salvarCard(card, ...mudarEstado(card, 'erro', (err as Error).message));
    }
  }
  despachar();
}

/** O servidor caiu ou fez deploy no meio: o que estava rodando volta para a fila. */
function retomarInterrompidos(): void {
  for (const card of listarCards()) {
    if (card.coluna === 'aprovacao' || card.vigia?.situacao === 'desfazendo') continue; // era uma publicação (ou a volta dela): quem retoma é o iniciarEquipe
    const presas = card.execucoes.filter((e) => e.status === 'rodando' || (e.status === 'interrompida' && card.estado === 'rodando' && e === card.execucoes.at(-1)));
    if (!presas.length && card.estado !== 'rodando') continue;
    let demais = false;
    for (const e of presas) {
      e.status = 'interrompida';
      e.fim ??= new Date().toISOString();
      const r = card.retomadas[e.chave];
      if (r && ++r.reinicios > MAX_REINICIOS) demais = true;
    }
    for (const s of card.subtarefas) if (s.status === 'rodando') s.status = 'pendente';
    if (card.estado !== 'rodando') salvarCard(card);
    else if (demais) salvarCard(card, ...mudarEstado(card, 'erro', `o servidor reiniciou ${MAX_REINICIOS + 1} vezes no meio desta etapa`));
    else salvarCard(card, ...mudarEstado(card, 'fila'));
  }
}

/** Até a versão anterior, uma pergunta parava o card. Agora a equipe segue, e a pergunta continua aberta. */
function soltarQuemEsperava(): void {
  const esperava = (x: { estado?: string; status?: string }) => (x.estado ?? x.status) === 'aguardando';
  for (const card of listarCards()) {
    const subs = card.subtarefas.filter(esperava);
    if (!esperava(card) && !subs.length) continue;
    const chaves = subs.length ? subs.map((s) => s.id) : [card.tipo === 'ambiente' ? 'ambiente' : card.coluna === 'orquestrador' ? 'missao' : 'teste'];
    const pergunta = [...card.comentarios].reverse().find((c) => c.tipo === 'pergunta');
    if (pergunta) Object.assign(pergunta, { aberta: true, chave: chaves[0] });
    for (const chave of chaves) (card.retomadas[chave] ??= { reinicios: 0, inicio: new Date().toISOString() }).recado = SIGA_SEM_ESPERAR;
    for (const s of subs) s.status = 'pendente';
    salvarCard(card, ...mudarEstado(card, 'fila'));
  }
}

export async function pararEquipe(): Promise<void> {
  desligando = true;
  ligada = false;
  clearInterval(relogio);
  clearInterval(relogioDaVigia);
  for (const a of andamento.values()) {
    a.interrompido ??= 'desligando';
    a.abort.abort();
  }
  for (const p of publicacoes.values()) p.abort();
  await Promise.allSettled([...terminos.values()]);
  pararWebhooks();
  await esperarGravacoes();
}
