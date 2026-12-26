// =============================================================================
// O kanban deste servidor, visto pelo Estagiário: cada ticket vira um card no
// Backlog, com as imagens anexadas para os agentes abrirem. O card só anda por ele
// quando alguém o marcou pedindo, e aí nada é publicado sem uma pessoa do time
// aprovar. Só a pergunta para quem pediu vai à thread (a técnica fica no kanban), e
// o que responderem lá volta como resposta. No fim, se a tela mudou, os prints do
// teste mostram o que mudou.
// =============================================================================

import fs from 'node:fs/promises';
import { comentarComoPessoa, moverCard } from './equipe/fluxo.js';
import { acharCard, caminhoDoPrint, comentar, guardarPrint, perguntasAbertas, salvarCard } from './equipe/loja.js';
import type { Card, Print } from './equipe/tipos.js';
import { aPublicar } from './equipe/repos.js';
import { cardParaWebhook, receberCard } from './equipe/webhooks.js';
import type { ImagemDoTicket, Quadro } from './tickets.js';

async function guardarImagens(card: Card, imagens: ImagemDoTicket[]): Promise<Print[]> {
  const prints: Print[] = [];
  for (const i of imagens) {
    try {
      prints.push(await guardarPrint(card, i.conteudo, i.nome));
    } catch (err) {
      console.warn(`[tickets] imagem fora do card #${card.numero}: ${(err as Error).message}`);
    }
  }
  return prints;
}

/** Quantos prints da solução vão para o Slack. */
const PRINTS_DA_SOLUCAO = 3;

/** O kanban recusa com uma frase para gente (ambiente não pronto, card andando): ela vira o motivo. */
function tentar(fazer: () => void): { ok: true } | { ok: false; motivo: string } {
  try {
    fazer();
    return { ok: true };
  } catch (err) {
    return { ok: false, motivo: (err as Error).message };
  }
}

/** Mesmo num projeto com autonomia, este só anda se alguém arrastar. */
function segurar(card: Card): void {
  if (!card.iniciarEm) return;
  delete card.iniciarEm;
  salvarCard(card);
}

/** O card que o Estagiário tocou, ou que começou sozinho: é ele quem acompanha até o fim. */
const acompanha = (card: Card) => Boolean(card.pedeAprovacao || card.sozinho);

