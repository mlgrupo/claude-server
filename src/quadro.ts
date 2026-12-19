// =============================================================================
// O kanban deste servidor, visto pelo Estagiário: cada ticket vira um card no
// Backlog, com as imagens anexadas para os agentes abrirem. Ele nunca põe o card
// para andar: quem arrasta para o Orquestrador é uma pessoa. As perguntas da
// equipe ele leva para a thread, e o que responderem lá volta como resposta.
// =============================================================================

import { comentarComoPessoa } from './equipe/fluxo.js';
import { acharCard, comentar, guardarPrint, perguntasAbertas } from './equipe/loja.js';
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

export function quadroDoServidor(projeto: string): Quadro {
  return {
    async enviar({ imagens, ...dados }) {
      const { card } = receberCard({ ...dados, projeto });
      // Uma tentativa anterior pode ter criado o card e caído antes das imagens.
      if (imagens.length && !card.comentarios.some((c) => c.prints?.length)) {
        const prints = await guardarImagens(card, imagens);
        if (prints.length) comentar(card, { autor: dados.autor, tipo: 'comentario', texto: 'Imagens do ticket.', prints });
      }
      return { numero: card.numero, url: cardParaWebhook(card, undefined).url };
    },
    async comentar(numero, { autor, texto, imagens }) {
      const card = acharCard(String(numero));
      if (!card) return;
      const prints = await guardarImagens(card, imagens);
      if (texto.trim() || prints.length) comentarComoPessoa(card, texto, prints, { autor });
    },
    perguntas(numero) {
      const card = acharCard(String(numero));
      return card ? perguntasAbertas(card).map(({ id, texto, seguiuCom }) => ({ id, texto, seguiuCom })) : [];
    },
    concluido(numero) {
      const card = acharCard(String(numero));
      // Fechado sem o código entrar na branch principal ainda não está pronto para quem pediu.
      return card && card.coluna === 'concluido' && !aPublicar(card).length;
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
