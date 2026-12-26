// Rotas da equipe: /api/equipe/* (com login), o webhook de entrada (com token
// próprio) e os prints por link assinado.

import { Router, type NextFunction, type Request, type Response } from 'express';
import { linkAssinadoValido } from '../auth.js';
import {
  aceitarPublicacao,
  comentarComoPessoa,
  desfazerPublicacao,
  despachar,
  moverCard,
  ouvirAoVivo,
  pararCard,
  prepararAmbiente,
  publicarAprovado,
  quadro,
  removerCard,
  removerProjeto,
  tentarDeNovo,
} from './fluxo.js';
import {
  caminhoDoPrint,
  criarCard,
  criarProjeto,
  definirVariaveis,
  editarCard,
  editarProjeto,
  guardarPrint,
  lerExecucao,
  obterCard,
  obterProjeto,
  ouvirQuadro,
} from './loja.js';
import { ARQUIVOS_DA_MEMORIA, lerMemoria, registrarDecisao } from './memoria.js';
import { COLUNAS, ErroDaEquipe, type Coluna, type Print } from './tipos.js';
import {
  apagarDestino,
  cardParaWebhook,
  criarDestino,
  editarDestino,
  receberCard,
  testarDestino,
  tokenDoWebhookValido,
  trocarToken,
  verIntegracoes,
} from './webhooks.js';

type Rota = (req: Request, res: Response) => unknown;
const rota = (fn: Rota) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve()
    .then(() => fn(req, res))
    .catch((err: unknown) => {
      if (err instanceof ErroDaEquipe) res.status(err.status).json({ error: err.message });
      else next(err);
    });
};

const corpo = (req: Request) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}) as Record<string, unknown>;
const card = (req: Request) => obterCard(String(req.params.id));
const projeto = (req: Request) => obterProjeto(String(req.params.id));

const MAX_IMAGENS = 8;

async function lerImagens(c: ReturnType<typeof card>, bruto: unknown): Promise<Print[]> {
  if (!Array.isArray(bruto) || !bruto.length) return [];
  if (bruto.length > MAX_IMAGENS) throw new ErroDaEquipe(400, `no máximo ${MAX_IMAGENS} imagens por vez`);
  const prints: Print[] = [];
  for (const img of bruto as Array<Record<string, unknown>>) {
    const base64 = typeof img?.base64 === 'string' ? img.base64.replace(/^data:[^,]*,/, '') : '';
    if (!base64) throw new ErroDaEquipe(400, 'imagem sem conteúdo');
    prints.push(await guardarPrint(c, Buffer.from(base64, 'base64'), typeof img.nome === 'string' ? img.nome : ''));
  }
  return prints;
}

function enviarPrint(res: Response, cardId: string, arquivo: string): void {
  const caminho = caminhoDoPrint(cardId, arquivo);
  if (!caminho) {
    res.status(404).json({ error: 'print não encontrado' });
    return;
  }
  // O nome é único por conteúdo: pode ficar no cache do navegador.
  res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
  res.sendFile(caminho, { dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'print não encontrado' });
  });
}

