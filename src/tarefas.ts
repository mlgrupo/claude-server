// =============================================================================
// O mapa das tarefas: tudo o que está aberto na Esteira do HofOS, mais o que foi
// entregue nos últimos dias. É o que o estagiário do Slack sabe.
//
// Fala com o HofOS pelo MCP dele, com a chave do próprio estagiário. Mesmo que a
// chave permita mais, daqui só saem as chamadas de FERRAMENTAS. A pesquisa
// (src/pesquisa.ts) lê mais coisas, e só lê.
// =============================================================================

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const FERRAMENTAS = {
  buscar: 'buscar_tasks_da_esteira',
  ver: 'ver_task_da_esteira',
  criar: 'criar_task_na_esteira',
  comentar: 'comentar_task',
  erros: 'ultimos_erros_do_sistema',
} as const;

type Ferramenta = (typeof FERRAMENTAS)[keyof typeof FERRAMENTAS];
export type ChamarHofOS = (ferramenta: Ferramenta, argumentos: Record<string, unknown>) => Promise<unknown>;

export interface Pessoa {
  nome: string;
  email: string;
}

export interface Tarefa {
  codigo: string;
  titulo: string;
  area: string;
  status: string;
  categoria: string;
  statusDesde: string | null;
  responsaveis: Pessoa[];
  etiquetas: string[];
  prioridade: string | null;
  prazo: string | null;
  url: string;
}

export interface Mapa {
  atualizadoEm: number;
  abertas: Tarefa[];
  entregues: Tarefa[];
}

export const CODIGO_DE_TAREFA = /(?<![\w=/-])[A-Z]{2,5}-\d{1,6}(?![\w-])/g;
export const DIAS_DE_ENTREGUES = 7;

const ABERTAS = ['BACKLOG', 'A_FAZER', 'EM_ANDAMENTO', 'REVISAO'];
const NOME_DA_AREA: Record<string, string> = { HOF: 'HofOS (o sistema)', INF: 'Infraestrutura', GER: 'Geral', MPP: 'MPP' };
/** Teto de páginas de 50: 1.500 abertas e 500 entregues. */
const MAX_PAGINAS_ABERTAS = 30;
const MAX_PAGINAS_ENTREGUES = 10;
/** Conta de serviço do HofOS (tarefas criadas por integração): não é uma pessoa. */
const CONTA_DE_SERVICO = 'admin@reconecta.com.br';

// ---------------------------------------------------------------------------
// HofOS
// ---------------------------------------------------------------------------

/** Uma conexão por lote de consultas: abre, usa e fecha. Quem usa o cliente direto decide o que pode chamar. */
export async function comClienteDoHofOS<T>(url: string, token: string, usar: (cliente: Client) => Promise<T>): Promise<T> {
  const cliente = new Client({ name: 'os-devs-estagiario', version: '1.0.0' });
  const transporte = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  try {
    await cliente.connect(transporte, { timeout: 20_000 });
    return await usar(cliente);
  } finally {
    await cliente.close().catch(() => undefined);
  }
}

/** Uma chamada, com o texto da resposta e o conteúdo estruturado, se vier. */
export async function chamarFerramenta(cliente: Client, ferramenta: string, argumentos: Record<string, unknown>): Promise<{ texto: string; dados: unknown }> {
  const r = await cliente.callTool({ name: ferramenta, arguments: argumentos }, undefined, { timeout: 30_000 });
  const texto = (Array.isArray(r.content) ? (r.content as Array<{ type: string; text?: string }>) : [])
    .map((b) => (b.type === 'text' ? (b.text ?? '') : ''))
    .join('');
  if (r.isError) throw new Error(`HofOS recusou ${ferramenta}: ${texto.slice(0, 300)}`);
  return { texto, dados: r.structuredContent };
}

export function comHofOS<T>(url: string, token: string, usar: (chamar: ChamarHofOS) => Promise<T>): Promise<T> {
  return comClienteDoHofOS(url, token, (cliente) =>
    usar(async (ferramenta, argumentos) => {
      const { texto, dados } = await chamarFerramenta(cliente, ferramenta, argumentos);
      return dados ?? JSON.parse(texto);
    }),
  );
}

