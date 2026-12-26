// O relatório da pesquisa, desenhado: um arquivo HTML só, sem script e sem nada de
// fora, que abre em qualquer navegador e no celular e dá para imprimir. O modelo
// manda o conteúdo; todo texto passa por escape, então nada do que alguém escreveu
// no HofOS vira código na página.

export interface SecaoDoRelatorio {
  titulo: string;
  tipo: 'texto' | 'ficha' | 'linha_do_tempo' | 'tabela' | 'barras';
  texto: string;
  itens: Array<{ rotulo: string; valor: string }>;
  eventos: Array<{ data: string; titulo: string; texto: string }>;
  colunas: string[];
  linhas: string[][];
  fonte: string;
}

export interface Relatorio {
  titulo: string;
  subtitulo: string;
  resumo: string[];
  numeros: Array<{ rotulo: string; valor: string; detalhe: string }>;
  secoes: SecaoDoRelatorio[];
  naoAchei: string[];
  /** O que vai escrito no Slack, junto do arquivo. */
  mensagem: string;
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const paragrafos = (s: string) => s.split(/\n+/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('');

/** "R$ 1.234,50", "1.234", "12,5%" ou "3.5": o número que está dentro. */
export function lerNumero(s: string): number | undefined {
  const m = s.match(/-?\d[\d.,]*/)?.[0].replace(/[.,]$/, '');
  if (!m) return undefined;
  const brasileiro = m.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(m);
  const n = Number(brasileiro ? m.replace(/\./g, '').replace(',', '.') : m);
  return Number.isFinite(n) ? n : undefined;
}

function barras(s: SecaoDoRelatorio): string {
  const itens = s.itens.map((i) => ({ ...i, n: lerNumero(i.valor) })).filter((i) => i.n !== undefined && i.n >= 0) as Array<{ rotulo: string; valor: string; n: number }>;
  // Sem número em algum item, barra mentiria: mostra como ficha.
  if (itens.length !== s.itens.length || itens.length < 2) return ficha(s);
  const maior = Math.max(...itens.map((i) => i.n)) || 1;
  return `<div class="barras" role="list">${itens
    .map((i) => `<div class="barra" role="listitem" title="${esc(i.rotulo)}: ${esc(i.valor)}"><span class="nome">${esc(i.rotulo)}</span><span class="trilho"><i style="width:${((i.n / maior) * 100).toFixed(1)}%"></i></span><b>${esc(i.valor)}</b></div>`)
    .join('')}</div>`;
}

const ficha = (s: SecaoDoRelatorio) => `<dl class="ficha">${s.itens.map((i) => `<div><dt>${esc(i.rotulo)}</dt><dd>${esc(i.valor) || '<span class="fraco">sem registro</span>'}</dd></div>`).join('')}</dl>`;

const tempo = (s: SecaoDoRelatorio) =>
  `<ol class="tempo">${s.eventos.map((e) => `<li><time>${esc(e.data)}</time><div><b>${esc(e.titulo)}</b>${paragrafos(e.texto)}</div></li>`).join('')}</ol>`;

function tabela(s: SecaoDoRelatorio): string {
  // Coluna em que todo valor é número se lê melhor alinhada à direita.
  const numerica = s.colunas.map((_, i) => s.linhas.length > 0 && s.linhas.every((l) => !l[i] || /^(R\$\s*)?-?[\d.,]+\s*%?$/.test(l[i].trim())));
  const celula = (tag: 'th' | 'td', v: string, i: number) => `<${tag}${numerica[i] ? ' class="num"' : ''}${tag === 'th' ? ' scope="col"' : ''}>${esc(v)}</${tag}>`;
  return `<div class="rola" tabindex="0" role="region" aria-label="${esc(s.titulo)}"><table><thead><tr>${s.colunas.map((c, i) => celula('th', c, i)).join('')}</tr></thead><tbody>${s.linhas
    .map((l) => `<tr>${s.colunas.map((_, i) => celula('td', l[i] ?? '', i)).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}

const TEM: Record<SecaoDoRelatorio['tipo'], (s: SecaoDoRelatorio) => boolean> = {
  texto: (s) => Boolean(s.texto.trim()),
  ficha: (s) => s.itens.length > 0,
  barras: (s) => s.itens.length > 0,
  linha_do_tempo: (s) => s.eventos.length > 0,
  tabela: (s) => s.colunas.length > 0 && s.linhas.length > 0,
};
const DESENHO: Record<SecaoDoRelatorio['tipo'], (s: SecaoDoRelatorio) => string> = { texto: () => '', ficha, barras, linha_do_tempo: tempo, tabela };

const CSS = `
:root{color-scheme:light;--fundo:#f6f6f4;--papel:#fff;--texto:#191919;--fraco:#666;--linha:#e3e3df;--cor:#257de0;--trilho:#ecefF3}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--fundo:#111;--papel:#191919;--texto:#efefef;--fraco:#9c9c9c;--linha:#2e2e2e;--cor:#338ced;--trilho:#262a30}}
*{box-sizing:border-box}
body{margin:0;background:var(--fundo);color:var(--texto);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}
main{max-width:920px;margin:0 auto;padding:40px 20px 64px}
h1{font-size:clamp(26px,5vw,38px);line-height:1.15;margin:0;text-wrap:balance}
.sub{color:var(--fraco);font-size:18px;margin:8px 0 0}
.quando{color:var(--fraco);font-size:13px;margin:12px 0 28px}
section{background:var(--papel);border:1px solid var(--linha);border-radius:12px;padding:20px 24px;margin:16px 0}
h2{font-size:18px;margin:0 0 12px}
p{margin:0 0 10px;max-width:70ch}p:last-child{margin-bottom:0}
section ul{margin:0;padding-left:20px}.resumo li{margin:6px 0;max-width:70ch}.resumo li:first-child{font-weight:600}
.numeros{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:16px 0}
.numeros div{background:var(--papel);border:1px solid var(--linha);border-radius:12px;padding:16px}
.numeros span{display:block;color:var(--fraco);font-size:13px}.numeros b{display:block;font-size:26px;line-height:1.2;margin:4px 0}
.ficha{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px 24px;margin:0}
dt{color:var(--fraco);font-size:13px}dd{margin:0;font-weight:500}
.tempo{list-style:none;margin:0;padding:0}
.tempo li{display:grid;grid-template-columns:104px 1fr;gap:16px;position:relative}
.tempo li>div{padding-bottom:18px}.tempo li:last-child>div{padding-bottom:0}
.tempo time{color:var(--fraco);font-size:13px;padding-top:3px;font-variant-numeric:tabular-nums}
.tempo li>div{border-left:2px solid var(--linha);padding-left:18px;position:relative;min-width:0}
.tempo li>div::before{content:"";position:absolute;left:-6px;top:7px;width:10px;height:10px;border-radius:50%;background:var(--cor);border:2px solid var(--papel)}
.tempo p{margin:2px 0 0;color:var(--fraco)}
.barra{display:grid;grid-template-columns:minmax(90px,30%) 1fr auto;gap:12px;align-items:center;padding:5px 0}
.barra .nome{font-size:14px}.barra b{font-size:14px;font-variant-numeric:tabular-nums}
.trilho{height:14px}.trilho i{display:block;height:100%;min-width:2px;background:var(--cor);border-radius:0 4px 4px 0}
.barra:hover .trilho{background:var(--trilho)}
.rola{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}
th{color:var(--fraco);font-weight:500;font-size:13px}th,td{text-align:left;padding:8px 12px 8px 0;border-bottom:1px solid var(--linha);vertical-align:top;min-width:90px;overflow-wrap:normal}
.num{text-align:right;font-variant-numeric:tabular-nums}tbody tr:last-child td{border-bottom:0}
.fonte,.fraco{color:var(--fraco)}.fonte{font-size:13px;margin:14px 0 0}
footer{color:var(--fraco);font-size:13px;margin-top:28px}
@media (max-width:560px){main{padding:24px 14px 48px}section{padding:16px}.tempo li{grid-template-columns:1fr;gap:2px}}
@media print{body{background:#fff}section,.numeros div{break-inside:avoid}}
`;

export function desenharRelatorio(r: Relatorio, quem: string, agora = Date.now()): string {
  const quando = new Date(agora).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'long', timeStyle: 'short' });
  const secoes = r.secoes.filter((s) => TEM[s.tipo]?.(s) || s.texto?.trim());
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(r.titulo)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<header>
<h1>${esc(r.titulo)}</h1>
${r.subtitulo.trim() ? `<p class="sub">${esc(r.subtitulo)}</p>` : ''}
<p class="quando">Pesquisa no HofOS em ${esc(quando)}, a pedido de ${esc(quem)}</p>
</header>
${r.resumo.length ? `<section class="resumo"><h2>O que importa</h2><ul>${r.resumo.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
${r.numeros.length ? `<div class="numeros">${r.numeros.slice(0, 6).map((n) => `<div><span>${esc(n.rotulo)}</span><b>${esc(n.valor)}</b><span>${esc(n.detalhe)}</span></div>`).join('')}</div>` : ''}
${secoes.map((s) => `<section><h2>${esc(s.titulo)}</h2>${paragrafos(s.texto)}${TEM[s.tipo](s) ? DESENHO[s.tipo](s) : ''}${s.fonte.trim() ? `<p class="fonte">Fonte: ${esc(s.fonte)}</p>` : ''}</section>`).join('\n')}
${r.naoAchei.length ? `<section><h2>O que não encontrei</h2><ul>${r.naoAchei.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
<footer>Uso interno. Tem dados de clientes: não encaminhe para fora da empresa.</footer>
</main>
</body>
</html>
`;
}

/** "Tudo sobre a Fulana" vira tudo-sobre-a-fulana-2026-12-26.html. */
export function nomeDoArquivo(titulo: string, agora = Date.now()): string {
  const base = titulo.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${base || 'pesquisa'}-${new Date(agora).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })}.html`;
}
