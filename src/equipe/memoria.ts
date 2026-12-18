// =============================================================================
// O cérebro de cada projeto, dentro do cérebro do Habblaud (versionado com git):
//
//   brain/projetos/<id>/mapa.md       o que o sistema é e como está organizado
//   brain/projetos/<id>/ambiente.md   como subir e testar
//   brain/projetos/<id>/decisoes.md   tudo que foi decidido, com o motivo
//   brain/projetos/<id>/entregas.md   o que cada card entregou
//
// O INDEX.md ganha uma linha por projeto, então o chat também enxerga.
// =============================================================================

import fs from 'node:fs/promises';
import path from 'node:path';
import { commitBrain } from '../brain.js';
import { config } from '../config.js';
import type { Projeto } from './tipos.js';

export const ARQUIVOS_DA_MEMORIA = ['mapa', 'ambiente', 'decisoes', 'entregas'] as const;
export type ArquivoDaMemoria = (typeof ARQUIVOS_DA_MEMORIA)[number];

const TITULO: Record<ArquivoDaMemoria, string> = {
  mapa: 'Mapa do projeto',
  ambiente: 'Ambiente de teste',
  decisoes: 'Decisões',
  entregas: 'Entregas',
};

const pasta = (id: string) => path.join(config.brainDir, 'projetos', id);
const arquivo = (id: string, nome: ArquivoDaMemoria) => path.join(pasta(id), `${nome}.md`);
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

let fila: Promise<unknown> = Promise.resolve();
function emFila<T>(fn: () => Promise<T>): Promise<T> {
  const proxima = fila.then(fn, fn);
  fila = proxima.catch(() => undefined);
  return proxima;
}

export async function lerMemoria(id: string, nome: ArquivoDaMemoria): Promise<string> {
  return fs.readFile(arquivo(id, nome), 'utf8').catch(() => '');
}

function cabecalho(projeto: Projeto, nome: ArquivoDaMemoria): string {
  return `---\ntitulo: ${TITULO[nome]} — ${projeto.nome.replace(/\n/g, ' ')}\ntags: [projeto, ${projeto.id}]\natualizado: ${hoje()}\n---\n`;
}

const semCabecalho = (texto: string) => texto.replace(/^---\n[\s\S]*?\n---\n?/, '');

async function garantirNoIndice(projeto: Projeto): Promise<void> {
  const indice = path.join(config.brainDir, 'INDEX.md');
  const atual = await fs.readFile(indice, 'utf8').catch(() => '# Índice do cérebro\n');
  if (atual.includes(`projetos/${projeto.id}/`)) return;
  const linha = `- [${projeto.nome}](projetos/${projeto.id}/mapa.md) — mapa; na mesma pasta: ambiente.md (como subir e testar), decisoes.md e entregas.md`;
  const novo = /^## Projetos\s*$/m.test(atual)
    ? atual.replace(/^## Projetos\s*$/m, (t) => `${t.trimEnd()}\n${linha}`)
    : `${atual.trimEnd()}\n\n## Projetos\n${linha}\n`;
  await fs.writeFile(indice, novo);
}

/** Troca o conteúdo inteiro (mapa e ambiente). */
export function escreverMemoria(projeto: Projeto, nome: 'mapa' | 'ambiente', conteudo: string): Promise<void> {
  return emFila(async () => {
    await fs.mkdir(pasta(projeto.id), { recursive: true });
    await fs.writeFile(arquivo(projeto.id, nome), `${cabecalho(projeto, nome)}${semCabecalho(conteudo).trim()}\n`);
    await garantirNoIndice(projeto);
    await commitBrain(`projeto ${projeto.nome}: ${TITULO[nome].toLowerCase()}`);
  });
}

function acrescentar(projeto: Projeto, nome: 'decisoes' | 'entregas', bloco: string, mensagem: string): Promise<void> {
  return emFila(async () => {
    await fs.mkdir(pasta(projeto.id), { recursive: true });
    const corpo = semCabecalho(await lerMemoria(projeto.id, nome)).trim();
    await fs.writeFile(arquivo(projeto.id, nome), `${cabecalho(projeto, nome)}${corpo ? `${corpo}\n\n` : ''}${bloco.trim()}\n`);
    await garantirNoIndice(projeto);
    await commitBrain(mensagem);
  });
}

export interface Decisao {
  titulo: string;
  decisao: string;
  motivo: string;
  autor: string;
  card?: number;
}

const umaLinha = (s: string) => s.replace(/\s+/g, ' ').trim();

export function registrarDecisao(projeto: Projeto, d: Decisao): Promise<void> {
  const bloco = [
    `## ${umaLinha(d.titulo)}`,
    `${hoje()} · ${d.autor}${d.card ? ` · card #${d.card}` : ''}`,
    '',
    d.decisao.trim(),
    ...(d.motivo.trim() ? ['', `**Por quê:** ${d.motivo.trim()}`] : []),
  ].join('\n');
  return acrescentar(projeto, 'decisoes', bloco, `projeto ${projeto.nome}: decisão — ${umaLinha(d.titulo)}`);
}

export function registrarEntrega(projeto: Projeto, numero: number, titulo: string, texto: string): Promise<void> {
  return acrescentar(projeto, 'entregas', `## #${numero} ${umaLinha(titulo)}\n${hoje()}\n\n${texto.trim()}`, `projeto ${projeto.nome}: entrega #${numero}`);
}

function limitar(texto: string, max: number, fim: boolean, caminho: string): string {
  if (texto.length <= max) return texto;
  const aviso = `(cortado: o texto completo está em ${caminho})`;
  return fim ? `${aviso}\n…${texto.slice(-max)}` : `${texto.slice(0, max)}…\n${aviso}`;
}

/** O que a equipe sabe do projeto, para o prompt de cada agente. */
export async function contextoDoProjeto(projeto: Projeto): Promise<string> {
  const trecho = async (nome: ArquivoDaMemoria, max: number, fim: boolean) => {
    const texto = semCabecalho(await lerMemoria(projeto.id, nome)).trim();
    return `# ${TITULO[nome]}\n${texto ? limitar(texto, max, fim, arquivo(projeto.id, nome)) : '(ainda vazio)'}`;
  };
  // Nas decisões e entregas, o que vale é o mais recente.
  return [
    await trecho('mapa', 16_000, false),
    await trecho('ambiente', 12_000, false),
    await trecho('decisoes', 16_000, true),
    await trecho('entregas', 4_000, true),
  ].join('\n\n');
}
