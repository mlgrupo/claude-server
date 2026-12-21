// =============================================================================
// O kanban deste servidor, visto pelo Estagiário: cada ticket vira um card no
// Backlog, com as imagens anexadas para os agentes abrirem. Ele nunca põe o card
// para andar: quem arrasta para o Orquestrador é uma pessoa. Só a pergunta para
// quem pediu vai à thread (a técnica fica no kanban), e o que responderem lá
// volta como resposta. No fim, os prints do teste mostram a solução.
// =============================================================================

import fs from 'node:fs/promises';
import { comentarComoPessoa } from './equipe/fluxo.js';
import { acharCard, caminhoDoPrint, comentar, guardarPrint, perguntasAbertas } from './equipe/loja.js';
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
const PRINTS_DA_SOLUCAO = 6;

export function quadroDoServidor(padrao: string): Quadro {
  return {
    async enviar({ imagens, projeto, ...dados }) {
      const { card } = receberCard({ ...dados, projeto: projeto ?? padrao });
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
      return card && { coluna: card.coluna, estado: card.estado };
    },
    async prints(numero) {
      const card = acharCard(String(numero));
      if (!card) return [];
      // Os do último teste: o Tester anexa um por critério.
      const ultimoTeste = card.execucoes.filter((e) => e.chave === 'teste' && e.status === 'ok').at(-1);
      const doTeste = card.comentarios.filter((c) => c.papel === 'tester' && c.prints?.length && (!ultimoTeste || c.em >= ultimoTeste.inicio));
      const lidos: Array<{ nome: string; conteudo: Buffer }> = [];
      for (const p of doTeste.flatMap((c) => c.prints ?? []).slice(-PRINTS_DA_SOLUCAO)) {
        const caminho = caminhoDoPrint(card.id, p.arquivo);
        const conteudo = caminho && (await fs.readFile(caminho).catch(() => undefined));
        if (conteudo) lidos.push({ nome: `${p.legenda.replace(/[^\p{L}\d ._-]+/gu, '').trim().slice(0, 60) || 'print'}${p.arquivo.slice(p.arquivo.lastIndexOf('.'))}`, conteudo });
      }
      return lidos;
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