/** Precisa vir depois de requireAuth e requireJsonBody. */
export function rotasDaEquipe(): Router {
  const r = Router();

  r.get('/quadro', rota((_req, res) => res.json(quadro())));
  r.get('/eventos', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const enviar = (tipo: string, dados: unknown) => res.write(`event: ${tipo}\ndata: ${JSON.stringify(dados)}\n\n`);
    enviar('quadro', quadro());
    const pararQuadro = ouvirQuadro(() => enviar('quadro', quadro()));
    const pararAoVivo = ouvirAoVivo((e) => enviar('aovivo', e));
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    req.on('close', () => {
      clearInterval(ping);
      pararQuadro();
      pararAoVivo();
    });
  });

  // ---- Cards ----
  r.post('/cards', rota(async (req, res) => {
    const b = corpo(req);
    const novo = criarCard({ titulo: b.titulo, descricao: b.descricao, projetoId: String(b.projetoId ?? ''), prioridade: b.prioridade }, 'painel');
    const prints = await lerImagens(novo, b.imagens);
    if (prints.length) comentarComoPessoa(novo, 'Imagens do pedido', prints);
    res.status(201).json(novo);
  }));
  r.get('/cards/:id', rota((req, res) => res.json(card(req))));
  r.patch('/cards/:id', rota((req, res) => {
    const c = card(req);
    editarCard(c, corpo(req));
    res.json(c);
  }));
  r.delete('/cards/:id', rota(async (req, res) => {
    await removerCard(card(req));
    res.json({ ok: true });
  }));
  r.post('/cards/:id/mover', rota((req, res) => {
    const b = corpo(req);
    if (!COLUNAS.includes(b.coluna as Coluna)) throw new ErroDaEquipe(400, `coluna inválida. Use: ${COLUNAS.join(', ')}`);
    const c = card(req);
    moverCard(c, b.coluna as Coluna, typeof b.ordem === 'number' && Number.isFinite(b.ordem) ? b.ordem : undefined);
    res.json(c);
  }));
  r.post('/cards/:id/comentarios', rota(async (req, res) => {
    const b = corpo(req);
    const c = card(req);
    comentarComoPessoa(c, typeof b.texto === 'string' ? b.texto : '', await lerImagens(c, b.imagens), {
      confirma: b.confirma === true,
      ...(typeof b.pergunta === 'string' ? { pergunta: b.pergunta } : {}),
    });
    res.status(201).json(c);
  }));
  r.post('/cards/:id/desfazer', rota((req, res) => {
    const c = card(req);
    desfazerPublicacao(c, 'Uma pessoa pediu para desfazer.', 'Você');
    res.status(202).json(c);
  }));
  r.post('/cards/:id/publicacao-ok', rota((req, res) => {
    const c = card(req);
    aceitarPublicacao(c);
    res.json(c);
  }));
  r.post('/cards/:id/parar', rota((req, res) => {
    const c = card(req);
    pararCard(c);
    res.json(c);
  }));
  r.post('/cards/:id/tentar', rota((req, res) => {
    const c = card(req);
    tentarDeNovo(c);
    res.json(c);
  }));
  // Para um card que foi concluído sem o código entrar na branch principal. Na aprovação, basta mover para Concluído.
  r.post('/cards/:id/publicar', rota((req, res) => {
    const c = card(req);
    publicarAprovado(c);
    res.status(202).json(c);
  }));
  r.get('/cards/:id/prints/:arquivo', rota((req, res) => enviarPrint(res, card(req).id, String(req.params.arquivo))));
  r.get('/cards/:id/execucoes/:execucao', rota(async (req, res) => {
    const e = card(req).execucoes.find((x) => x.id === req.params.execucao);
    if (!e) throw new ErroDaEquipe(404, 'execução não encontrada');
    res.json({ ...e, eventos: await lerExecucao(e.id) });
  }));

  // ---- Projetos ----
  r.post('/projetos', rota((req, res) => {
    const b = corpo(req);
    const p = criarProjeto(b);
    if (b.variaveis) definirVariaveis(p.id, b.variaveis);
    prepararAmbiente(p);
    res.status(201).json(p);
  }));
  r.patch('/projetos/:id', rota((req, res) => {
    const { projeto: p, mudouRepos } = editarProjeto(projeto(req).id, corpo(req));
    // Repositório novo ou trocado: o mapa e o roteiro antigos não valem mais.
    if (mudouRepos) prepararAmbiente(p);
    res.json(p);
  }));
  r.delete('/projetos/:id', rota(async (req, res) => {
    await removerProjeto(projeto(req));
    res.json({ ok: true });
  }));
  r.post('/projetos/:id/ambiente', rota((req, res) => res.status(202).json(prepararAmbiente(projeto(req)))));
  r.put('/projetos/:id/variaveis', rota((req, res) => res.json({ variaveis: definirVariaveis(projeto(req).id, req.body) })));
  r.get('/projetos/:id/memoria', rota(async (req, res) => {
    const { id } = projeto(req);
    res.json(Object.fromEntries(await Promise.all(ARQUIVOS_DA_MEMORIA.map(async (n) => [n, await lerMemoria(id, n)]))));
  }));
  r.post('/projetos/:id/decisoes', rota(async (req, res) => {
    const b = corpo(req);
    const campo = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const titulo = campo(b.titulo, 160);
    const decisao = campo(b.decisao, 4000);
    if (!titulo || !decisao) throw new ErroDaEquipe(400, 'escreva o título e a decisão');
    await registrarDecisao(projeto(req), { titulo, decisao, motivo: campo(b.motivo, 4000), autor: 'Você' });
    res.status(201).json({ decisoes: await lerMemoria(projeto(req).id, 'decisoes') });
  }));

  // ---- Integrações ----
  const verERetornar = (fn: Rota) => rota(async (req, res) => {
    await fn(req, res);
    res.json(verIntegracoes());
  });
  r.get('/integracoes', verERetornar(() => undefined));
  r.post('/integracoes/token', verERetornar(() => trocarToken()));
  r.post('/integracoes/destinos', verERetornar((req) => criarDestino(corpo(req))));
  r.patch('/integracoes/destinos/:id', verERetornar((req) => editarDestino(String(req.params.id), corpo(req))));
  r.delete('/integracoes/destinos/:id', verERetornar((req) => apagarDestino(String(req.params.id))));
  r.post('/integracoes/destinos/:id/testar', verERetornar((req) => testarDestino(String(req.params.id))));

  // Trocou de conta ou destravou algo: olha a fila na hora.
  r.post('/despachar', rota((_req, res) => {
    despachar();
    res.json({ ok: true });
  }));
  return r;
}

/** Fora do login: POST /api/webhooks/kanban com o token da tela Integrações. */
export function rotaDoWebhookDeEntrada(): Router {
  const r = Router();
  r.post(['/', '/:token'], rota((req, res) => {
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : undefined;
    const noCabecalho = req.headers['x-os-devs-token'] ?? req.headers['x-habblaud-token']; // o segundo é o nome de antes
    const enviado = bearer ?? (typeof noCabecalho === 'string' ? noCabecalho : undefined) ?? (req.params.token ? String(req.params.token) : undefined);
    if (!tokenDoWebhookValido(enviado)) return res.status(401).json({ error: 'token do webhook inválido' });
    const { card: c, novo } = receberCard(req.body);
    res.status(novo ? 201 : 200).json({ novo, card: cardParaWebhook(c, obterProjeto(c.projetoId)) });
  }));
  return r;
}

/** Fora do login: o print que foi num webhook, por link assinado com validade. */
export function rotaDosPrintsAssinados(): Router {
  const r = Router();
  r.get('/:card/:arquivo', (req, res) => {
    const { card: cardId, arquivo } = req.params as Record<string, string>;
    if (!linkAssinadoValido(`/prints/${cardId}/${arquivo}`, req.query.ate, req.query.a)) {
      res.status(403).type('text/plain; charset=utf-8').send('Link inválido ou vencido.');
      return;
    }
    enviarPrint(res, cardId, arquivo);
  });
  return r;
}
