// Quadro de perguntas da equipe, por cima do escritório (o portão põe este script na página).
// A equipe não para quando pergunta: aqui a pergunta fica à vista até alguém responder no card.
(() => {
  const CADA_MS = 10_000;
  const VISTAS = 'equipe-perguntas-vistas';
  const h = (tag, props, ...filhos) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...filhos.filter(Boolean));
    return n;
  };
  /** Markdown vira texto simples; nada do que os agentes escrevem entra como HTML. */
  const limpo = (s) => s.replace(/\*\*|__|`/g, '').replace(/^#{1,6}\s+/gm, '').replace(/^(\s*)[-*]\s+/gm, '$1• ').replace(/\n{3,}/g, '\n\n').trim();
  const lerVistas = () => {
    try {
      return JSON.parse(localStorage.getItem(VISTAS)) ?? [];
    } catch {
      return [];
    }
  };

  const estilo = h('style', { textContent: `
    #equipe-perguntas { position: fixed; top: 64px; left: 50%; transform: translateX(-50%); z-index: 44; width: min(440px, calc(100vw - 24px)); font: 14px/1.45 system-ui, sans-serif; color: #e9eef5; }
    #equipe-perguntas[hidden] { display: none; }
    #equipe-perguntas > button { display: block; margin: 0 auto; padding: 8px 14px; border: 2px solid #d99a1e; border-radius: 8px; background: #2a2210; color: #ffe2a3; font: 600 14px/1.2 system-ui, sans-serif; cursor: pointer; box-shadow: 0 4px 16px #0008; }
    #equipe-perguntas ol { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 8px; max-height: min(60vh, 520px); overflow: auto; }
    #equipe-perguntas.fechado ol { display: none; }
    #equipe-perguntas li { padding: 12px 14px; border: 1px solid #d99a1e; border-radius: 8px; background: #171b25f5; box-shadow: 0 8px 24px #0009; }
    #equipe-perguntas .quem { margin: 0 0 6px; color: #ffcf6b; font-weight: 600; }
    #equipe-perguntas .texto { margin: 0; white-space: pre-line; max-height: 9.5em; overflow: auto; }
    #equipe-perguntas .segue { margin: 8px 0 0; color: #a9b6c8; white-space: pre-line; }
    #equipe-perguntas a { display: inline-block; margin-top: 10px; padding: 7px 12px; border-radius: 6px; background: #d99a1e; color: #1a1406; font-weight: 600; text-decoration: none; }
    #equipe-perguntas :is(a, button):focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  ` });
  const titulo = h('button', { type: 'button' });
  const lista = h('ol');
  const caixa = h('section', { id: 'equipe-perguntas', hidden: true, className: 'fechado' }, titulo, lista);
  caixa.setAttribute('aria-label', 'Perguntas da equipe');

  let perguntas = [];
  const abrir = (sim) => {
    caixa.classList.toggle('fechado', !sim);
    titulo.setAttribute('aria-expanded', String(sim));
    // Fechou depois de ver: só abre sozinho de novo quando chegar pergunta nova.
    if (!sim) localStorage.setItem(VISTAS, JSON.stringify(perguntas.map((p) => p.id)));
  };
  titulo.onclick = () => abrir(caixa.classList.contains('fechado'));

  function pintar(novas) {
    const mudou = novas.map((p) => p.id).join() !== perguntas.map((p) => p.id).join();
    perguntas = novas;
    caixa.hidden = !novas.length;
    if (!mudou) return;
    titulo.textContent = `❓ ${novas.length} ${novas.length === 1 ? 'pergunta' : 'perguntas'} da equipe para você`;
    lista.replaceChildren(...novas.map((p) => h('li', {},
      h('p', { className: 'quem', textContent: `${p.autor} perguntou no card #${p.card.numero}: ${p.card.titulo}` }),
      h('p', { className: 'texto', textContent: limpo(p.texto) }),
      h('p', { className: 'segue', textContent: p.seguiuCom ? `Ninguém está parado. Enquanto isso: ${limpo(p.seguiuCom)}` : 'Ninguém está parado: a equipe segue com a opção mais segura.' }),
      h('a', { href: p.url, target: '_blank', rel: 'noopener', textContent: 'Responder no card' }))));
    const vistas = lerVistas();
    if (novas.some((p) => !vistas.includes(p.id))) abrir(true);
  }

  async function olhar() {
    try {
      const r = await fetch('/__equipe/perguntas');
      if (r.ok) pintar(await r.json());
    } catch {
      // sem rede agora: tenta na próxima volta
    }
  }
  document.head.append(estilo);
  document.body.append(caixa);
  void olhar();
  setInterval(olhar, CADA_MS);
  document.addEventListener('visibilitychange', () => !document.hidden && void olhar());
})();
