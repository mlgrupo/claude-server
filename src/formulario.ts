// =============================================================================
// O formulário de ticket no Slack: a janela que a pessoa preenche (projeto,
// solicitação, descrição e prints), a mensagem que o Estagiário posta no canal
// mostrando em que pé o pedido está, e a aba Início com os tickets de cada um.
// Só monta blocos: quem fala com o Slack é o estagiario.ts e o tickets.ts.
// =============================================================================

import type { ArquivoDoSlack, Bloco } from './slack.js';

export const JANELA_DO_TICKET = 'ticket';
export const ABRIR_TICKET = 'abrir_ticket';

const LIMITE = { solicitacao: 150, descricao: 3_000 };

/** O texto vai para o Slack como mrkdwn: nada do que a pessoa escreveu vira menção nem link. */
export const escapar = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const simples = (texto: string) => ({ type: 'plain_text', text: texto, emoji: true });
/** O Slack recusa texto de bloco com mais de 3.000 caracteres. */
const marcado = (texto: string) => ({ type: 'mrkdwn', text: texto.length > 2_900 ? `${texto.slice(0, 2_900)}…` : texto });

export function janelaDoTicket(projetos: Array<{ id: string; nome: string }>): Record<string, unknown> {
  const opcoes = projetos.slice(0, 100).map((p) => ({ text: simples(p.nome.slice(0, 75)), value: p.id }));
  return {
    type: 'modal',
    callback_id: JANELA_DO_TICKET,
    title: simples('Abrir ticket'),
    submit: simples('Enviar'),
    close: simples('Cancelar'),
    blocks: [
      {
        type: 'input',
        block_id: 'projeto',
        label: simples('Projeto'),
        element: { type: 'static_select', action_id: 'v', placeholder: simples('Escolha o sistema'), options: opcoes, ...(opcoes.length === 1 ? { initial_option: opcoes[0] } : {}) },
      },
      {
        type: 'input',
        block_id: 'solicitacao',
        label: simples('Solicitação'),
        hint: simples('Em uma frase, o que você precisa.'),
        element: { type: 'plain_text_input', action_id: 'v', max_length: LIMITE.solicitacao, placeholder: simples('Ex.: A agenda da Dra. Ana não abre no celular') },
      },
      {
        type: 'input',
        block_id: 'descricao',
        label: simples('Descrição'),
        hint: simples('Conte tudo: o que acontece, onde, com quem, desde quando e o que deveria acontecer.'),
        element: { type: 'plain_text_input', action_id: 'v', multiline: true, max_length: LIMITE.descricao },
      },
      {
        type: 'input',
        block_id: 'prints',
        optional: true,
        label: simples('Prints e arquivos'),
        hint: simples('Prints da tela, vídeo ou documento que ajude a entender.'),
        element: { type: 'file_input', action_id: 'v', max_files: 10 },
      },
    ],
  };
}

export interface Envio {
  projeto: string;
  solicitacao: string;
  descricao: string;
  arquivos: ArquivoDoSlack[];
}

type Valores = Record<string, Record<string, { selected_option?: { value?: string }; value?: string | null; files?: ArquivoDoSlack[] }>>;

/** O que a pessoa mandou, ou os erros de cada campo para a janela mostrar. */
export function lerEnvio(janela: { state?: { values?: Valores } }, projetos: string[]): { envio?: Envio; erros?: Record<string, string> } {
  const v = janela.state?.values ?? {};
  const envio: Envio = {
    projeto: v.projeto?.v?.selected_option?.value ?? '',
    solicitacao: (v.solicitacao?.v?.value ?? '').trim().slice(0, LIMITE.solicitacao),
    descricao: (v.descricao?.v?.value ?? '').trim().slice(0, LIMITE.descricao),
    arquivos: (v.prints?.v?.files ?? []).slice(0, 10),
  };
  const erros: Record<string, string> = {};
  if (!projetos.includes(envio.projeto)) erros.projeto = 'Escolha o projeto.';
  if (envio.solicitacao.length < 5) erros.solicitacao = 'Escreva em uma frase o que você precisa.';
  if (envio.descricao.length < 10) erros.descricao = 'Conte um pouco mais, para o time não precisar te perguntar.';
  return Object.keys(erros).length ? { erros } : { envio };
}

// ---------------------------------------------------------------------------
// Em que pé está
// ---------------------------------------------------------------------------

export type Situacao = 'recebido' | 'fila' | 'analise' | 'esperando' | 'desenvolvimento' | 'teste' | 'aprovacao' | 'publicado' | 'pronto' | 'parado' | 'falhou';

const SITUACOES: Record<Situacao, { emoji: string; nome: string; detalhe: string }> = {
  recebido: { emoji: ':inbox_tray:', nome: 'Recebido', detalhe: 'Estou registrando o pedido.' },
  fila: { emoji: ':hourglass_flowing_sand:', nome: 'Na fila', detalhe: 'Registrado. O time ainda não começou.' },
  analise: { emoji: ':mag:', nome: 'Em análise', detalhe: 'O time está entendendo o pedido.' },
  esperando: { emoji: ':raising_hand:', nome: 'Esperando sua resposta', detalhe: 'O time precisa de uma resposta sua para seguir. Veja a pergunta na conversa.' },
  desenvolvimento: { emoji: ':hammer_and_wrench:', nome: 'Em desenvolvimento', detalhe: 'O time está fazendo.' },
  teste: { emoji: ':test_tube:', nome: 'Em teste', detalhe: 'Está pronto e sendo conferido.' },
  aprovacao: { emoji: ':eyes:', nome: 'Em revisão final', detalhe: 'Passou nos testes e espera a aprovação para ir para o ar.' },
  publicado: { emoji: ':rocket:', nome: 'Publicado', detalhe: 'Foi para o ar. Estou conferindo se ficou tudo certo.' },
  pronto: { emoji: ':white_check_mark:', nome: 'Pronto', detalhe: 'Já está valendo. Veja na conversa o que mudou.' },
  parado: { emoji: ':double_vertical_bar:', nome: 'Parado', detalhe: 'O trabalho parou e o time está olhando.' },
  falhou: { emoji: ':warning:', nome: 'Não consegui registrar', detalhe: 'Avise o time de tecnologia.' },
};

