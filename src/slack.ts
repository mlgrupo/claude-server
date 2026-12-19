// O pedaço do Slack que o estagiário usa: conferir a assinatura dos eventos,
// chamar a API e converter texto de um lado para o outro.

import crypto from 'node:crypto';

/** Confere que o pedido veio do Slack (HMAC do corpo cru) e não é um replay antigo. */
export function assinaturaValida(
  segredo: string,
  corpo: Buffer,
  cabecalhos: { carimbo?: string; assinatura?: string },
  agora = Date.now(),
): boolean {
  const { carimbo, assinatura } = cabecalhos;
  if (!carimbo || !assinatura || !/^\d+$/.test(carimbo)) return false;
  if (Math.abs(agora / 1000 - Number(carimbo)) > 300) return false;
  const esperada = Buffer.from(
    `v0=${crypto.createHmac('sha256', segredo).update(`v0:${carimbo}:`).update(corpo).digest('hex')}`,
  );
  const recebida = Buffer.from(assinatura);
  return esperada.length === recebida.length && crypto.timingSafeEqual(esperada, recebida);
}

export interface PerfilDoSlack {
  id: string;
  nome: string;
  email?: string;
  /** Da equipe: não é convidado, nem de outra empresa, nem robô, nem desativado. */
  daEquipe: boolean;
}

export interface MensagemDoSlack {
  user?: string;
  bot_id?: string;
  text?: string;
  ts: string;
  files?: ArquivoDoSlack[];
}

export interface ArquivoDoSlack {
  id: string;
  name?: string;
  mimetype?: string;
  size?: number;
  url_private_download?: string;
  permalink?: string;
}

export interface Slack {
  identidade(): Promise<{ usuario: string; time: string }>;
  perfil(usuario: string): Promise<PerfilDoSlack>;
  /** Quem faz parte de um grupo do Slack (@developers), pelo apelido. Precisa de usergroups:read. */
  grupo(apelido: string): Promise<{ id: string; pessoas: string[] }>;
  /** As mensagens anteriores da conversa, da mais antiga para a mais nova. */
  contexto(canal: string, ts: string, thread: string | undefined): Promise<MensagemDoSlack[]>;
  responder(canal: string, texto: string, thread?: string): Promise<void>;
  reagir(canal: string, ts: string, ligar: boolean, emoji?: string): Promise<void>;
  link(canal: string, ts: string): Promise<string>;
  baixar(url: string, maxBytes: number): Promise<Buffer>;
}

const PERFIL_VALE_MS = 60 * 60_000;
const GRUPO_VALE_MS = 10 * 60_000;

