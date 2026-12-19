'use strict';

// Tela Tickets: as dúvidas do Estagiário esperando uma decisão e tudo que entrou no canal.
// Usa $, el, api, fmtWhen, state, setView e closeNav de app.js (só depois que a página carrega).
const telaDeTickets = (() => {
  const SITUACAO = {
    duvida: 'Com dúvida',
    registrado: 'Registrado',
    pronto: 'Pronto, já avisei',
    aberto: 'Registrando…',
    desistiu: 'Não consegui registrar',
    respondida: 'Respondida',
    ignorada: 'Sem resposta',
  };
  const rascunhos = new Map(); // id → texto que a pessoa está escrevendo
  const erros = new Map();
  const enviando = new Set();
  let dados = null;
  let desenhado = '';
  let relogio = null;

  const aberta = () => state.view === 'tickets';
  const escrevendo = () => document.activeElement?.closest?.('#tickets-view textarea');

  async function atualizar() {
    try {
      dados = await api('/tickets');
      const n = dados.resumo?.duvidas ?? 0;
      $('#tickets-badge').textContent = String(n);
      $('#tickets-badge').hidden = n === 0;
      // Não mexe na tela enquanto alguém escreve uma resposta.
      if (aberta() && !escrevendo()) desenhar();
    } catch {
      /* sessão caída ou servidor reiniciando: tenta na próxima */
    }
  }

  function agendar() {
    clearInterval(relogio);
    relogio = setInterval(atualizar, aberta() ? 5_000 : 60_000);
  }

  async function decidir(m, acao) {
    const resposta = rascunhos.get(m.id) ?? m.duvida?.sugestao ?? '';
    enviando.add(m.id);
    erros.delete(m.id);
    desenhar(true);
    try {
      dados = await api('/tickets/decidir', { method: 'POST', body: JSON.stringify({ id: m.id, acao, resposta }) });
      rascunhos.delete(m.id);
    } catch (err) {
      erros.set(m.id, err.message);
    }
    enviando.delete(m.id);
    desenhar(true);
    void atualizar();
  }

  function botao(texto, classe, m, acao) {
    const b = el('button', classe, texto);
    b.type = 'button';
    b.disabled = enviando.has(m.id);
    b.onclick = () => decidir(m, acao);
    return b;
  }

  function link(texto, url) {
    const a = el('a', null, texto);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function cabecalho(m) {
    const p = el('p', 'tk-meta');
    p.append(el('strong', null, m.nome), el('span', null, fmtWhen(m.em)));
    if (m.naThreadDe) p.append(link(`no ticket ${m.naThreadDe.codigo}`, m.naThreadDe.url));
    if (m.link) p.append(link('Ver no Slack', m.link));
    return p;
  }

  function anexos(m) {
    if (!m.anexos.length) return [];
    const d = el('div', 'tk-anexos');
    for (const a of m.anexos) {
      const l = link(a.imagem ? '' : a.nome, a.url);
      if (a.imagem) {
        const img = el('img');
        img.src = a.url;
        img.alt = a.nome;
        img.loading = 'lazy';
        l.append(img);
      }
      d.append(l);
    }
    return [d];
  }

  function cartaoDaDuvida(m) {
    const c = el('article', 'tk-duvida');
    const campo = `tk-${m.id.replace(/\W/g, '-')}`;
    const rotulo = el('label', null, 'Resposta que vai para o Slack');
    rotulo.htmlFor = campo;
    const t = el('textarea');
    t.id = campo;
    t.rows = 3;
    t.placeholder = 'Escreva o que ele deve responder';
    t.value = rascunhos.get(m.id) ?? m.duvida.sugestao;
    t.disabled = enviando.has(m.id);
    const acoes = el('div', 'tk-acoes');
    const responder = botao('Responder', 'btn-primary', m, 'responder');
    const conferir = () => (responder.disabled = enviando.has(m.id) || !t.value.trim());
    t.oninput = () => {
      rascunhos.set(m.id, t.value);
      conferir();
    };
    conferir();
    acoes.append(responder, botao(m.naThreadDe ? 'Anotar na tarefa' : 'Registrar como ticket', 'btn-line', m, 'registrar'), botao('Não responder', 'btn-ghost', m, 'ignorar'));
    const motivo = el('p', 'tk-motivo');
    motivo.append(el('strong', null, 'A dúvida dele: '), document.createTextNode(m.duvida.motivo));
    c.append(cabecalho(m), el('p', 'tk-texto', m.texto || '(sem texto)'), ...anexos(m), motivo, rotulo, t, acoes);
    if (erros.has(m.id)) {
      const e = el('p', 'tk-erro', erros.get(m.id));
      e.setAttribute('role', 'alert');
      c.append(e);
    }
    return c;
  }

  function linhaDoHistorico(m) {
    const li = el('li', 'tk-linha');
    const topo = cabecalho(m);
    topo.prepend(el('span', `tk-situacao tk-${m.situacao}`, SITUACAO[m.situacao] ?? m.situacao));
    if (m.tarefa) topo.append(link(m.tarefa.codigo, m.tarefa.url));
    if (m.card) topo.append(m.card.url ? link(`card ${m.card.numero}`, m.card.url) : el('span', null, `card ${m.card.numero}`));
    li.append(topo);
    if (m.titulo) li.append(el('p', 'tk-titulo', m.titulo));
    li.append(el('p', 'tk-texto tk-curto', m.texto || '(só anexo)'));
    if (m.decisao?.resposta) li.append(el('p', 'tk-nota', `Você mandou responder: ${m.decisao.resposta}`));
    if (m.situacao === 'ignorada' || m.situacao === 'respondida') li.append(botao('Registrar como ticket', 'btn-line', m, 'registrar'));
    if (erros.has(m.id)) li.append(el('p', 'tk-erro', erros.get(m.id)));
    return li;
  }

  function desenhar(forcar = false) {
    if (!aberta() || !dados) return;
    const agora = JSON.stringify([dados, Math.floor(Date.now() / 60_000)]);
    if (!forcar && agora === desenhado) return;
    desenhado = agora;
    const raiz = $('#tickets-view');
    const dentro = el('div', 'tk-dentro');
    if (!dados.ligado) {
      dentro.append(el('p', 'tk-vazio', 'O Estagiário ainda não tem um canal de tickets configurado (ESTAGIARIO_TICKETS).'));
      return raiz.replaceChildren(dentro);
    }
    const duvidas = dados.mensagens.filter((m) => m.situacao === 'duvida');
    const resto = dados.mensagens.filter((m) => m.situacao !== 'duvida');
    dentro.append(el('h3', null, duvidas.length ? `Esperando você (${duvidas.length})` : 'Esperando você'));
    if (duvidas.length) dentro.append(...duvidas.map(cartaoDaDuvida));
    else dentro.append(el('p', 'tk-vazio', 'Nenhuma dúvida. Quando ele não souber se deve responder, a mensagem aparece aqui e ninguém recebe resposta até você decidir.'));
    dentro.append(el('h3', null, 'O que entrou no canal'));
    if (resto.length) {
      const ol = el('ol', 'tk-lista');
      ol.append(...resto.map(linhaDoHistorico));
      dentro.append(ol);
    } else dentro.append(el('p', 'tk-vazio', 'Nada ainda. As mensagens do canal de tickets aparecem aqui assim que ele lê.'));
    const rolagem = raiz.scrollTop;
    raiz.replaceChildren(dentro);
    raiz.scrollTop = rolagem;
  }

  return {
    abrir() {
      setView('tickets');
      desenhado = '';
      desenhar();
      void atualizar();
      agendar();
    },
    /** Com login: mantém o número de dúvidas no menu. */
    ligar() {
      void atualizar();
      agendar();
    },
    desligar() {
      clearInterval(relogio);
      relogio = null;
    },
  };
})();
