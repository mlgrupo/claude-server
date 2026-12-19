// =============================================================================
// Webhooks do kanban.
//
// Entrada: outro sistema cria um card com POST /api/webhooks/kanban, usando um
// token próprio (só serve para isso). O card sempre nasce no Backlog: quem
// decide pôr a equipe para trabalhar é uma pessoa, arrastando.
//
// Saída: cada atualização vira um POST assinado para os destinos cadastrados,
// na ordem em que aconteceu, com novas tentativas. A fila fica no disco.
// =============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assinarLink } from '../auth.js';
import { config } from '../config.js';
import { RAIZ, acharPorExternoId, acharProjeto, criarCard, gravar, listarProjetos, ouvirMudancas } from './loja.js';
import { ErroDaEquipe, NOME_DA_COLUNA, type Card, type Comentario, type Mudanca, type Projeto } from './tipos.js';

interface Destino {
  id: string;
  nome: string;
  url: string;
  /** Assina cada envio (HMAC-SHA256); mostrado só para quem está logado. */
  segredo: string;
  ativo: boolean;
}

interface Envio {
  id: string;
  destinoId: string;
  evento: string;
  corpo: string;
  criadoEm: string;
  tentativas: number;
  proximaEm: number;
}

interface Registro {
  id: string;
  destinoId: string;
  evento: string;
  card?: number;
  em: string;
  ok: boolean;
  detalhe: string;
}

interface Estado {
  token: string;
  destinos: Destino[];
  pendentes: Envio[];
  ultimos: Registro[];
}