function lerTarefa(v: unknown): Tarefa | undefined {
  const t = (v ?? {}) as Record<string, unknown>;
  if (typeof t.codigo !== 'string' || typeof t.titulo !== 'string') return undefined;
  const textoOuNulo = (x: unknown) => (typeof x === 'string' && x ? x : null);
  return {
    codigo: t.codigo,
    titulo: t.titulo,
    area: textoOuNulo(t.area) ?? t.codigo.split('-')[0],
    status: textoOuNulo(t.status) ?? '',
    categoria: textoOuNulo(t.categoria) ?? '',
    statusDesde: textoOuNulo(t.statusDesde),
    responsaveis: (Array.isArray(t.responsaveis) ? (t.responsaveis as Pessoa[]) : [])
      .filter((p) => typeof p?.nome === 'string' && p.email !== CONTA_DE_SERVICO)
      .map((p) => ({ nome: p.nome, email: String(p.email ?? '') })),
    etiquetas: Array.isArray(t.etiquetas) ? t.etiquetas.filter((e): e is string => typeof e === 'string') : [],
    prioridade: textoOuNulo(t.prioridade),
    prazo: textoOuNulo(t.prazo)?.slice(0, 10) ?? null,
    url: textoOuNulo(t.url) ?? '',
  };
}

async function buscarTodas(chamar: ChamarHofOS, filtros: Record<string, unknown>, maxPaginas: number): Promise<Tarefa[]> {
  const achadas = new Map<string, Tarefa>();
  let cursor: string | undefined;
  for (let pagina = 0; pagina < maxPaginas; pagina++) {
    const r = (await chamar(FERRAMENTAS.buscar, { ...filtros, porPagina: 50, ...(cursor ? { cursor } : {}) })) as {
      itens?: unknown[];
      proximoCursor?: string | null;
    };
    if (!Array.isArray(r?.itens)) throw new Error('resposta inesperada do HofOS ao listar as tarefas');
    for (const item of r.itens) {
      const t = lerTarefa(item);
      if (t) achadas.set(t.codigo, t);
    }
    if (!r.proximoCursor) return [...achadas.values()];
    cursor = r.proximoCursor;
  }
  console.warn(`[tarefas] a busca passou de ${maxPaginas * 50} tarefas: o mapa ficou incompleto`);
  return [...achadas.values()];
}

function oculta(t: Pick<Tarefa, 'etiquetas'>, etiquetasOcultas: string[]): boolean {
  return t.etiquetas.some((e) => etiquetasOcultas.includes(e.toLowerCase()));
}

export async function montarMapa(chamar: ChamarHofOS, etiquetasOcultas: string[], agora = Date.now()): Promise<Mapa> {
  const desde = new Date(agora - DIAS_DE_ENTREGUES * 86_400_000).toISOString();
  // Por código (e não por atualização): quem muda no meio da leitura não pula de página.
  const ordem = { ordenarPor: 'codigo', ordem: 'asc' };
  const abertas = await buscarTodas(chamar, { categoria: ABERTAS, ...ordem }, MAX_PAGINAS_ABERTAS);
  const mexidas = await buscarTodas(chamar, { categoria: 'CONCLUIDO', atualizadaDesde: desde, ...ordem }, MAX_PAGINAS_ENTREGUES);
  return {
    atualizadoEm: agora,
    abertas: abertas.filter((t) => !oculta(t, etiquetasOcultas)),
    // Comentário em tarefa antiga também conta como atualização: vale a data em que ela foi concluída.
    entregues: mexidas.filter((t) => (t.statusDesde ?? '') >= desde && !oculta(t, etiquetasOcultas)),
  };
}

/** Concluídas há pouco, com esta etiqueta: código → desde quando. */
export async function tarefasProntas(chamar: ChamarHofOS, etiqueta: string, agora = Date.now()): Promise<Map<string, string>> {
  const atualizadaDesde = new Date(agora - DIAS_DE_ENTREGUES * 86_400_000).toISOString();
  const prontas = await buscarTodas(chamar, { categoria: 'CONCLUIDO', etiqueta, atualizadaDesde, ordenarPor: 'codigo', ordem: 'asc' }, MAX_PAGINAS_ENTREGUES);
  return new Map(prontas.map((t) => [t.codigo, t.statusDesde ?? '']));
}

