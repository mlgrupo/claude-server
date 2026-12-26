// =============================================================================
// O que cada agente usa para falar com o kanban (servidor MCP dentro do
// processo). As ferramentas de entrega conferem o trabalho antes de aceitar:
// tela que mudou precisa de print, sem commit não há entrega.
// =============================================================================

import fs from 'node:fs/promises';
import path from 'node:path';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { comentar, guardarPrint, perguntasAbertas } from './loja.js';
import { registrarDecisao } from './memoria.js';
import { imagensNovas, pendencias } from './repos.js';
import { ErroDaEquipe, RISCOS, type Card, type CriterioTestado, type PapelDev, type Papel, type Projeto, type Risco } from './tipos.js';

export interface SubtarefaPlanejada {
  papel: PapelDev;
  titulo: string;
  instrucoes: string;
  repos: string[];
  /** Posições (a partir de 1) de subtarefas anteriores da mesma lista. */
  dependeDe: number[];
}

export interface Problema {
  papel: PapelDev;
  titulo: string;
  descricao: string;
  repos: string[];
}

export type Resultado =
  | { tipo: 'manter'; resumo: string }
  | { tipo: 'missao'; resumo: string; analise: string; criterios: string[]; planoDeTeste: string[]; subtarefas: SubtarefaPlanejada[]; risco?: Risco; motivoDoRisco?: string }
  | { tipo: 'tarefa'; resumo: string }
  | { tipo: 'veredito'; aprovado: boolean; resumo: string; criterios: CriterioTestado[]; problemas: Problema[]; mudouTela?: boolean }
  | { tipo: 'ambiente'; situacao: 'pronto' | 'parcial'; resumo: string; mapa: string; roteiro: string };

/** O que uma execução produz; o fluxo lê depois que o agente termina. */
export interface Contexto {
  card: Card;
  projeto: Projeto;
  papel: Papel;
  autor: string;
  chave: string;
  /** Pasta do card: caminhos relativos dos prints partem daqui. */
  pasta: string;
  /** Quando a etapa começou (vale entre retomadas). */
  inicio: string;
  resultado?: Resultado;
  /** Perguntou a quem pediu e precisa da resposta para seguir: a etapa para e o card espera. */
  esperando?: boolean;
}

const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] });
const recusa = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true });

async function seguro(fn: () => Promise<ReturnType<typeof ok>>): Promise<ReturnType<typeof ok>> {
  try {
    return await fn();
  } catch (err) {
    return recusa(err instanceof ErroDaEquipe ? err.message : `Falhou: ${(err as Error).message}`);
  }
}

const ENTREGUE = 'Entrega registrada. Encerre agora com uma frase curta.';

function reposInvalidos(projeto: Projeto, repos: string[]): string[] {
  return repos.filter((r) => !projeto.repos.some((x) => x.nome === r));
}

/** Print é para mostrar o que mudou na tela, não para provar cada passo. Conta por etapa. */
export const LIMITE_DE_PRINTS: Record<Papel, number> = { orquestrador: 0, backend: 0, frontend: 1, tester: 3 };
const PRINTS_DO_AMBIENTE = 2;

export function limiteDePrints(ctx: Pick<Contexto, 'papel' | 'chave'>): number {
  return ctx.chave === 'ambiente' ? PRINTS_DO_AMBIENTE : LIMITE_DE_PRINTS[ctx.papel];
}

/** Prints anexados por este papel desde que a etapa começou. */
export function printsDaEtapa(ctx: Contexto): number {
  return ctx.card.comentarios
    .filter((c) => c.papel === ctx.papel && c.em >= ctx.inicio)
    .reduce((n, c) => n + (c.prints?.length ?? 0), 0);
}

/** Imagem de teste em commit só pesa o repositório. Avisa uma vez: a que o card pediu pode ficar. */
async function imagemDemais(ctx: Contexto): Promise<string | undefined> {
  const imagens = await imagensNovas(ctx.projeto, ctx.card);
  return imagens.length
    ? `O seu trabalho põe imagens no repositório que parecem prints: ${imagens.slice(0, 10).join(', ')}. Tire do commit, e da documentação que aponta para elas. Se o card pediu exatamente essas imagens, entregue de novo igual.`
    : undefined;
}

