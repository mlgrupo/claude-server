// =============================================================================
// O fim do atendimento na thread: o card ficou pronto e testado, e o Estagiário
// chama quem revisa (quem o marcou, se for do time; senão, o grupo do time). Se a
// tela mudou, os prints vão antes, dizendo o que mudou. Publicar é sempre um clique
// de alguém do time: texto na conversa nunca publica nada. Se o trabalho travar ou
// uma publicação for desfeita, é ele quem avisa.
// =============================================================================

import { botoes, escapar, perguntaRespondida } from './formulario.js';
import type { Bloco, Slack } from './slack.js';
import { semSegredos } from './tarefas.js';
import type { Quadro, Redigir, Ticket } from './tickets.js';

export interface Revisao {
  /** Cada entrega nova do card pede outra revisão. */
  versao: string;
  ts?: string;
  texto: string;
  /** ajuste: clicaram em Pedir ajuste e falta escrever o quê. fechada: resolveram pelo kanban. */
  situacao: 'pedida' | 'ajuste' | 'refazendo' | 'aprovada' | 'fechada';
}

export interface Grupo {
  id: string;
  pessoas: string[];
}

export const esperandoRevisao = (t: Pick<Ticket, 'revisao'>) => t.revisao?.situacao === 'pedida' || t.revisao?.situacao === 'ajuste';

const secao = (texto: string): Bloco => ({ type: 'section', text: { type: 'mrkdwn', text: texto.slice(0, 2_900) } });
const contexto = (texto: string): Bloco => ({ type: 'context', elements: [{ type: 'mrkdwn', text: texto.slice(0, 2_900) }] });

export interface DependenciasDaRevisao {
  slack: Slack;
  quadro: Quadro;
  redigir: Redigir;
  /** O grupo de quem pode aprovar. Undefined: não configurado, ou o Slack não deixou ler. */
  time: () => Promise<Grupo | undefined>;
  formatar: (texto: string) => string;
  ultimas: () => string[];
  salvar: (t: Ticket) => Promise<void>;
  /** Fala na thread, com a marca de alguém na frente. */
  avisar: (t: Ticket, texto: string, o?: { marca?: string; blocos?: (texto: string) => Bloco[] }) => Promise<{ ts?: string; texto: string }>;
}