export function criarSlack(token: string, buscar: typeof fetch = fetch): Slack {
  async function chamar<T>(metodo: string, dados: Record<string, string | number | boolean>): Promise<T> {
    for (let tentativa = 0; ; tentativa++) {
      const r = await buscar(`https://slack.com/api/${metodo}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: new URLSearchParams(Object.entries(dados).map(([k, v]) => [k, String(v)])),
        signal: AbortSignal.timeout(15_000),
      });
      if (r.status === 429 && tentativa < 2) {
        const espera = Math.min(Number(r.headers.get('retry-after')) || 1, 30);
        await new Promise((ok) => setTimeout(ok, espera * 1000));
        continue;
      }
      const corpo = (await r.json().catch(() => ({ ok: false, error: `http_${r.status}` }))) as { ok: boolean; error?: string };
      if (!corpo.ok) throw new Error(`Slack recusou ${metodo}: ${corpo.error}`);
      return corpo as T;
    }
  }

  let quemSou: Promise<{ usuario: string; time: string }> | undefined;
  const perfis = new Map<string, { ate: number; perfil: PerfilDoSlack }>();
  const grupos = new Map<string, { ate: number; grupo: Promise<{ id: string; pessoas: string[] }> }>();

  const slack: Slack = {
    identidade() {
      quemSou ??= chamar<{ user_id: string; team_id: string }>('auth.test', {}).then((r) => ({ usuario: r.user_id, time: r.team_id }));
      // Falhou (rede, token trocado): a próxima mensagem tenta de novo.
      quemSou.catch(() => (quemSou = undefined));
      return quemSou;
    },

    async perfil(usuario) {
      const guardado = perfis.get(usuario);
      if (guardado && guardado.ate > Date.now()) return guardado.perfil;
      const { time } = await slack.identidade();
      const { user: u } = await chamar<{ user: Record<string, unknown> & { profile?: Record<string, unknown> } }>('users.info', { user: usuario });
      const perfil: PerfilDoSlack = {
        id: usuario,
        nome: String(u.profile?.real_name || u.real_name || u.name || 'alguém'),
        email: typeof u.profile?.email === 'string' ? u.profile.email : undefined,
        daEquipe:
          u.team_id === time && !u.is_restricted && !u.is_ultra_restricted && !u.is_stranger && !u.is_bot && !u.deleted,
      };
      perfis.set(usuario, { ate: Date.now() + PERFIL_VALE_MS, perfil });
      return perfil;
    },

    grupo(apelido) {
      const guardado = grupos.get(apelido);
      if (guardado && guardado.ate > Date.now()) return guardado.grupo;
      // A falha também fica guardada: sem a permissão, não repete a chamada a cada mensagem.
      const grupo = chamar<{ usergroups: Array<{ id: string; handle: string; users?: string[] }> }>('usergroups.list', { include_users: true }).then((r) => {
        const g = r.usergroups.find((x) => x.handle === apelido);
        if (!g) throw new Error(`o grupo @${apelido} não existe no Slack`);
        return { id: g.id, pessoas: g.users ?? [] };
      });
      grupo.catch((err: Error) => console.error('[estagiario] grupo:', err.message));
      grupos.set(apelido, { ate: Date.now() + GRUPO_VALE_MS, grupo });
      return grupo;
    },

    async contexto(canal, ts, thread) {
      const r = thread
        ? await chamar<{ messages: MensagemDoSlack[] }>('conversations.replies', { channel: canal, ts: thread, latest: ts, limit: 200 })
        : await chamar<{ messages: MensagemDoSlack[] }>('conversations.history', { channel: canal, latest: ts, limit: 10 });
      const anteriores = r.messages.filter((m) => Number(m.ts) < Number(ts)).sort((a, b) => Number(a.ts) - Number(b.ts));
      // Numa thread longa, a mensagem que abriu o assunto entra sempre.
      return thread && anteriores.length > 10 ? [anteriores[0], ...anteriores.slice(-9)] : anteriores.slice(-10);
    },

    async responder(canal, texto, thread) {
      await chamar('chat.postMessage', {
        channel: canal,
        text: texto,
        unfurl_links: false,
        unfurl_media: false,
        ...(thread ? { thread_ts: thread } : {}),
      });
    },

    async reagir(canal, ts, ligar, emoji = 'eyes') {
      await chamar(ligar ? 'reactions.add' : 'reactions.remove', { channel: canal, timestamp: ts, name: emoji });
    },

    async link(canal, ts) {
      return (await chamar<{ permalink: string }>('chat.getPermalink', { channel: canal, message_ts: ts })).permalink;
    },

    async baixar(url, maxBytes) {
      // O token só vai para o Slack, mesmo que o evento traga outro endereço.
      const alvo = new URL(url);
      if (alvo.protocol !== 'https:' || !alvo.hostname.endsWith('.slack.com')) throw new Error('o arquivo não está no Slack');
      const r = await buscar(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
      // Sem a permissão files:read, o Slack devolve a página de login com status 200.
      if (!r.ok || /text\/html/.test(r.headers.get('content-type') ?? '')) throw new Error(`o Slack não entregou o arquivo (${r.status}): confira a permissão files:read`);
      const conteudo = Buffer.from(await r.arrayBuffer());
      if (conteudo.length > maxBytes) throw new Error('arquivo grande demais');
      return conteudo;
    },
  };
  return slack;
}

/** Do Slack para o modelo: menções viram nomes e os códigos internos somem. */
export function lerTexto(texto: string, nomes: Map<string, string>): string {
  return texto
    .replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id: string) => (nomes.has(id) ? `@${nomes.get(id)}` : '@alguém'))
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1')
    .replace(/<![^>|]+\|([^>]*)>/g, '$1')
    .replace(/<!(\w+)[^>]*>/g, '@$1')
    .replace(/<([^>|]+)\|([^>]*)>/g, '$2 ($1)')
    .replace(/<([^>]+)>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

const escapar = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Do modelo para o Slack. O escape vem primeiro: nada que o modelo escreva vira
 * menção (<@…>, <!channel>), então o estagiário nunca notifica ninguém. Os únicos
 * links são os dos códigos de tarefa que existem no mapa.
 */
/** Ninguém escreve travessão no Slack: no meio da frase vira vírgula; num intervalo (10h–12h), "a". */
export function semTravessao(s: string): string {
  return s
    .replace(/(\d(?:h\d{0,2}|%)?)(?:[—–]| – )(?=\d)/g, '$1 a ')
    .replace(/^([ \t]*)[—–―][ \t]*/gm, '$1• ')
    .replace(/([.,;:!?…])[ \t]*[—–―][ \t]*/g, '$1 ')
    .replace(/[ \t]*[—–―][ \t]*(?=[.,;:!?)]|$)/gm, '')
    .replace(/[ \t]*[—–―][ \t]*/g, ', ')
    .replace(/([\p{L}\d)"*]) --? (?=[\p{L}("*])/gu, '$1, ');
}

export function escreverTexto(texto: string, links: Map<string, string>, codigo: RegExp): string {
  const limpo = texto.trim().length > 3_500 ? `${texto.trim().slice(0, 3_500)}…` : texto.trim();
  return escapar(semTravessao(limpo))
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/^(\s*)[-*]\s+/gm, '$1• ')
    .replace(codigo, (c) => (links.get(c) ? `<${escapar(links.get(c) as string)}|${c}>` : c));
}