async function faltaCommit(ctx: Contexto): Promise<string | undefined> {
  const sujos = await pendencias(ctx.projeto, ctx.card);
  return sujos.length ? `Há mudanças sem commit. Faça commit do que é do card e descarte o resto (nada de .env nem print):\n${sujos.join('\n')}` : undefined;
}

// ---------------------------------------------------------------------------
// Conferência das entregas (separada das ferramentas para dar para testar)
// ---------------------------------------------------------------------------

export function conferirMissao(projeto: Projeto, r: Extract<Resultado, { tipo: 'missao' }>): string | undefined {
  for (const [i, s] of r.subtarefas.entries()) {
    const n = i + 1;
    const ruins = reposInvalidos(projeto, s.repos);
    if (!s.repos.length || ruins.length) {
      return `Subtarefa ${n}: ${ruins.length ? `repositório inexistente (${ruins.join(', ')})` : 'diga em quais repositórios ela mexe'}. Válidos: ${projeto.repos.map((x) => x.nome).join(', ')}`;
    }
    if (s.dependeDe.some((d) => d < 1 || d >= n)) return `Subtarefa ${n}: só pode depender de subtarefas anteriores da lista (1 a ${n - 1}). Reordene.`;
  }
  return undefined;
}

export function conferirVeredito(card: Card, projeto: Projeto, r: Extract<Resultado, { tipo: 'veredito' }>, prints: number): string | undefined {
  const esperados = card.missao?.criterios.length ?? 0;
  if (r.criterios.length !== esperados) return `A missão tem ${esperados} critérios e você avaliou ${r.criterios.length}. Mande um resultado para cada um, na ordem.`;
  if (r.mudouTela && !prints) return 'Você disse que a tela mudou, mas não anexou nenhum print. Anexe com anexar_print a tela que mudou, com uma legenda que diga o que mudou.';
  if (r.aprovado) {
    const falhos = r.criterios.flatMap((c, i) => (c.ok ? [] : [i + 1]));
    if (falhos.length) return `Você aprovou, mas marcou como falho: ${falhos.join(', ')}. Reprove ou corrija a avaliação.`;
    if (r.problemas.length) return 'Aprovação não leva problemas. Se precisam de conserto, reprove; se são só observações, escreva no resumo.';
    return undefined;
  }
  if (!r.problemas.length) return 'Para reprovar, descreva pelo menos um problema para o dev consertar.';
  const ruins = r.problemas.flatMap((p) => reposInvalidos(projeto, p.repos));
  return ruins.length ? `Repositório inexistente: ${ruins.join(', ')}. Válidos: ${projeto.repos.map((x) => x.nome).join(', ')}` : undefined;
}

/** Houve trabalho de tela, e o Tester diz que nada mudou à vista: pode ser verdade, mas vale conferir uma vez. */
export function telaSemPrint(card: Pick<Card, 'subtarefas'>, r: Extract<Resultado, { tipo: 'veredito' }>): string | undefined {
  if (!r.aprovado || r.mudouTela || !card.subtarefas.some((s) => s.papel === 'frontend')) return undefined;
  return 'Houve trabalho de frontend neste card e você marcou mudou_tela como false. Se alguém que usa o sistema vai ver algo diferente, anexe um print da tela que mudou e marque true. Se nada muda à vista, entregue de novo igual.';
}