export function criarRevisao({ slack, quadro, redigir, time, formatar, ultimas, salvar, avisar }: DependenciasDaRevisao) {
  const pessoa = (t: Ticket) => (t.usuario && /^[UW][A-Z0-9]{2,}$/.test(t.usuario) ? `<@${t.usuario}> ` : '');
  /** Quem marcou, se for do time; senão, o time inteiro. */
  const quemRevisa = (t: Ticket, g: Grupo | undefined) => (!g || (t.usuario && g.pessoas.includes(t.usuario)) ? pessoa(t) : `<!subteam^${g.id}> `);
  const linkDoCard = (t: Ticket, rotulo: string) => (t.card?.url ? `<${escapar(t.card.url)}|${rotulo}>` : `Card #${t.card?.numero}`);

  async function fecharBotoes(t: Ticket, blocos: Bloco[]): Promise<void> {
    const r = t.revisao;
    if (r?.ts) await slack.atualizar(t.canal, r.ts, r.texto, blocos).catch((err: Error) => console.error(`[tickets] ${t.chave}: não troquei os botões:`, err.message));
  }

  async function mostrarOQueMudou(t: Ticket): Promise<void> {
    const { numero } = t.card!;
    const prints = await quadro.prints(numero).catch(() => []);
    if (!prints.length) return;
    const legendas = [...new Set(prints.map((p) => p.legenda?.trim()).filter(Boolean))];
    const texto = ['O que mudou na tela:', ...legendas.map((l) => `- ${l}`)].join('\n');
    await slack
      .enviarArquivos(t.canal, t.thread ?? t.ts, prints, legendas.length ? formatar(texto) : 'O que mudou na tela')
      .catch((err: Error) => console.error(`[tickets] ${t.chave}: prints fora do Slack:`, err.message));
  }

  /** Ficou pronto e testado: chama quem revisa. */
  async function pedir(t: Ticket): Promise<void> {
    const { numero } = t.card!;
    const a = quadro.aprovacao(numero);
    if (!a) {
      if (!esperandoRevisao(t)) return;
      t.revisao!.situacao = 'fechada';
      await salvar(t);
      return fecharBotoes(t, [secao(t.revisao!.texto), contexto('Já cuidaram disto pelo kanban.')]);
    }
    if (t.revisao?.versao === a.versao && t.revisao.situacao !== 'fechada') return;
    const titulo = t.ficha?.titulo.replace(/[.\s]+$/, '') ?? 'o pedido';
    const fatos = `O pedido: ${titulo}\n\nO que foi feito: ${quadro.entregue(numero) || '(sem registro)'}`;
    const mensagem = await redigir({ assunto: 'aprovar', nome: t.nome, fatos, ultimas: ultimas() }).catch((err: Error) => {
      console.warn(`[tickets] ${t.chave}: pedido de revisão sem o modelo: ${err.message}`);
      return `Terminei: ${titulo}. Pode revisar e aprovar?`;
    });
    const g = await time();
    if (t.printsDe !== a.versao) {
      t.printsDe = a.versao;
      await salvar(t);
      await mostrarOQueMudou(t);
    }
    const antes = t.revisao;
    // Marca antes de falar, para não repetir; se o Slack recusar, desmarca e tenta na próxima volta.
    t.revisao = { versao: a.versao, texto: mensagem, situacao: 'pedida' };
    await salvar(t);
    try {
      const { ts, texto } = await avisar(t, mensagem, {
        marca: quemRevisa(t, g),
        blocos: (texto) => [
          secao(texto),
          // Sem saber quem é do time, ninguém aprova por aqui.
          ...(g ? [botoes('revisao', [a.publica ? 'Aprovar e publicar' : 'Aprovar', 'Pedir ajuste'], (i) => ({ t: t.chave, v: a.versao, r: i === 0 ? 'aprovar' : 'ajustar' }))] : []),
          contexto(g ? linkDoCard(t, 'Ver os detalhes no kanban') : `Para aprovar: ${linkDoCard(t, 'abra o card no kanban')}`),
        ],
      });
      Object.assign(t.revisao, { ts, texto });
    } catch (err) {
      t.revisao = antes;
      throw err;
    } finally {
      await salvar(t);
    }
  }

  /** Travou, ou a publicação foi desfeita: uma mensagem só, para quem pode ajudar. */
  async function avisarProblema(t: Ticket): Promise<void> {
    const s = quadro.situacao(t.card!.numero);
    if (!s?.acompanha) return;
    if ((s.desfeitos ?? 0) > (t.desfeitos ?? 0)) {
      t.desfeitos = s.desfeitos;
      await salvar(t);
      await avisar(t, 'A publicação deu problema, então voltei tudo ao que era antes. Vou consertar e chamo de novo para revisar.');
    }
    const travou = s.motivo && (s.estado === 'erro' || (s.estado === 'parado' && ['orquestrador', 'desenvolvimento', 'testes'].includes(s.coluna))) ? `${s.coluna}|${s.motivo}`.slice(0, 300) : undefined;
    if (travou === t.avisouParada) return;
    t.avisouParada = travou;
    await salvar(t);
    if (!travou) return;
    const motivo = escapar(semSegredos(s.motivo!).replace(/\s+/g, ' ').slice(0, 220));
    const g = await time();
    await avisar(t, 'Parei no meio e preciso de ajuda para seguir.', {
      marca: quemRevisa(t, g),
      blocos: (texto) => [secao(texto), contexto(`Motivo: ${motivo}  ·  ${linkDoCard(t, 'Abrir o card')}`)],
    });
  }

  return {
    /** Uma volta por ticket registrado. */
    async olhar(t: Ticket): Promise<void> {
      if (!t.card) return;
      await avisarProblema(t);
      await pedir(t);
    },

    /** Não deu para começar: fica no Backlog, e o time é chamado. */
    async naoComecou(t: Ticket, motivo: string): Promise<void> {
      const g = await time();
      await avisar(t, `Registrei, mas não consigo tocar sozinho: ${motivo.replace(/[.\s]+$/, '')}. Alguém do time pega?`, {
        marca: quemRevisa(t, g),
        blocos: (texto) => [secao(texto), contexto(linkDoCard(t, 'Abrir o card'))],
      });
    },

    /** Escreveram o ajuste (o texto já está no card): a equipe volta a trabalhar. */
    async ajustar(t: Ticket): Promise<void> {
      const r = quadro.ajustar(t.card!.numero);
      if (!r.ok) {
        await avisar(t, `Anotei, mas não consegui recomeçar: ${r.motivo.replace(/[.\s]+$/, '')}.`);
        return;
      }
      t.revisao!.situacao = 'refazendo';
      await salvar(t);
      await fecharBotoes(t, [secao(t.revisao!.texto), contexto(':arrows_counterclockwise: Pediram ajuste.')]);
      await avisar(t, 'Certo, vou ajustar e chamo de novo quando estiver pronto.');
    },

    /** Clicaram num botão da revisão. */
    async clicar(t: Ticket, versao: string, resposta: string, quem: { id: string; nome: string }): Promise<void> {
      const r = t.revisao;
      // Clique atrasado, numa mensagem que já passou.
      if (!r || !t.card || !esperandoRevisao(t) || r.versao !== versao) return;
      if (resposta === 'ajustar') {
        if (r.situacao === 'ajuste') return;
        r.situacao = 'ajuste';
        await salvar(t);
        await avisar(t, 'O que eu ajusto? Escreve aqui na conversa.', { marca: `<@${quem.id}> ` });
        return;
      }
      if (resposta !== 'aprovar') return;
      const g = await time();
      if (!g?.pessoas.includes(quem.id)) {
        await avisar(t, 'Só alguém do time de desenvolvimento pode aprovar. Se quiser mudar algo, clica em Pedir ajuste.', { marca: `<@${quem.id}> ` });
        return;
      }
      const feito = quadro.aprovar(t.card.numero, quem.nome);
      if (!feito.ok) {
        await avisar(t, `Não consegui publicar: ${feito.motivo.replace(/[.\s]+$/, '')}.`, { marca: `<@${quem.id}> ` });
        return;
      }
      r.situacao = 'aprovada';
      await salvar(t);
      await fecharBotoes(t, perguntaRespondida(r.texto, quem.nome, 'Aprovar'));
    },
  };
}