/** O que está escrito dentro da tarefa, para explicar com contexto. Undefined: não existe ou é restrita. */
export async function detalharTarefa(chamar: ChamarHofOS, codigo: string, etiquetasOcultas: string[]): Promise<string | undefined> {
  let bruto: Record<string, unknown>;
  try {
    bruto = (await chamar(FERRAMENTAS.ver, { ref: codigo })) as Record<string, unknown>;
  } catch (err) {
    console.warn(`[tarefas] não abriu ${codigo}: ${(err as Error).message}`);
    return undefined;
  }
  const t = lerTarefa(bruto);
  if (!t || oculta(t, etiquetasOcultas)) return undefined;
  const comentarios = (Array.isArray(bruto.comentarios) ? (bruto.comentarios as Array<Record<string, unknown>>) : [])
    .filter((c) => c.removido !== true && typeof c.corpo === 'string')
    .sort((a, b) => String(b.criadoEm ?? '').localeCompare(String(a.criadoEm ?? '')))
    .slice(0, 3)
    .map((c) => `- em ${dataCurta(String(c.criadoEm ?? ''))}: ${cortar(String(c.corpo), 900)}`);
  return semSegredos(
    [
      linhaDaTarefa(t),
      `Descrição: ${cortar(typeof bruto.descricao === 'string' ? bruto.descricao : '', 3_000) || '(vazia)'}`,
      ...(comentarios.length ? ['Últimos comentários:', ...comentarios] : []),
    ].join('\n'),
  );
}

export interface TarefaCriada {
  codigo: string;
  url: string;
}

/**
 * Cria a task. `desde` vem quando uma tentativa anterior pode ter criado sem
 * responder: antes de criar de novo, procura a mesma task nascida desde então.
 */
export async function criarTarefa(
  chamar: ChamarHofOS,
  dados: { titulo: string; responsaveis: string[] } & Record<string, unknown>,
  desde?: string,
): Promise<TarefaCriada> {
  if (desde) {
    const r = (await chamar(FERRAMENTAS.buscar, { criadaDesde: desde, responsavel: dados.responsaveis, area: dados.area, porPagina: 50 })) as { itens?: unknown[] };
    const igual = (r?.itens ?? []).map(lerTarefa).find((t) => t?.titulo === dados.titulo);
    if (igual) return { codigo: igual.codigo, url: igual.url };
  }
  const r = (await chamar(FERRAMENTAS.criar, dados)) as Record<string, unknown>;
  for (const v of [r, r?.task, r?.tarefa] as Array<Record<string, unknown> | undefined>) {
    if (typeof v?.codigo === 'string') return { codigo: v.codigo, url: typeof v.url === 'string' ? v.url : '' };
  }
  throw new Error('o HofOS não devolveu o código da tarefa criada');
}

// ---------------------------------------------------------------------------
// O mapa em texto, para o modelo ler
// ---------------------------------------------------------------------------

export function hojeEmSaoPaulo(agora = Date.now()): string {
  return new Date(agora).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
}

/** Aceita data pura (2026-12-20) ou instante ISO, que vira o dia em São Paulo. */
function dataCurta(iso: string): string {
  const dia = iso.length > 10 && !Number.isNaN(Date.parse(iso)) ? hojeEmSaoPaulo(Date.parse(iso)) : iso;
  const [a, m, d] = dia.split('-');
  return a && m && d ? `${d}/${m}/${a}` : 'data desconhecida';
}

function cortar(s: string, max: number): string {
  const limpo = s.replace(/\s+/g, ' ').trim();
  return limpo.length > max ? `${limpo.slice(0, max)}…` : limpo;
}

/** Chaves, tokens e CPF que alguém tenha colado na tarefa não chegam ao modelo nem ao Slack. */
export function semSegredos(s: string): string {
  return s
    .replace(/\b(?:sk|pk|xox[a-z]|xapp|ghp|gho|github_pat|glpat|hofos|whsec|AKIA|AIza)[-_A-Za-z0-9]{12,}/g, '[removido]')
    .replace(/\beyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]+)?/g, '[removido]')
    .replace(/\b(senha|password)(\s*[:=]\s*)\S{4,}/gi, '$1$2[removido]')
    // "palavra-chave: agenda" não é segredo: aqui o valor precisa ter algum número.
    .replace(/\b(token|secret|api[ _-]?key|chave)(\s*[:=]\s*)(?=\S*\d)\S{6,}/gi, '$1$2[removido]')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '[CPF removido]');
}

function atrasada(t: Tarefa, hoje: string): boolean {
  return t.categoria !== 'CONCLUIDO' && t.prazo !== null && t.prazo < hoje;
}

