// =============================================================================
// Depois de publicar, alguém precisa olhar se quebrou. Aqui o sistema olha: por
// alguns minutos, confere o endereço de saúde do projeto e os testes e o deploy
// que o GitHub mostra ao lado do commit. Este arquivo só diz o que viu; quem
// desfaz, devolve ou chama uma pessoa é o fluxo.
// =============================================================================

import { sinaisDoGitHub, temGitHub, type SinaisDoGitHub } from './repos.js';
import type { Card, Projeto, RepoEntregue, Vigia } from './tipos.js';

/** Um deploy leva alguns minutos, e o erro costuma aparecer logo depois dele. */
export const JANELA_MS = 15 * 60_000;
/** O GitHub demora um pouco para listar os testes de um commit novo. */
const ESPERA_DO_GITHUB_MS = 3 * 60_000;
/** Trocar de versão pode tirar o sistema do ar por um instante: só conta se continuar fora. */
export const FALHAS_SEGUIDAS = 4;

export interface Sinais {
  /** O endereço respondeu bem? */
  saude(url: string): Promise<boolean>;
  github(projeto: Projeto, nome: string, sha: string): Promise<SinaisDoGitHub | undefined>;
  esperar(ms: number): Promise<void>;
}

const reais: Sinais = {
  saude: (url) => fetch(url, { signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'os-devs-vigia' } }).then(
    async (r) => {
      await r.body?.cancel().catch(() => undefined);
      return r.ok;
    },
    () => false,
  ),
  github: sinaisDoGitHub,
  esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
};
let sinais = reais;

/** Os testes trocam a rede por respostas prontas. */
export function usarSinais(s: Partial<Sinais> = {}): void {
  sinais = { ...reais, ...s };
}

/**
 * Lido antes de publicar: queda que já existia não é culpa deste card. Uma leitura ruim
 * só pode ser um soluço da rede, e acreditar nela desligaria a conferência de depois.
 */
export async function estaNoAr(projeto: Projeto): Promise<boolean> {
  if (!projeto.saude) return true;
  for (let i = 0; i < 3; i++) {
    if (i) await sinais.esperar(5_000);
    if (await sinais.saude(projeto.saude)) return true;
  }
  return false;
}

const publicados = (card: Card): RepoEntregue[] => (card.entrega?.repos ?? []).filter((r) => r.principal && !r.antiga);

export function comecarVigia(card: Card, projeto: Projeto, jaEstavaFora: boolean, agora = Date.now()): Vigia {
  const temSinal = projeto.saude || publicados(card).some((r) => temGitHub(projeto, r.nome));
  return {
    desde: new Date(agora).toISOString(),
    situacao: temSinal ? 'olhando' : 'sem_sinal',
    falhas: 0,
    ...(jaEstavaFora ? { jaEstavaFora: true, detalhe: 'O sistema já não respondia antes desta publicação.' } : {}),
  };
}

/** Uma olhada. Devolve a vigia como ficou; `problema` diz o que quebrou em `detalhe`. */
export async function olhar(card: Card, projeto: Projeto, agora = Date.now()): Promise<Vigia> {
  const v: Vigia = { ...card.vigia! };
  const passou = agora - Date.parse(v.desde);
  const usaSaude = Boolean(projeto.saude) && !v.jaEstavaFora;

  if (usaSaude) {
    v.falhas = (await sinais.saude(projeto.saude!)) ? 0 : v.falhas + 1;
    if (v.falhas >= FALHAS_SEGUIDAS) return { ...v, situacao: 'problema', detalhe: `O sistema parou de responder depois da publicação (${projeto.saude}).` };
  }

  let andando = false;
  let vistos = 0;
  for (const r of publicados(card)) {
    if (!temGitHub(projeto, r.nome)) continue;
    const agoraNoGitHub = await sinais.github(projeto, r.nome, r.principal!);
    if (!agoraNoGitHub) continue;
    vistos += agoraNoGitHub.total;
    if (agoraNoGitHub.andando) andando = true;
    if (!agoraNoGitHub.ruins.length) continue;
    // O que já falhava no commit anterior não é deste card.
    const antes = r.antes ? ((await sinais.github(projeto, r.nome, r.antes))?.ruins ?? []) : [];
    const novas = agoraNoGitHub.ruins.filter((n) => !antes.includes(n));
    if (novas.length) return { ...v, situacao: 'problema', detalhe: `Em ${r.nome}, falhou depois da publicação: ${novas.join(', ')}.` };
  }

  if (passou >= JANELA_MS) {
    // Ainda oscilando no fim da janela: olha mais um pouco antes de dar por bom.
    if (usaSaude && v.falhas) return v;
    return { ...v, situacao: usaSaude || vistos ? 'ok' : 'sem_sinal' };
  }
  // Sem endereço de saúde, o fim dos testes já responde.
  if (!usaSaude && passou >= ESPERA_DO_GITHUB_MS && !andando) return { ...v, situacao: vistos ? 'ok' : 'sem_sinal' };
  return v;
}
