// =============================================================================
// O kanban deste servidor, visto pelo Estagiário: cada ticket vira um card no
// Backlog, com as imagens anexadas para os agentes abrirem. Ele nunca põe o card
// para andar: quem arrasta para o Orquestrador é uma pessoa.
// =============================================================================

import { acharCard, comentar, guardarPrint } from './equipe/loja.js';
import type { Card, Print } from './equipe/tipos.js';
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
      if (card) comentar(card, { autor, tipo: 'comentario', texto, prints: await guardarImagens(card, imagens) });
    },
    concluido(numero) {
      const card = acharCard(String(numero));
      return card && card.coluna === 'concluido';
    },
  };
}