const ARQUIVO = path.join(RAIZ, 'integracoes.json');
const ESPERAS_MS = [0, 10_000, 60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
const MAX_PENDENTES = 2000;
const LIMITE_MS = 15_000;
const LINK_DO_PRINT_VALE_MS = 7 * 24 * 60 * 60_000;

let estado: Estado = { token: '', destinos: [], pendentes: [], ultimos: [] };
const enviando = new Set<string>();
let relogio: NodeJS.Timeout | undefined;
let pararDeOuvir: (() => void) | undefined;

const salvar = () => void gravar(ARQUIVO, () => JSON.stringify(estado, null, 2), 0o600);
const novoToken = () => `hbk_${crypto.randomBytes(24).toString('base64url')}`;

export async function iniciarWebhooks(): Promise<void> {
  pararWebhooks();
  try {
    estado = { ...estado, ...(JSON.parse(await fs.readFile(ARQUIVO, 'utf8')) as Estado) };
  } catch {
    estado = { token: novoToken(), destinos: [], pendentes: [], ultimos: [] };
    salvar();
  }
  pararDeOuvir = ouvirMudancas(enfileirar);
  relogio = setInterval(despachar, 5_000);
  relogio.unref();
  despachar();
}

export function pararWebhooks(): void {
  clearInterval(relogio);
  pararDeOuvir?.();
  pararDeOuvir = undefined;
}

// ---------------------------------------------------------------------------
// Configuração (tela Integrações)
// ---------------------------------------------------------------------------

export function verIntegracoes() {
  return {
    entrada: { caminho: '/api/webhooks/kanban', url: config.appUrl ? `${config.appUrl}/api/webhooks/kanban` : null, token: estado.token },
    destinos: estado.destinos.map((d) => ({ ...d, pendentes: estado.pendentes.filter((p) => p.destinoId === d.id).length })),
    ultimos: estado.ultimos,
  };
}

export function trocarToken(): void {
  estado.token = novoToken();
  salvar();
}

function lerUrl(v: unknown): string {
  try {
    const u = new URL(String(v ?? '').trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    // cai no erro abaixo
  }
  throw new ErroDaEquipe(400, 'o endereço do webhook precisa ser uma URL http(s) completa');
}

export function criarDestino(dados: Record<string, unknown>): void {
  if (estado.destinos.length >= 20) throw new ErroDaEquipe(400, 'no máximo 20 destinos');
  const url = lerUrl(dados.url);
  estado.destinos.push({
    id: crypto.randomUUID(),
    nome: String(dados.nome ?? '').trim().slice(0, 80) || new URL(url).hostname,
    url,
    segredo: crypto.randomBytes(24).toString('base64url'),
    ativo: true,
  });
  salvar();
}

function obterDestino(id: string): Destino {
  const d = estado.destinos.find((x) => x.id === id);
  if (!d) throw new ErroDaEquipe(404, 'destino não encontrado');
  return d;
}

export function editarDestino(id: string, dados: Record<string, unknown>): void {
  const d = obterDestino(id);
  if (dados.url !== undefined) d.url = lerUrl(dados.url);
  if (typeof dados.nome === 'string' && dados.nome.trim()) d.nome = dados.nome.trim().slice(0, 80);
  if (typeof dados.ativo === 'boolean') d.ativo = dados.ativo;
  salvar();
}

export function apagarDestino(id: string): void {
  obterDestino(id);
  estado.destinos = estado.destinos.filter((d) => d.id !== id);
  estado.pendentes = estado.pendentes.filter((p) => p.destinoId !== id);
  salvar();
}

export async function testarDestino(id: string): Promise<{ ok: boolean; detalhe: string }> {
  const d = obterDestino(id);
  const corpo = { id: crypto.randomUUID(), evento: 'teste', em: new Date().toISOString(), mensagem: 'Teste do webhook do OS-Devs.' };
  const r = await postar(d, corpo.id, corpo.evento, JSON.stringify(corpo));
  registrar({ id: corpo.id, destinoId: d.id, evento: 'teste', em: corpo.em, ...r });
  return r;
}

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

export function tokenDoWebhookValido(enviado: string | undefined): boolean {
  if (!enviado || !estado.token) return false;
  const h = (s: string) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(h(enviado), h(estado.token));
}

const primeiro = (b: Record<string, unknown>, ...nomes: string[]): unknown => {
  for (const n of nomes) if (b[n] !== undefined && b[n] !== null && b[n] !== '') return b[n];
  return undefined;
};
const comoTexto = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** Cria o card no Backlog. O mesmo externoId no mesmo projeto devolve o card que já existe. */
export function receberCard(corpo: unknown): { card: Card; novo: boolean } {
  const b = (corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {}) as Record<string, unknown>;
  const titulo = comoTexto(primeiro(b, 'titulo', 'title', 'nome', 'name', 'assunto'));
  if (!titulo.trim()) throw new ErroDaEquipe(422, 'falta o campo "titulo"');
  const ref = comoTexto(primeiro(b, 'projeto', 'projetoId', 'project'));
  const projeto = acharProjeto(ref);
  if (!projeto) {
    const validos = listarProjetos().map((p) => p.id).join(', ') || 'nenhum projeto cadastrado ainda';
    throw new ErroDaEquipe(422, `${ref ? `projeto "${ref.slice(0, 80)}" não existe` : 'falta o campo "projeto"'}. Projetos: ${validos}`);
  }
  const externoId = comoTexto(primeiro(b, 'externoId', 'externalId', 'external_id')).slice(0, 200) || undefined;
  const repetido = externoId ? acharPorExternoId(projeto.id, externoId) : undefined;
  if (repetido) return { card: repetido, novo: false };
  const links = primeiro(b, 'links', 'anexos');
  const lista = Array.isArray(links) ? links.map(comoTexto).filter(Boolean).slice(0, 30) : [];
  const descricao = [comoTexto(primeiro(b, 'descricao', 'description', 'texto', 'body')), lista.length ? `Links:\n${lista.map((l) => `- ${l}`).join('\n')}` : '']
    .filter(Boolean)
    .join('\n\n');
  const autor = comoTexto(primeiro(b, 'autor', 'author')).slice(0, 80);
  const card = criarCard({ titulo, descricao, projetoId: projeto.id, prioridade: primeiro(b, 'prioridade', 'priority'), externoId, autor }, 'webhook');
  return { card, novo: true };
}

// ---------------------------------------------------------------------------
// Saída
// ---------------------------------------------------------------------------

export function cardParaWebhook(card: Card, projeto: Projeto | undefined) {
  return {
    id: card.id,
    numero: card.numero,
    tipo: card.tipo,
    titulo: card.titulo,
    descricao: card.descricao,
    projeto: { id: card.projetoId, nome: projeto?.nome ?? card.projetoId },
    prioridade: card.prioridade,
    coluna: card.coluna,
    colunaNome: NOME_DA_COLUNA[card.coluna],
    estado: card.estado,
    motivo: card.motivo ?? null,
    externoId: card.externoId ?? null,
    origem: card.origem,
    rodada: card.rodada,
    entrega: card.entrega ?? null,
    url: config.appUrl ? `${config.appUrl}/#/tarefas/${card.numero}` : null,
    criadoEm: card.criadoEm,
    atualizadoEm: card.atualizadoEm,
  };
}

/** Prints saem como links assinados que valem 7 dias (quem recebe não tem login). */
export function linkDoPrint(cardId: string, arquivo: string): string {
  const caminho = `/prints/${cardId}/${arquivo}`;
  return `${config.appUrl ?? ''}${caminho}?${assinarLink(caminho, Date.now() + LINK_DO_PRINT_VALE_MS)}`;
}

function dadosPublicos(m: Mudanca, card: Card | undefined): Record<string, unknown> {
  const comentario = m.dados.comentario as Comentario | undefined;
  if (!comentario || !card) return m.dados;
  return {
    ...m.dados,
    comentario: { ...comentario, prints: (comentario.prints ?? []).map((p) => ({ legenda: p.legenda, url: linkDoPrint(card.id, p.arquivo) })) },
  };
}

function enfileirar(m: Mudanca, card: Card | undefined, projeto: Projeto | undefined): void {
  const ativos = estado.destinos.filter((d) => d.ativo);
  if (!ativos.length) return;
  const em = new Date().toISOString();
  // O retrato do card é o do momento da mudança, não o do envio.
  const base = {
    evento: m.evento,
    em,
    mudanca: dadosPublicos(m, card),
    ...(card ? { card: cardParaWebhook(card, projeto) } : {}),
    ...(projeto && !card ? { projeto: { id: projeto.id, nome: projeto.nome, ambiente: projeto.ambiente } } : {}),
  };
  for (const d of ativos) {
    const id = crypto.randomUUID();
    estado.pendentes.push({ id, destinoId: d.id, evento: m.evento, corpo: JSON.stringify({ id, ...base }), criadoEm: em, tentativas: 0, proximaEm: Date.now() });
  }
  if (estado.pendentes.length > MAX_PENDENTES) estado.pendentes.splice(0, estado.pendentes.length - MAX_PENDENTES);
  salvar();
  despachar();
}

/** Um envio por vez em cada destino: as atualizações chegam na ordem em que aconteceram. */
function despachar(): void {
  for (const d of estado.destinos) {
    if (!d.ativo || enviando.has(d.id)) continue;
    const envio = estado.pendentes.find((p) => p.destinoId === d.id);
    if (!envio || envio.proximaEm > Date.now()) continue;
    enviando.add(d.id);
    void entregar(d, envio).finally(() => {
      enviando.delete(d.id);
      despachar();
    });
  }
}

async function entregar(d: Destino, envio: Envio): Promise<void> {
  const r = await postar(d, envio.id, envio.evento, envio.corpo);
  envio.tentativas++;
  const desistiu = !r.ok && envio.tentativas >= ESPERAS_MS.length;
  if (r.ok || desistiu) {
    estado.pendentes = estado.pendentes.filter((p) => p.id !== envio.id);
    registrar({
      id: envio.id,
      destinoId: d.id,
      evento: envio.evento,
      card: (JSON.parse(envio.corpo) as { card?: { numero: number } }).card?.numero,
      em: new Date().toISOString(),
      ok: r.ok,
      detalhe: desistiu ? `${r.detalhe} (desistiu depois de ${envio.tentativas} tentativas)` : r.detalhe,
    });
  } else {
    envio.proximaEm = Date.now() + ESPERAS_MS[envio.tentativas];
    salvar();
  }
}

function registrar(r: Registro): void {
  estado.ultimos.unshift(r);
  estado.ultimos.length = Math.min(estado.ultimos.length, 100);
  salvar();
}

const cabecalhos = (prefixo: string, evento: string, id: string, momento: string, assinatura: string) => ({
  [`${prefixo}-Evento`]: evento,
  [`${prefixo}-Id`]: id,
  [`${prefixo}-Momento`]: momento,
  [`${prefixo}-Assinatura`]: `sha256=${assinatura}`,
});

async function postar(d: Destino, id: string, evento: string, corpo: string): Promise<{ ok: boolean; detalhe: string }> {
  const momento = String(Math.floor(Date.now() / 1000));
  const assinatura = crypto.createHmac('sha256', d.segredo).update(`${momento}.${corpo}`).digest('hex');
  try {
    const res = await fetch(d.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(LIMITE_MS),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'OS-Devs-Webhook/1',
        ...cabecalhos('X-OS-Devs', evento, id, momento, assinatura),
        // O nome de antes: quem já recebe os avisos confere a assinatura por estes.
        ...cabecalhos('X-Habblaud', evento, id, momento, assinatura),
      },
      body: corpo,
    });
    await res.body?.cancel();
    return { ok: res.ok, detalhe: `HTTP ${res.status}` };
  } catch (err) {
    const e = err as Error & { cause?: { code?: string } };
    return { ok: false, detalhe: e.name === 'TimeoutError' ? `sem resposta em ${LIMITE_MS / 1000} s` : (e.cause?.code ?? e.message) };
  }
}