/** A situação de um card do kanban, como quem pediu entende. */
export function situacaoDoCard(card: { coluna: string; estado: string } | undefined, pronto: boolean): Situacao {
  if (pronto) return 'pronto';
  if (!card) return 'fila';
  if (card.estado === 'esperando') return 'esperando';
  if (card.estado === 'erro') return 'parado';
  const porColuna: Record<string, Situacao> = { backlog: 'fila', orquestrador: 'analise', desenvolvimento: 'desenvolvimento', testes: 'teste', aprovacao: 'aprovacao', concluido: 'publicado' };
  return porColuna[card.coluna] ?? 'fila';
}

export const nomeDaSituacao = (s: Situacao) => SITUACOES[s].nome;

export interface DadosDoTicket {
  usuario?: string;
  nome: string;
  projetoNome: string;
  solicitacao: string;
  descricao: string;
  /** Código da task e do card, quando já existem. */
  codigo?: string;
  card?: number;
}

const marcar = (usuario: string | undefined, nome: string) => (usuario && /^[UW][A-Z0-9]{2,}$/.test(usuario) ? `<@${usuario}>` : escapar(nome));

/** A mensagem raiz do ticket no canal: o pedido e, embaixo, em que pé está. */
export function mensagemDoTicket(d: DadosDoTicket, s: Situacao): { texto: string; blocos: Bloco[] } {
  const info = SITUACOES[s];
  const rodape = [`Projeto: *${escapar(d.projetoNome)}*`, `Aberto por ${marcar(d.usuario, d.nome)}`, ...(d.codigo ? [escapar(d.codigo)] : []), ...(d.card ? [`Card #${d.card}`] : [])];
  return {
    texto: `Ticket: ${d.solicitacao} (${info.nome})`,
    blocos: [
      { type: 'section', text: marcado(`:ticket: *${escapar(d.solicitacao)}*`) },
      { type: 'section', text: marcado(escapar(d.descricao)) },
      { type: 'context', elements: [marcado(rodape.join('  ·  '))] },
      { type: 'divider' },
      { type: 'section', text: marcado(`${info.emoji} *${info.nome}.* ${info.detalhe}`) },
    ],
  };
}

// ---------------------------------------------------------------------------
// Pergunta com botões na conversa
// ---------------------------------------------------------------------------

/** Botões de uma pergunta. O valor leva o que o clique precisa para achar o ticket. */
export function botoes(blocoId: string, rotulos: string[], valor: (i: number) => Record<string, unknown>, primeiro = true): Bloco {
  return {
    type: 'actions',
    block_id: blocoId,
    elements: rotulos.map((r, i) => ({
      type: 'button',
      action_id: `escolha_${i}`,
      text: simples(r.length > 75 ? `${r.slice(0, 74)}…` : r),
      value: JSON.stringify(valor(i)),
      ...(i === 0 && primeiro ? { style: 'primary' } : {}),
    })),
  };
}

/** A pergunta depois de respondida: some o botão, fica quem escolheu o quê. */
export function perguntaRespondida(pergunta: string, quem: string, escolha: string): Bloco[] {
  return [
    { type: 'section', text: marcado(pergunta) },
    { type: 'context', elements: [marcado(`:white_check_mark: ${escapar(quem)} escolheu: *${escapar(escolha)}*`)] },
  ];
}

// ---------------------------------------------------------------------------
// Aba Início do app
// ---------------------------------------------------------------------------

export interface TicketNaLista {
  titulo: string;
  situacao: Situacao;
  projeto?: string;
  link?: string;
  em: string;
}

export function inicio(tickets: TicketNaLista[], nome: string): Record<string, unknown> {
  const data = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  const abertos = tickets.filter((t) => t.situacao !== 'pronto');
  const prontos = tickets.filter((t) => t.situacao === 'pronto').slice(0, 10);
  const linha = (t: TicketNaLista) => ({
    type: 'section',
    text: marcado(
      `${SITUACOES[t.situacao].emoji} *${t.link ? `<${escapar(t.link)}|${escapar(t.titulo)}>` : escapar(t.titulo)}*\n${SITUACOES[t.situacao].nome}${t.projeto ? `  ·  ${escapar(t.projeto)}` : ''}  ·  ${data(t.em)}`,
    ),
  });
  return {
    type: 'home',
    blocks: [
      { type: 'header', text: simples(`Oi, ${nome.split(' ')[0]}!`) },
      { type: 'section', text: marcado('Precisa de algo do time de tecnologia? Abra um ticket e eu acompanho daqui até ficar pronto. Também respondo dúvidas: é só me mandar uma mensagem.') },
      { type: 'actions', block_id: 'inicio', elements: [{ type: 'button', action_id: ABRIR_TICKET, style: 'primary', text: simples('Abrir ticket') }] },
      { type: 'divider' },
      { type: 'header', text: simples('Seus tickets em andamento') },
      ...(abertos.length ? abertos.slice(0, 25).map(linha) : [{ type: 'context', elements: [marcado('Nenhum agora.')] }]),
      ...(prontos.length ? [{ type: 'header', text: simples('Prontos') }, ...prontos.map(linha)] : []),
    ],
  };
}