/** Frontend esperando backend (ou o contrário) em outro repositório: quase sempre dá para andar junto, com o contrato escrito. */
export function esperaEvitavel(r: Extract<Resultado, { tipo: 'missao' }>): string | undefined {
  for (const [i, s] of r.subtarefas.entries()) {
    const n = s.dependeDe.find((d) => {
      const antes = r.subtarefas[d - 1];
      return antes && antes.papel !== s.papel && !antes.repos.some((x) => s.repos.includes(x));
    });
    if (n) return `A subtarefa ${i + 1} (${s.papel}) espera a ${n} terminar, e o card demora o dobro. Se é por causa de uma rota ou de um campo novo, escreva o contrato completo nas duas e tire o depende_de: elas andam ao mesmo tempo. Se é mesmo impossível, entregue de novo igual.`;
  }
  return undefined;
}

// ---------------------------------------------------------------------------

const texto = (max: number) => z.string().trim().min(1).max(max);
const OPCOES = z
  .array(texto(200))
  .max(5)
  .default([])
  .describe('De 2 a 5 respostas prontas, curtas, para a pessoa escolher com um clique (ponha a sua recomendação primeiro). Lista vazia se a resposta for aberta.');
const dev = z.enum(['frontend', 'backend']);

export function servidorDoKanban(ctx: Contexto) {
  const comuns = [
    tool(
      'comentar',
      'Escreve uma atualização no card, para a pessoa acompanhar. Use nos marcos do trabalho.',
      { texto: texto(6000) },
      (a) =>
        seguro(async () => {
          comentar(ctx.card, { autor: ctx.autor, papel: ctx.papel, tipo: 'atualizacao', texto: a.texto });
          return ok('Comentário publicado.');
        }),
    ),
    tool(
      'anexar_print',
      'Anexa ao card uma imagem (PNG, JPEG, WebP) de uma tela que MUDOU. Uma por tela, já no resultado final: nada de print de passo, de terminal ou de tela igual a antes. Abra a imagem antes para conferir o que ela mostra.',
      {
        caminho: texto(1000).describe('Caminho do arquivo da imagem'),
        legenda: texto(300).describe('O que mudou nesta tela, em uma frase simples: quem pediu lê isto no Slack'),
      },
      (a) =>
        seguro(async () => {
          const limite = limiteDePrints(ctx);
          if (!limite) return recusa('O seu papel não anexa print: conte o resultado em texto.');
          if (printsDaEtapa(ctx) >= limite) return recusa(`Já são ${limite} ${limite === 1 ? 'print' : 'prints'} nesta etapa, e é o limite. O resto, conte em texto.`);
          const conteudo = await fs.readFile(path.resolve(ctx.pasta, a.caminho));
          const print = await guardarPrint(ctx.card, conteudo, a.legenda);
          comentar(ctx.card, { autor: ctx.autor, papel: ctx.papel, tipo: 'print', texto: a.legenda, prints: [print] });
          return ok('Print anexado ao card.');
        }),
    ),
    tool(
      'perguntar',
      'Pergunta técnica para a equipe que cuida do kanban, SEM parar o trabalho: você diz com o que vai seguir e continua. Use só quando a resposta muda o resultado e não há padrão óbvio. Junte tudo em uma pergunta.',
      {
        pergunta: texto(4000),
        opcoes: OPCOES,
        sigo_com: texto(1500).describe('O que você vai fazer enquanto a resposta não chega, em uma ou duas frases simples'),
      },
      (a) =>
        seguro(async () => {
          comentar(ctx.card, { autor: ctx.autor, papel: ctx.papel, tipo: 'pergunta', texto: a.pergunta, opcoes: a.opcoes, seguiuCom: a.sigo_com, chave: ctx.chave });
          return ok('Pergunta publicada. Não espere a resposta: continue agora com o que você disse em sigo_com e termine a etapa. Se a pessoa responder, você será avisado.');
        }),
    ),
    tool(
      'registrar_decisao',
      'Guarda no cérebro do projeto uma decisão que as próximas tarefas precisam respeitar.',
      { titulo: texto(160), decisao: texto(4000), motivo: texto(4000) },
      (a) =>
        seguro(async () => {
          await registrarDecisao(ctx.projeto, { ...a, autor: ctx.autor, card: ctx.card.numero });
          comentar(ctx.card, { autor: ctx.autor, papel: ctx.papel, tipo: 'atualizacao', texto: `Decisão registrada no cérebro: **${a.titulo}**. ${a.decisao}` });
          return ok('Decisão registrada.');
        }),
    ),
  ];

  let avisouDaEspera = false;
  const missao = tool(
    'entregar_missao',
    'Entrega a missão do card e passa o trabalho para os devs. Encerra a sua etapa.',
    {
      resumo: texto(3000).describe('O que será feito e por quê, em linguagem simples para a pessoa do card'),
      analise: texto(20_000).describe('Como funciona hoje, onde mexer (arquivos e funções) e os riscos'),
      criterios: z.array(texto(600)).min(1).max(15).describe('Critérios de aceite verificáveis'),
      plano_de_teste: z.array(texto(1000)).min(1).max(25),
      risco: z
        .enum(RISCOS)
        .describe('baixo: texto, estilo ou ajuste pequeno e isolado, fácil de desfazer. alto: banco de dados, login, permissão, dinheiro, mensagem para cliente, apagar dados ou mexer em muitos lugares. normal: o resto. Na dúvida, o maior.'),
      motivo_do_risco: texto(400).describe('Por que esse risco, em uma frase simples'),
      subtarefas: z
        .array(
          z.object({
            papel: dev,
            titulo: texto(160),
            instrucoes: texto(12_000),
            repos: z.array(z.string()).min(1).describe('Pastas dos repositórios em que esta subtarefa mexe'),
            depende_de: z.array(z.number().int()).default([]).describe('Posições (a partir de 1) das subtarefas anteriores que precisam terminar antes'),
          }),
        )
        .min(1)
        .max(8),
    },
    (a) =>
      seguro(async () => {
        const r: Resultado = {
          tipo: 'missao',
          resumo: a.resumo,
          analise: a.analise,
          criterios: a.criterios,
          planoDeTeste: a.plano_de_teste,
          risco: a.risco,
          motivoDoRisco: a.motivo_do_risco,
          subtarefas: a.subtarefas.map(({ depende_de, ...s }) => ({ ...s, dependeDe: depende_de })),
        };
        const problema = conferirMissao(ctx.projeto, r) ?? (await faltaCommit(ctx));
        if (problema) return recusa(problema);
        const espera = avisouDaEspera ? undefined : esperaEvitavel(r);
        if (espera) {
          avisouDaEspera = true;
          return recusa(espera);
        }
        ctx.resultado = r;
        return ok(ENTREGUE);
      }),
  );

  const manter = tool(
    'manter_missao',
    'A resposta da pessoa não muda a missão: devolve o card para onde estava e o trabalho continua. Encerra a sua etapa.',
    { resumo: texto(1500).describe('Por que nada muda, em uma ou duas frases simples') },
    (a) =>
      seguro(async () => {
        ctx.resultado = { tipo: 'manter', resumo: a.resumo };
        return ok(ENTREGUE);
      }),
  );

  let avisouDaImagem = false;
  const tarefa = tool(
    'entregar_tarefa',
    'Entrega a sua subtarefa, com tudo em commit. Encerra a sua etapa.',
    { resumo: texto(4000).describe('O que mudou e como você verificou, em linguagem simples') },
    (a) =>
      seguro(async () => {
        const problema = await faltaCommit(ctx);
        if (problema) return recusa(problema);
        const imagem = avisouDaImagem ? undefined : await imagemDemais(ctx);
        if (imagem) {
          avisouDaImagem = true;
          return recusa(imagem);
        }
        ctx.resultado = { tipo: 'tarefa', resumo: a.resumo };
        return ok(ENTREGUE);
      }),
  );

  let avisouDaTela = false;
  const veredito = tool(
    'entregar_veredito',
    'Entrega o resultado dos testes: aprova o card ou devolve para os devs. Encerra a sua etapa.',
    {
      aprovado: z.boolean(),
      resumo: texto(4000).describe('O que foi testado e o resultado, em linguagem simples'),
      mudou_tela: z.boolean().describe('true se quem usa o sistema vai ver algo diferente em alguma tela'),
      criterios: z.array(z.object({ ok: z.boolean(), evidencia: texto(1500).describe('O que você viu') })).describe('Um por critério de aceite, na mesma ordem'),
      problemas: z
        .array(
          z.object({
            papel: dev,
            titulo: texto(160),
            descricao: texto(6000).describe('Passos, o que era esperado e o que aconteceu'),
            repos: z.array(z.string()).min(1),
          }),
        )
        .max(8)
        .default([]),
    },
    (a) =>
      seguro(async () => {
        const r: Resultado = {
          tipo: 'veredito',
          aprovado: a.aprovado,
          resumo: a.resumo,
          criterios: a.criterios.map((c, i) => ({ ...c, criterio: ctx.card.missao?.criterios[i] ?? `Critério ${i + 1}` })),
          problemas: a.problemas,
          mudouTela: a.mudou_tela,
        };
        const problema = conferirVeredito(ctx.card, ctx.projeto, r, printsDaEtapa(ctx)) ?? (await faltaCommit(ctx));
        if (problema) return recusa(problema);
        const tela = avisouDaTela ? undefined : telaSemPrint(ctx.card, r);
        if (tela) {
          avisouDaTela = true;
          return recusa(tela);
        }
        ctx.resultado = r;
        return ok(ENTREGUE);
      }),
  );

  const ambiente = tool(
    'entregar_ambiente',
    'Entrega o mapa do projeto e o roteiro do ambiente de teste. Encerra a sua etapa.',
    {
      situacao: z.enum(['pronto', 'parcial']),
      resumo: texto(3000).describe('O que está funcionando e o que falta, em linguagem simples'),
      mapa: texto(40_000).describe('Markdown: o que o sistema faz e como está organizado'),
      roteiro: texto(40_000).describe('Markdown: comandos exatos para instalar, subir, entrar, testar e encerrar'),
    },
    (a) =>
      seguro(async () => {
        if (a.situacao === 'pronto' && !printsDaEtapa(ctx)) return recusa('Anexe pelo menos um print do sistema rodando antes de entregar como pronto.');
        ctx.resultado = { tipo: 'ambiente', ...a };
        return ok(ENTREGUE);
      }),
  );

  // Só quem monta a missão pergunta a quem pediu: depois dela, o que foi pedido já está decidido.
  const perguntarAoSolicitante = tool(
    'perguntar_ao_solicitante',
    'Pergunta a quem PEDIU o card, quando você não tem certeza de que entendeu o pedido (o que a pessoa quer, em que tela, qual comportamento espera) e um palpite errado faria a equipe construir a coisa errada. O card PARA até a pessoa responder. Não use para dúvida técnica: essa vai em `perguntar`.',
    {
      pergunta: texto(1500).describe('Uma pergunta só, em palavras simples, para alguém que não é de tecnologia'),
      opcoes: OPCOES,
    },
    (a) =>
      seguro(async () => {
        if (perguntasAbertas(ctx.card).some((p) => p.para === 'solicitante')) return recusa('Já existe uma pergunta esperando quem pediu. Encerre agora e espere a resposta.');
        comentar(ctx.card, { autor: ctx.autor, papel: ctx.papel, tipo: 'pergunta', texto: a.pergunta, opcoes: a.opcoes, para: 'solicitante', chave: ctx.chave });
        ctx.esperando = true;
        return ok('Pergunta enviada para quem pediu. Encerre agora a sua resposta, sem entregar a missão e sem chamar outras ferramentas: quando a pessoa responder, você continua desta mesma conversa.');
      }),
  );

  const entrega = ctx.chave === 'ambiente' ? [ambiente] : ctx.chave === 'missao' ? [missao, perguntarAoSolicitante, ...(ctx.card.conferencia ? [manter] : [])] : ctx.chave === 'teste' ? [veredito] : [tarefa];
  return createSdkMcpServer({ name: 'kanban', version: '1.0.0', tools: [...comuns, ...entrega], alwaysLoad: true });
}
