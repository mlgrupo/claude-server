// Tipos da equipe de agentes: projetos, cards do kanban e o que cada agente entrega.

export type Papel = 'orquestrador' | 'frontend' | 'backend' | 'tester';
export type PapelDev = 'frontend' | 'backend';

export const COLUNAS = ['backlog', 'orquestrador', 'desenvolvimento', 'testes', 'aprovacao', 'concluido'] as const;
export type Coluna = (typeof COLUNAS)[number];

export const NOME_DA_COLUNA: Record<Coluna, string> = {
  backlog: 'Backlog',
  orquestrador: 'Orquestrador',
  desenvolvimento: 'Desenvolvimento',
  testes: 'Testes',
  aprovacao: 'Sua aprovação',
  concluido: 'Concluído',
};

/**
 * parado: ninguém trabalha nele. fila: esperando um agente livre. rodando: em execução.
 * aguardando: um agente fez uma pergunta e espera a resposta. erro: parou e precisa de alguém.
 */
export type Estado = 'parado' | 'fila' | 'rodando' | 'aguardando' | 'erro';

export const PRIORIDADES = ['urgente', 'alta', 'media', 'baixa'] as const;
export type Prioridade = (typeof PRIORIDADES)[number];

export interface Repo {
  /** Nome da pasta do clone (único no projeto). */
  nome: string;
  url: string;
  /** Branch de onde as tarefas partem. Vazio = a padrão do repositório. */
  branch?: string;
}

export type StatusDoAmbiente = 'pendente' | 'preparando' | 'pronto' | 'parcial' | 'erro';

export interface Projeto {
  id: string;
  nome: string;
  descricao: string;
  /** Regras e dicas que a equipe precisa saber (como rodar, o que não mexer…). */
  instrucoes: string;
  repos: Repo[];
  ambiente: { status: StatusDoAmbiente; mensagem?: string; atualizadoEm?: string };
  criadoEm: string;
  atualizadoEm: string;
}

export interface Print {
  arquivo: string;
  legenda: string;
}

export type TipoDeComentario =
  | 'comentario'
  | 'atualizacao'
  | 'pergunta'
  | 'resposta'
  | 'print'
  | 'missao'
  | 'entrega'
  | 'veredito'
  | 'sistema';

export interface Comentario {
  id: string;
  em: string;
  /** "Você", "Sistema", o nome do agente ou de quem mandou pelo webhook. */
  autor: string;
  papel?: Papel;
  tipo: TipoDeComentario;
  texto: string;
  prints?: Print[];
}

export interface Subtarefa {
  id: string;
  papel: PapelDev;
  titulo: string;
  instrucoes: string;
  repos: string[];
  dependeDe: string[];
  status: 'pendente' | 'rodando' | 'aguardando' | 'feita';
  /** 1 = missão original; 2 em diante = correções pedidas pelo Tester ou por você. */
  rodada: number;
  resumo?: string;
}

export interface Missao {
  resumo: string;
  analise: string;
  criterios: string[];
  planoDeTeste: string[];
}

export interface CriterioTestado {
  criterio: string;
  ok: boolean;
  evidencia: string;
}

export interface Execucao {
  id: string;
  papel: Papel;
  membro: string;
  /** missao | teste | ambiente | id da subtarefa. */
  chave: string;
  titulo: string;
  status: 'rodando' | 'ok' | 'erro' | 'parada' | 'pergunta' | 'interrompida';
  inicio: string;
  fim?: string;
  passos?: number;
  resumo?: string;
}

export interface Entrega {
  branch: string;
  repos: Array<{ nome: string; commits: number; publicado: boolean; pr?: string; aviso?: string }>;
  em: string;
}

/** Ponto de retomada de uma etapa: a sessão do Claude e, se houve pergunta, a resposta. */
export interface Retomada {
  sessao?: string;
  resposta?: string;
  /** Quantas vezes o servidor reiniciou no meio desta etapa. */
  reinicios: number;
  inicio: string;
}

export interface Card {
  id: string;
  numero: number;
  /** ambiente = clonar, mapear e deixar o projeto rodando (criado sozinho ao cadastrar o projeto). */
  tipo: 'tarefa' | 'ambiente';
  titulo: string;
  descricao: string;
  projetoId: string;
  prioridade: Prioridade;
  coluna: Coluna;
  estado: Estado;
  /** Por que está em erro, ou a pergunta em aberto. */
  motivo?: string;
  ordem: number;
  origem: 'painel' | 'webhook' | 'sistema';
  externoId?: string;
  criadoEm: string;
  atualizadoEm: string;
  rodada: number;
  missao?: Missao;
  subtarefas: Subtarefa[];
  criterios?: CriterioTestado[];
  retomadas: Record<string, Retomada>;
  comentarios: Comentario[];
  execucoes: Execucao[];
  entrega?: Entrega;
}

/** O que muda num card: vai para a tela ao vivo e para os webhooks de saída. */
export interface Mudanca {
  evento:
    | 'card.criado'
    | 'card.editado'
    | 'card.movido'
    | 'card.estado'
    | 'card.comentario'
    | 'card.missao'
    | 'card.subtarefa'
    | 'card.veredito'
    | 'card.entrega'
    | 'card.apagado'
    | 'projeto.ambiente';
  dados: Record<string, unknown>;
}

export class ErroDaEquipe extends Error {
  constructor(
    readonly status: number,
    mensagem: string,
  ) {
    super(mensagem);
  }
}