export function quadroDoServidor(padrao: string): Quadro {
  return {
    async enviar({ imagens, projeto, dependeDeGente, ...dados }) {
      const { card } = receberCard({ ...dados, projeto: projeto ?? padrao });
      if (dependeDeGente) segurar(card);
      // Uma tentativa anterior pode ter criado o card e caído antes das imagens.
      if (imagens.length && !card.comentarios.some((c) => c.prints?.length)) {
        const prints = await guardarImagens(card, imagens);
        if (prints.length) comentar(card, { autor: dados.autor, tipo: 'comentario', texto: 'Imagens do ticket.', prints });
      }
      return { numero: card.numero, url: cardParaWebhook(card, undefined).url };
    },
    async comentar(numero, { autor, texto, imagens, pergunta }) {
      const card = acharCard(String(numero));
      if (!card) return;
      const prints = await guardarImagens(card, imagens);
      if (texto.trim() || prints.length) comentarComoPessoa(card, texto, prints, { autor, pergunta });
    },
    perguntas(numero) {
      const card = acharCard(String(numero));
      // A técnica é para o time e mora no kanban: quem pediu só vê o que é sobre o pedido.
      return card ? perguntasAbertas(card).filter((p) => p.para === 'solicitante').map(({ id, texto, opcoes }) => ({ id, texto, opcoes: opcoes ?? [] })) : [];
    },
    situacao(numero) {
      const card = acharCard(String(numero));
      return card && { coluna: card.coluna, estado: card.estado, motivo: card.motivo, desfeitos: card.desfeitos ?? 0, acompanha: acompanha(card) };
    },
    iniciar(numero) {
      const card = acharCard(String(numero));
      if (!card) return { ok: false, motivo: 'o card foi apagado' };
      // Tirar o card daqui agora cancelaria a conferência, e uma queda passaria batida.
      if (['olhando', 'problema', 'desfazendo'].includes(card.vigia?.situacao ?? '')) return { ok: false, motivo: 'a última publicação deste card ainda está sendo conferida' };
      card.pedeAprovacao = true;
      // Já em andamento, ele só passa a acompanhar.
      const feito = tentar(() => {
        if (card.coluna === 'backlog' || card.coluna === 'concluido') moverCard(card, 'orquestrador');
      });
      // Ele vai dizer que não conseguiu e chamar alguém: o card não pode começar sozinho depois.
      if (!feito.ok) segurar(card);
      salvarCard(card);
      return feito;
    },
    aprovacao(numero) {
      const card = acharCard(String(numero));
      if (!card?.entrega || card.coluna !== 'aprovacao' || card.estado !== 'parado' || !acompanha(card)) return undefined;
      return { versao: card.entrega.em, publica: aPublicar(card).length > 0 };
    },
    aprovar(numero, quem) {
      const card = acharCard(String(numero));
      if (!card) return { ok: false, motivo: 'o card foi apagado' };
      if (card.coluna !== 'aprovacao' || card.estado !== 'parado') return { ok: false, motivo: 'este card não está mais esperando aprovação' };
      return tentar(() => {
        moverCard(card, 'concluido');
        comentar(card, { autor: quem, tipo: 'comentario', texto: 'Aprovou pelo Slack.' });
      });
    },
    ajustar(numero) {
      const card = acharCard(String(numero));
      if (!card) return { ok: false, motivo: 'o card foi apagado' };
      return tentar(() => {
        moverCard(card, 'orquestrador');
        card.pedeAprovacao = true;
        salvarCard(card);
      });
    },
    async prints(numero) {
      const card = acharCard(String(numero));
      // Nada mudou na tela: não há o que mostrar.
      if (!card || card.mudouTela === false) return [];
      // Os do último teste: o Tester anexa um por critério.
      const ultimoTeste = card.execucoes.filter((e) => e.chave === 'teste' && e.status === 'ok').at(-1);
      const doTeste = card.comentarios.filter((c) => c.papel === 'tester' && c.prints?.length && (!ultimoTeste || c.em >= ultimoTeste.inicio));
      const lidos: ImagemDoTicket[] = [];
      for (const p of doTeste.flatMap((c) => c.prints ?? []).slice(-PRINTS_DA_SOLUCAO)) {
        const caminho = caminhoDoPrint(card.id, p.arquivo);
        const conteudo = caminho && (await fs.readFile(caminho).catch(() => undefined));
        if (conteudo) lidos.push({ nome: `${p.legenda.replace(/[^\p{L}\d ._-]+/gu, '').trim().slice(0, 60) || 'print'}${p.arquivo.slice(p.arquivo.lastIndexOf('.'))}`, conteudo, legenda: p.legenda });
      }
      return lidos;
    },
    concluido(numero) {
      const card = acharCard(String(numero));
      // Fechado sem o código entrar na branch principal ainda não está pronto para quem pediu.
      // Nem o publicado há pouco: ele espera a conferência de que nada quebrou.
      return card && card.coluna === 'concluido' && !aPublicar(card).length && !['olhando', 'problema', 'desfazendo'].includes(card.vigia?.situacao ?? '');
    },
    entregue(numero) {
      const card = acharCard(String(numero));
      if (!card) return '';
      const veredito = [...card.comentarios].reverse().find((c) => c.tipo === 'veredito');
      return [
        card.missao?.resumo,
        ...card.subtarefas.filter((s) => s.resumo).map((s) => `${s.titulo}: ${s.resumo!.slice(0, 1_500)}`),
        veredito && `Teste final: ${veredito.texto.slice(0, 2_000)}`,
        card.entrega?.repos.some((r) => r.principal) && 'A mudança acabou de ser publicada. Costuma levar alguns minutos para aparecer para quem usa.',
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 12_000);
    },
  };
}
