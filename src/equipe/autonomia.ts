// O que a equipe pode publicar sem esperar ninguém (projeto com autonomia 2). A
// lista é de propósito curta: na dúvida, uma pessoa aprova. O risco quem diz é o
// Orquestrador, que é um modelo e pode errar, então o tamanho e os arquivos que
// mudaram também contam, e isso não depende da opinião de ninguém.

import type { Card, Projeto } from './tipos.js';

const MAX_ARQUIVOS = 10;
const MAX_LINHAS = 300;

/** Onde um engano custa caro ou é difícil de desfazer. */
const DELICADOS: Array<[RegExp, string]> = [
  [/(^|\/)(migrations?|migracoes|prisma)\/|\.sql$|\.prisma$/i, 'banco de dados'],
  [/auth|login|senha|passw|permiss|sessao|session|token|guard|role/i, 'login ou permissão'],
  [/pagamento|payment|checkout|cobranca|billing|asaas|stripe|financeir|fatura/i, 'dinheiro'],
  [/(^|\/)\.env|secret|credential|segredo/i, 'segredos'],
  [/(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|requirements[^/]*\.txt|go\.(mod|sum)|Gemfile(\.lock)?)$/i, 'dependências'],
  [/(^|\/)(Dockerfile[^/]*|docker-compose[^/]*|railway\.(json|toml)|nixpacks\.toml|vercel\.json|\.github\/|\.husky\/|\.githooks\/)/i, 'publicação do sistema'],
  [/(^|\/)(SKILL\.md$|skills?\/|\.claude\/|CLAUDE\.md$|AGENTS\.md$)/i, 'instruções dos agentes'],
];

/** Undefined: pode publicar sozinho. Senão, por que uma pessoa precisa aprovar. */
export function porqueNaoPublicaSozinho(card: Card, projeto: Projeto, mudanca: { arquivos: string[]; linhas: number }, perguntas: number): string | undefined {
  if (projeto.autonomia !== 2) return 'este projeto pede aprovação';
  if (!projeto.saude) return 'sem o endereço de saúde do sistema, eu não saberia se quebrei algo';
  if (card.pedeAprovacao) return 'quem pediu no Slack vai conferir';
  // Texto de fora virou código: antes de ir para o ar, alguém lê.
  if (card.origem === 'webhook') return 'o pedido veio de fora do painel';
  if (card.rotina === 'erros') return 'o pedido nasceu de uma mensagem de erro, que pode ter texto de fora';
  if (card.rotina === 'skills' || card.rotina === 'dependencias') return 'atualização de código de terceiros sempre passa por uma pessoa';
  if (card.desfeitos) return 'este card já quebrou algo ao ser publicado';
  if (perguntas) return 'há pergunta sem resposta neste card';
  if (card.missao?.risco !== 'baixo') return `o risco é ${card.missao?.risco ?? 'desconhecido'}`;
  if (!mudanca.arquivos.length) return 'não consegui ver o tamanho da mudança';
  if (mudanca.arquivos.length > MAX_ARQUIVOS || mudanca.linhas > MAX_LINHAS) return `a mudança é grande (${mudanca.arquivos.length} arquivos, ${mudanca.linhas} linhas)`;
  for (const [padrao, assunto] of DELICADOS) {
    // O caminho dentro do repositório: o nome do próprio repositório não conta.
    const arquivo = mudanca.arquivos.find((a) => padrao.test(a.slice(a.indexOf('/') + 1)));
    if (arquivo) return `a mudança mexe em ${assunto} (${arquivo})`;
  }
  return undefined;
}
