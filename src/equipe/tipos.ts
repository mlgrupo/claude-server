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
 * erro: parou e precisa de alguém. Pergunta técnica em aberto não para o card: ela mora no comentário.
 * esperando: o Orquestrador não sabe se entendeu o pedido e espera a resposta de quem pediu.
 */
export type Estado = 'parado' | 'fila' | 'rodando' | 'erro' | 'esperando';

export const PRIORIDADES = ['urgente', 'alta', 'media', 'baixa'] as const;
export type Prioridade = (typeof PRIORIDADES)[number];

/** Quanto um engano deste card custaria. Quem diz é o Orquestrador, depois de ler o código. */
export const RISCOS = ['baixo', 'normal', 'alto'] as const;
export type Risco = (typeof RISCOS)[number];

/**
 * 0: todo card espera alguém arrastar e aprovar (o padrão).
 * 1: card novo começa sozinho; com risco alto, para depois da missão. Publicar continua sendo de uma pessoa.
 * 2: além disso, publica sozinho o que for de risco baixo e pequeno.
 */
export const AUTONOMIAS = [0, 1, 2] as const;
export type Autonomia = (typeof AUTONOMIAS)[number];

/** Trabalho que o sistema procura sozinho num projeto (src/equipe/rotinas.ts). */
export const ROTINAS = ['falhas', 'dependencias', 'skills', 'erros'] as const;
export type Rotina = (typeof ROTINAS)[number];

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
  /** Ausente: 0. */
  autonomia?: Autonomia;
  /** Endereço que responde 200 quando o sistema está no ar. Com ele, uma publicação que derruba o sistema é desfeita sozinha. */
  saude?: string;
  rotinas?: Rotina[];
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
  /** Só em pergunta: ninguém respondeu ainda. */
  aberta?: boolean;
  /** Só em pergunta: o que a equipe faz enquanto a resposta não chega. */
  seguiuCom?: string;
  /** Só em pergunta: a etapa em que ela foi feita (missao, teste, ambiente ou id da subtarefa). */
  chave?: string;
  /** Só em pergunta: as respostas que o agente sugere, para escolher com um clique. */
  opcoes?: string[];
  /**
   * Só em pergunta. equipe (o padrão): dúvida técnica, fica no kanban e ninguém para.
   * solicitante: não sabe se entendeu o pedido; vai para quem pediu e o card espera.
   */
  para?: 'solicitante' | 'equipe';
}

export interface Subtarefa {
  id: string;
  papel: PapelDev;
  titulo: string;
  instrucoes: string;
  repos: string[];
  dependeDe: string[];
  status: 'pendente' | 'rodando' | 'feita';
  /** 1 = missão original; 2 em diante = correções pedidas pelo Tester ou por você. */
  rodada: number;
  resumo?: string;
}

export interface Missao {
  resumo: string;
  analise: string;
  criterios: string[];
  planoDeTeste: string[];
  /** Ausente: missão de antes de existir o risco. */
  risco?: Risco;
  motivoDoRisco?: string;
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
  /** resposta: parou para ler o que a pessoa respondeu. pergunta: só em cards antigos, quando a pergunta encerrava a etapa. */
  status: 'rodando' | 'ok' | 'erro' | 'parada' | 'resposta' | 'pergunta' | 'interrompida';
  inicio: string;
  fim?: string;
  passos?: number;
  resumo?: string;
}

export interface Entrega {
  branch: string;
  repos: RepoEntregue[];
  em: string;
}

export interface RepoEntregue {
  nome: string;
  commits: number;
  /** A branch do card está no GitHub. */
  publicado: boolean;
  /** Último commit que o sistema mandou para a branch do card. */
  sha?: string;
  pr?: string;
  aviso?: string;
  /** Branch para onde o código vai quando a pessoa aprova (normalmente, main). */
  alvo?: string;
  /** Commit em que o trabalho entrou no alvo. Ausente: ainda não entrou. */
  principal?: string;
  /** Onde o alvo estava antes de o sistema publicar: é para lá que se volta ao desfazer. Ausente: entrou por fora. */
  antes?: string;
  /** Prestes a entrar no alvo. Se o servidor cair logo depois do push, é por aqui que ele sabe o que entrou. */
  enviando?: { sha: string; antes: string };
  /** Entrou numa publicação anterior deste card: a conferência e o desfazer são só da última. */
  antiga?: boolean;
}

/** A conferência depois de publicar (src/equipe/vigia.ts). */
export interface Vigia {
  desde: string;
  /** olhando: ainda conferindo. ok: nada quebrou. sem_sinal: o projeto não tem o que conferir. problema: quebrou e uma pessoa decide. desfazendo: tirando do ar. desfeito: quebrou e a publicação foi desfeita. */
  situacao: 'olhando' | 'ok' | 'sem_sinal' | 'problema' | 'desfazendo' | 'desfeito';
  /** Leituras ruins seguidas do endereço de saúde. */
  falhas: number;
  /** O sistema já estava fora do ar antes desta publicação: a saúde não serve de sinal. */
  jaEstavaFora?: boolean;
  detalhe?: string;
}

/** Ponto de retomada de uma etapa: a sessão do Claude e o que chegou para ela enquanto isso (a resposta de uma pergunta). */
export interface Retomada {
  sessao?: string;
  recado?: string;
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
  /** Por que está em erro. */
  motivo?: string;
  ordem: number;
  origem: 'painel' | 'webhook' | 'sistema';
  externoId?: string;
  criadoEm: string;
  atualizadoEm: string;
  rodada: number;
  /** Quantas dessas rodadas foram do repositório recusando a publicação, e não do Tester reprovando. */
  recusas?: number;
  missao?: Missao;
  subtarefas: Subtarefa[];
  criterios?: CriterioTestado[];
  retomadas: Record<string, Retomada>;
  /** Responderam uma pergunta de uma etapa que já passou: o Orquestrador confere se algo muda. */
  conferencia?: { recado: string; voltarPara: Coluna };
  comentarios: Comentario[];
  execucoes: Execucao[];
  entrega?: Entrega;
  /** Projeto com autonomia: hora de o card sair do Backlog sozinho. Quem move o card antes decide por ele. */
  iniciarEm?: string;
  /** Começou sem ninguém mandar: com risco alto, para depois da missão. */
  sozinho?: boolean;
  /** Alguém pediu este trabalho no Slack e vai aprovar por lá: nunca publica sozinho. */
  pedeAprovacao?: boolean;
  /** Criado por uma rotina. */
  rotina?: Rotina;
  /** O Tester disse que alguma tela mudou: quem aprova recebe o print. */
  mudouTela?: boolean;
  vigia?: Vigia;
  /** Pode publicar sozinho, mas espera a conferência de outro card do projeto: duas ao mesmo tempo, não dá para saber qual quebrou. */
  esperaVez?: boolean;
  /** Quantas vezes a publicação deste card foi desfeita. */
  desfeitos?: number;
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
    | 'card.vigia'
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
