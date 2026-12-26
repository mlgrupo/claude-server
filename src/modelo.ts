// Uma pergunta com resposta em JSON para o Codex isolado, pela fila dos agentes:
// aparece na tela Agentes, respeita as vagas e não tem ferramenta nenhuma.

import { executarAgente, lerPedido, type Imagem } from './agentes.js';

export async function perguntarAoModelo<T>(p: {
  sistema: string;
  prompt: string;
  esquema: Record<string, unknown>;
  assunto: string;
  imagens?: Imagem[];
  /** Quem pensa. O padrão responde rápido; o "analista" tem mais tempo e capricha mais. */
  agente?: 'estagiario' | 'analista';
}): Promise<T> {
  const pedido = lerPedido({ ...p, agente: p.agente ?? 'estagiario', origem: 'tela', feature: 'estagiario.slack' }, 'slack');
  const { eventos } = await executarAgente(pedido);
  const final = (eventos as Array<{ type?: string; structured_output?: unknown }>).find((e) => e.type === 'result');
  if (!final?.structured_output || typeof final.structured_output !== 'object') throw new Error('o modelo respondeu fora do formato');
  return final.structured_output as T;
}
