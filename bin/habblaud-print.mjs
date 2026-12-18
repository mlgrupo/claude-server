#!/usr/bin/env node
// Tira um print de uma página (ou de um texto, como a saída de um teste) com o
// Chromium da imagem. Usado pela equipe para provar o que fez.
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';

const AJUDA = `habblaud-print <url> <arquivo.png> [opções]
habblaud-print --texto <arquivo.txt|-> <arquivo.png> [--titulo "npm test"]

  --largura <px>      largura da janela (padrão 1440; celular: 390)
  --altura <px>       altura da janela (padrão 900; celular: 844)
  --inteira           a página inteira, e não só a janela
  --espere <seletor>  espera este elemento aparecer antes do print
  --pausa <ms>        espera a mais antes do print (animações, gráficos)
  --elemento <seletor> só este elemento
  --texto <arquivo>   em vez de uma página, mostra este texto (- lê da entrada)
  --titulo <texto>    título do quadro de texto

Também mostra o status da página e os erros do console. Para login, cliques e
formulários, escreva um script em Python com Playwright (já instalado).`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    largura: { type: 'string', default: '1440' },
    altura: { type: 'string', default: '900' },
    inteira: { type: 'boolean', default: false },
    espere: { type: 'string' },
    pausa: { type: 'string', default: '0' },
    elemento: { type: 'string' },
    texto: { type: 'string' },
    titulo: { type: 'string', default: '' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});
const [alvo, saida] = o.texto ? [undefined, positionals[0]] : positionals;
if (o.help || !saida) {
  console.log(AJUDA);
  process.exit(o.help ? 0 : 1);
}

// O playwright mora no node_modules do servidor, não no projeto testado.
const raiz = process.env.HABBLAUD_RAIZ ?? path.resolve(import.meta.dirname, '..');
const { chromium } = createRequire(path.join(raiz, 'package.json'))('playwright');

const escapar = (t) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
async function lerTexto() {
  if (o.texto !== '-') return fs.readFile(o.texto, 'utf8');
  const partes = [];
  for await (const p of process.stdin) partes.push(p);
  return Buffer.concat(partes).toString('utf8');
}

const navegador = await chromium.launch();
try {
  const pagina = await navegador.newPage({ viewport: { width: Number(o.largura), height: Number(o.altura) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const erros = [];
  pagina.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
  pagina.on('pageerror', (e) => erros.push(String(e)));
  await fs.mkdir(path.dirname(path.resolve(saida)), { recursive: true });

  if (o.texto) {
    // Sem cores ANSI, e só o fim: é onde está o resultado.
    const bruto = (await lerTexto()).replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
    const linhas = bruto.trimEnd().split('\n');
    const corte = linhas.length > 120 ? `… (${linhas.length - 120} linhas antes)\n` : '';
    await pagina.setContent(`<body style="margin:0;background:#0F2A33"><pre style="margin:0;padding:24px;color:#DCE8EC;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere">${
      o.titulo ? `<b style="color:#E6AE3E">$ ${escapar(o.titulo)}</b>\n\n` : ''
    }${escapar(corte + linhas.slice(-120).join('\n'))}</pre></body>`);
    await pagina.locator('pre').screenshot({ path: saida });
  } else {
    const resposta = await pagina.goto(alvo, { waitUntil: 'load', timeout: 60_000 });
    // Página com conexão aberta (SSE, websocket) nunca fica ociosa: segue mesmo assim.
    await pagina.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    if (o.espere) await pagina.waitForSelector(o.espere, { timeout: 30_000 });
    if (Number(o.pausa)) await pagina.waitForTimeout(Number(o.pausa));
    if (o.elemento) await pagina.locator(o.elemento).first().screenshot({ path: saida });
    else await pagina.screenshot({ path: saida, fullPage: o.inteira });
    console.log(`Status ${resposta?.status() ?? '?'} em ${pagina.url()} — título: ${await pagina.title()}`);
    console.log(erros.length ? `Erros no console:\n${erros.slice(0, 15).map((e) => `- ${e.slice(0, 300)}`).join('\n')}` : 'Sem erros no console.');
  }
  console.log(`Print salvo em ${path.resolve(saida)}. Abra para conferir antes de anexar.`);
} catch (err) {
  console.error(`Não consegui tirar o print: ${err.message}`);
  process.exitCode = 1;
} finally {
  await navegador.close();
}