export function linhaDaTarefa(t: Tarefa, hoje = hojeEmSaoPaulo()): string {
  return [
    t.codigo,
    cortar(t.titulo, 220),
    `${t.status}${t.statusDesde ? ` desde ${dataCurta(t.statusDesde)}` : ''}`,
    t.responsaveis.length ? t.responsaveis.map((p) => p.nome).join(', ') : 'sem pessoa definida',
    ...(t.prioridade && t.prioridade !== 'NORMAL' ? [`prioridade ${t.prioridade.toLowerCase()}`] : []),
    ...(t.prazo ? [`prazo ${dataCurta(t.prazo)}${atrasada(t, hoje) ? ' (ATRASADA)' : ''}`] : []),
  ].join(' | ');
}

/** Contas feitas aqui, em código: o modelo erra quando precisa contar centenas de linhas. */
function contagens(mapa: Mapa, hoje: string): string {
  const conta = (lista: Tarefa[]) => {
    const n = (c: string) => lista.filter((t) => t.categoria === c).length;
    return [
      `${lista.length} abertas`,
      `${n('EM_ANDAMENTO')} em andamento`,
      `${n('REVISAO')} em revisão`,
      `${n('A_FAZER')} a fazer`,
      `${n('BACKLOG')} no backlog`,
      `${lista.filter((t) => atrasada(t, hoje)).length} atrasadas`,
    ].join(', ');
  };
  const areas = [...new Set([...mapa.abertas, ...mapa.entregues].map((t) => t.area))].sort();
  const pessoas = [...new Set(mapa.abertas.flatMap((t) => t.responsaveis.map((p) => p.nome)))].sort((a, b) => a.localeCompare(b));
  return [
    `Total: ${conta(mapa.abertas)}, ${mapa.entregues.length} entregues nos últimos ${DIAS_DE_ENTREGUES} dias`,
    ...areas.map(
      (a) =>
        `Área ${NOME_DA_AREA[a] ?? a}: ${conta(mapa.abertas.filter((t) => t.area === a))}, ${mapa.entregues.filter((t) => t.area === a).length} entregues`,
    ),
    ...pessoas.map((p) => `${p}: ${conta(mapa.abertas.filter((t) => t.responsaveis.some((r) => r.nome === p)))}`),
    `Sem pessoa definida: ${conta(mapa.abertas.filter((t) => t.responsaveis.length === 0))}`,
  ].join('\n');
}

export function mapaEmTexto(mapa: Mapa, agora = Date.now()): string {
  const hoje = hojeEmSaoPaulo(agora);
  const areas = [...new Set(mapa.abertas.map((t) => t.area))].sort();
  return semSegredos(
    [
      ...areas.flatMap((a) => [
        `## Tarefas abertas: ${NOME_DA_AREA[a] ?? a}`,
        ...mapa.abertas.filter((t) => t.area === a).map((t) => linhaDaTarefa(t, hoje)),
        '',
      ]),
      `## Entregues nos últimos ${DIAS_DE_ENTREGUES} dias`,
      ...mapa.entregues.map((t) => linhaDaTarefa(t, hoje)),
      '',
      '## Contagem pronta',
      contagens(mapa, hoje),
    ].join('\n'),
  );
}

/** Quem está perguntando, na equipe da Esteira: pelo e-mail ou, se os domínios forem outros, pelo nome. */
export function acharPessoa(quem: { nome: string; email?: string }, mapa: Mapa): string | undefined {
  const pessoas = [...new Map([...mapa.abertas, ...mapa.entregues].flatMap((t) => t.responsaveis).map((p) => [p.nome, p])).values()];
  const usuario = (email: string) => email.toLowerCase().split('@')[0];
  if (quem.email) {
    const pelaConta = pessoas.filter((p) => p.email && usuario(p.email) === usuario(quem.email as string));
    if (pelaConta.length === 1) return pelaConta[0].nome;
  }
  const pontas = (nome: string) => {
    const partes = nome.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/\s+/).filter(Boolean);
    return partes.length > 1 ? `${partes[0]} ${partes[partes.length - 1]}` : '';
  };
  const alvo = pontas(quem.nome);
  const peloNome = alvo ? pessoas.filter((p) => pontas(p.nome) === alvo) : [];
  return peloNome.length === 1 ? peloNome[0].nome : undefined;
}
