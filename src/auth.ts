import crypto from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';

/** Qualquer requisição com cabeçalhos: Request do Express ou o IncomingMessage de um upgrade WebSocket. */
type WithHeaders = { headers: IncomingHttpHeaders };

const COOKIE = 'hb_session';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// Sem SESSION_SECRET, a chave deriva da senha: trocar a senha derruba todas as sessões.
const secret =
  config.sessionSecret ??
  crypto.createHash('sha256').update(`habblaud-session:${config.appPassword ?? ''}`).digest('hex');

function hmac(value: string): string {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function readCookie(req: WithHeaders, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return undefined;
}

function validSessionCookie(req: WithHeaders): boolean {
  const raw = readCookie(req, COOKIE);
  if (!raw) return false;
  const [exp, sig] = raw.split('.');
  if (!exp || !sig) return false;
  if (!safeEqual(sig, hmac(exp))) return false;
  return Number(exp) > Date.now();
}

function validBearer(req: WithHeaders): boolean {
  if (!config.apiToken) return false;
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return false;
  return safeEqual(h.slice(7).trim(), config.apiToken);
}

export function isAuthenticated(req: WithHeaders): boolean {
  return validBearer(req) || validSessionCookie(req);
}

/** Nome do sistema dono do token (CLIENT_TOKENS), ou undefined. Esses tokens só chamam os agentes. */
export function clienteDoToken(req: WithHeaders): string | undefined {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return undefined;
  const enviado = h.slice(7).trim();
  for (const [token, nome] of config.clientTokens) {
    if (safeEqual(enviado, token)) return nome;
  }
  return undefined;
}

/** Login completo (senha ou API_TOKEN) ou token de um sistema cliente. Guarda quem chamou em res.locals.cliente. */
export function requireAgentAccess(req: Request, res: Response, next: NextFunction): void {
  if (isAuthenticated(req)) {
    res.locals.cliente = 'admin';
    return next();
  }
  const cliente = clienteDoToken(req);
  if (cliente) {
    res.locals.cliente = cliente;
    return next();
  }
  res.status(401).json({ erro: 'nao_autenticado', mensagem: 'token inválido' });
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (isAuthenticated(req)) return next();
  res.status(401).json({ error: 'não autenticado' });
}

/**
 * Bloqueia POST/DELETE vindos de formulários de outros sites (CSRF) quando a auth é por cookie.
 * Confere o cabeçalho, não o corpo: o navegador manda DELETE sem corpo, e `req.is()` devolve
 * null quando não há corpo — o botão de apagar conversa caía aqui. Outro site não consegue
 * mandar `Content-Type: application/json` sem preflight de CORS, que este servidor nunca libera.
 */
export function requireJsonBody(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (req.headers.authorization?.startsWith('Bearer ')) return next();
  if (/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return next();
  res.status(415).json({ error: 'use Content-Type: application/json' });
}

// ---- Login com limite de tentativas por IP ----
const attempts = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

export function login(req: Request, res: Response): void {
  const ip = req.ip ?? 'unknown';
  const now = Date.now();
  const entry = attempts.get(ip);
  if (entry && entry.resetAt > now && entry.count >= MAX_ATTEMPTS) {
    res.status(429).json({ error: 'muitas tentativas — aguarde alguns minutos' });
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!config.appPassword || !safeEqual(password, config.appPassword)) {
    const e = entry && entry.resetAt > now ? entry : { count: 0, resetAt: now + WINDOW_MS };
    e.count++;
    attempts.set(ip, e);
    res.status(401).json({ error: 'senha incorreta' });
    return;
  }
  attempts.delete(ip);
  const exp = String(now + MAX_AGE_MS);
  res.cookie(COOKIE, `${exp}.${hmac(exp)}`, {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'lax',
    maxAge: MAX_AGE_MS,
    path: '/',
  });
  res.json({ ok: true });
}

export function logout(_req: Request, res: Response): void {
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
}

// ---- Escritório: o login do Habblaud vale lá, sem pedir senha de novo ----
// /escritorio (já logado) emite um passe de uso único e curto; o domínio do
// escritório troca o passe por um cookie próprio dele (cookie não atravessa domínio).

const COOKIE_ESCRITORIO = 'hb_escritorio';
const PASSE_VALE_MS = 60_000;
const passesUsados = new Map<string, number>();

export function criarPasseDoEscritorio(): string {
  const corpo = `${Date.now() + PASSE_VALE_MS}.${crypto.randomBytes(12).toString('base64url')}`;
  return `${corpo}.${hmac(`escritorio-passe:${corpo}`)}`;
}

/** Confere e queima o passe (cada um entra uma vez só). */
export function usarPasseDoEscritorio(passe: string): boolean {
  const [exp, nonce, sig] = passe.split('.');
  if (!exp || !nonce || !sig) return false;
  if (!safeEqual(sig, hmac(`escritorio-passe:${exp}.${nonce}`))) return false;
  const agora = Date.now();
  if (!(Number(exp) > agora)) return false;
  for (const [n, ate] of passesUsados) if (ate <= agora) passesUsados.delete(n);
  if (passesUsados.has(nonce)) return false;
  passesUsados.set(nonce, Number(exp));
  return true;
}

export function cookieDoEscritorio(): string {
  const exp = String(Date.now() + MAX_AGE_MS);
  return `${COOKIE_ESCRITORIO}=${exp}.${hmac(`escritorio:${exp}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_MS / 1000}${config.secureCookies ? '; Secure' : ''}`;
}

export function sessaoDoEscritorioValida(req: WithHeaders): boolean {
  const raw = readCookie(req, COOKIE_ESCRITORIO);
  if (!raw) return false;
  const [exp, sig] = raw.split('.');
  if (!exp || !sig) return false;
  if (!safeEqual(sig, hmac(`escritorio:${exp}`))) return false;
  return Number(exp) > Date.now();
}

// ---- Links assinados: abrem um print do kanban sem login, por tempo limitado ----

export function assinarLink(caminho: string, ate: number): string {
  return `ate=${ate}&a=${hmac(`link:${caminho}:${ate}`)}`;
}

export function linkAssinadoValido(caminho: string, ate: unknown, assinatura: unknown): boolean {
  if (typeof ate !== 'string' || typeof assinatura !== 'string' || !/^\d{10,16}$/.test(ate)) return false;
  return safeEqual(assinatura, hmac(`link:${caminho}:${ate}`)) && Number(ate) > Date.now();
}
