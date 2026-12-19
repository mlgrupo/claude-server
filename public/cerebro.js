'use strict';

// Tela Cérebro: as notas como um mapa, do jeito do Obsidian. Cada ponto é uma nota, cada linha é um link.
// Usa $, el, api, renderMd, splitFrontmatter, setView, state e telaPequena de app.js (só depois que a página carrega).
const telaDoCerebro = (() => {
  const CORES = ['#C98F1B', '#3E8EEB', '#C25596']; // uma por cérebro, nesta ordem (conferidas para daltonismo sobre FUNDO)
  const OUTRA = '#8FA6AC';
  const FUNDO = '#0A2129';
  const TEXTO = '#DCEBED';
  const ESPACO = 34; // distância de repouso de um link
  const ALCANCE = 420; // até onde um ponto empurra o outro
  const semMovimento = window.matchMedia('(prefers-reduced-motion: reduce)');

  let nos = [];
  let links = [];
  let vizinhos = [];
  let cerebros = [];
  let porId = new Map();
  let calor = 0; // quanto o desenho ainda se mexe
  let quadro = 0;
  const vista = { x: 0, y: 0, z: 0.5, livre: false };
  let tamanho = { l: 0, a: 0 };
  let apontado = -1;
  let aberta = -1;
  let cerebro = ''; // filtro
  let grupo = '';
  let busca = '';
  let acesos = null;
  let pedido = 0;

  const simples = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const corDe = (n) => CORES[cerebros.findIndex((c) => c.id === n.cerebro)] ?? OUTRA;
  const visivel = (n) => !cerebro || n.cerebro === cerebro;
  const endereco = (id) => `#/cerebro/${encodeURIComponent(id)}`;
  const icone = (d) => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`;

  // ---------------------------------------------------------------- Montagem
  function montar() {
    const raiz = $('#cerebro-view');
    if (raiz.dataset.pronto) return;
    raiz.dataset.pronto = '1';
    raiz.innerHTML = `
      <div class="cb-mapa">
        <canvas id="cb-tela" tabindex="0" role="img" aria-label="Mapa das notas. Use a busca ou a lista para abrir uma nota pelo teclado."></canvas>
        <div class="cb-busca">
          <input id="cb-busca" type="search" placeholder="Buscar nota" aria-label="Buscar nota" autocomplete="off" spellcheck="false">
          <ul id="cb-achados" class="cb-achados" hidden></ul>
        </div>
        <div id="cb-cerebros" class="cb-cerebros" role="group" aria-label="De qual cérebro"></div>
        <div id="cb-grupos" class="cb-grupos" role="group" aria-label="Acender um assunto"></div>
        <div class="cb-controles">
          <button type="button" data-cb="lista">Lista</button>
          <button type="button" data-cb="recentes">Aprendizados</button>
          <span class="cb-zoom">
            <button type="button" data-cb="menos" aria-label="Afastar">${icone('M4 10h12')}</button>
            <button type="button" data-cb="tudo" aria-label="Mostrar tudo">${icone('M4 8V4h4M12 4h4v4M16 12v4h-4M8 16H4v-4')}</button>
            <button type="button" data-cb="mais" aria-label="Aproximar">${icone('M10 4v12M4 10h12')}</button>
          </span>
        </div>
        <p id="cb-aviso" class="cb-aviso" role="status">Lendo as notas…</p>
      </div>
      <aside id="cb-painel" class="cb-painel" hidden>
        <header class="cb-painel-head">
          <div><h3 id="cb-titulo" tabindex="-1"></h3><p id="cb-sub"></p></div>
          <button id="cb-fechar" class="icon-btn" type="button" aria-label="Fechar"><svg aria-hidden="true"><use href="#i-fechar"/></svg></button>
        </header>
        <div id="cb-corpo" class="cb-corpo"></div>
      </aside>`;
    const acoes = { lista: mostrarLista, recentes: mostrarRecentes, mais: () => aproximar(1.4), menos: () => aproximar(1 / 1.4), tudo: () => enquadrar(true) };
    for (const b of raiz.querySelectorAll('[data-cb]')) b.addEventListener('click', acoes[b.dataset.cb]);
    $('#cb-fechar').addEventListener('click', fechar);
    $('#cb-busca').addEventListener('input', (ev) => {
      busca = simples(ev.target.value.trim());
      pintarAchados();
      acender();
    });
    $('#cb-busca').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') $('#cb-achados button')?.click();
      if (ev.key === 'ArrowDown') (ev.preventDefault(), $('#cb-achados button')?.focus());
      if (ev.key === 'Escape' && busca) (ev.stopPropagation(), limparBusca());
    });
    $('#cb-achados').addEventListener('keydown', (ev) => {
      const passo = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[ev.key];
      if (!passo) return;
      ev.preventDefault();
      (ev.target.closest('li')?.[passo]?.querySelector('button') ?? $('#cb-busca')).focus();
    });
    raiz.addEventListener('keydown', (ev) => ev.key === 'Escape' && !$('#cb-painel').hidden && fechar());
    // Link de uma nota para outra: troca de nota aqui mesmo.
    $('#cb-corpo').addEventListener('click', (ev) => {
      const a = ev.target.closest('a[href^="#/cerebro/"]');
      if (!a) return;
      ev.preventDefault();
      location.hash = a.getAttribute('href');
    });
    ligarCanvas();
  }

  // ---------------------------------------------------------------- Dados
  async function carregar() {
    const vez = ++pedido;
    try {
      const mapa = await api('/brain/mapa');
      if (vez !== pedido) return;
      receber(mapa);
      $('#cb-aviso').hidden = nos.length > 0;
      if (!nos.length) $('#cb-aviso').textContent = 'Nenhuma nota ainda. Elas aparecem aqui conforme o agente aprende.';
    } catch (err) {
      $('#cb-aviso').hidden = false;
      $('#cb-aviso').textContent = err.message;
    }
  }

  function receber(mapa) {
    const antes = new Map(nos.map((n) => [n.id, n]));
    const mudou = mapa.notas.length !== nos.length || mapa.ligacoes.length !== links.length || mapa.notas.some((n) => !antes.has(n.id));
    cerebros = mapa.cerebros;
    const centro = (i) => (i === 0 && cerebros.length > 1 ? { x: -1250, y: 0 } : { x: 420 * Math.max(0, i - 1), y: 0 });
    const centros = new Map(cerebros.map((c, i) => [c.id, centro(i)]));
    const grupos = [...new Set(mapa.notas.map((n) => `${n.cerebro}/${n.grupo}`))];
    nos = mapa.notas.map((n, i) => {
      const velho = antes.get(n.id);
      const c = centros.get(n.cerebro);
      // Começa perto das notas da mesma pasta, em espiral: o desenho assenta mais rápido e sempre do mesmo jeito.
      const angulo = (grupos.indexOf(`${n.cerebro}/${n.grupo}`) / grupos.length) * Math.PI * 2;
      const raio = 14 * Math.sqrt(i % 400);
      return { ...n, busca: simples(`${n.titulo} ${n.grupo}`), c, x: velho?.x ?? c.x + Math.cos(angulo) * 620 + Math.cos(i * 2.4) * raio, y: velho?.y ?? c.y + Math.sin(angulo) * 620 + Math.sin(i * 2.4) * raio, vx: 0, vy: 0, preso: false };
    });
    links = mapa.ligacoes;
    vizinhos = nos.map(() => []);
    for (const [a, b] of links) {
      vizinhos[a].push(b);
      vizinhos[b].push(a);
    }
    nos.forEach((n, i) => (n.r = Math.min(24, 3.2 + vizinhos[i].length ** 0.72 * 1.05)));
    porId = new Map(nos.map((n, i) => [n.id, i]));
    apontado = -1;
    ordem = nos.map((_, i) => i).sort((a, b) => vizinhos[b].length - vizinhos[a].length);
    larguras.clear();
    pintarFiltros();
    if (mudou) {
      calor = 1;
      if (semMovimento.matches) {
        for (let i = 0; i < 220; i++) passo();
        calor = 0;
      } else for (let i = 0; i < 40; i++) passo(); // pula a parte mais bagunçada
    }
    if (!vista.livre) enquadrar();
    acender();
  }

  // ---------------------------------------------------------------- Física: pontos se empurram, links puxam
  function passo() {
    const grade = new Map();
    const cel = (v) => Math.floor(v / ALCANCE);
    nos.forEach((n, i) => {
      const k = cel(n.x) * 100_003 + cel(n.y);
      const lista = grade.get(k);
      if (lista) lista.push(i);
      else grade.set(k, [i]);
    });
    const forca = 260 * calor;
    for (let i = 0; i < nos.length; i++) {
      const a = nos[i];
      const [cx, cy] = [cel(a.x), cel(a.y)];
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gy = cy - 1; gy <= cy + 1; gy++) {
          for (const j of grade.get(gx * 100_003 + gy) ?? []) {
            if (j <= i) continue;
            const b = nos[j];
            let dx = a.x - b.x;
            let dy = a.y - b.y;
            let d2 = dx * dx + dy * dy;
            if (d2 > ALCANCE * ALCANCE) continue;
            if (d2 < 1) [dx, dy, d2] = [(i % 7) - 3 || 1, (j % 5) - 2 || 1, 4];
            const f = (forca * (1 + (a.r + b.r) / 10)) / (d2 + 60);
            a.vx += dx * f;
            a.vy += dy * f;
            b.vx -= dx * f;
            b.vy -= dy * f;
          }
        }
      }
    }
    for (const [ia, ib] of links) {
      const a = nos[ia];
      const b = nos[ib];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const [ga, gb] = [vizinhos[ia].length, vizinhos[ib].length];
      const longe = a.cerebro === b.cerebro ? ESPACO + a.r + b.r : 620;
      const f = ((d - longe) / d) * calor * (0.75 / Math.min(ga, gb));
      const peso = ga / (ga + gb);
      b.vx -= dx * f * peso;
      b.vy -= dy * f * peso;
      a.vx += dx * f * (1 - peso);
      a.vy += dy * f * (1 - peso);
    }
    for (const n of nos) {
      n.vx += (n.c.x - n.x) * 0.028 * calor;
      n.vy += (n.c.y - n.y) * 0.028 * calor;
      n.vx *= 0.6;
      n.vy *= 0.6;
      if (n.preso) continue;
      n.x += n.vx;
      n.y += n.vy;
    }
    calor *= 0.985;
    if (calor < 0.02) calor = 0;
  }

  // ---------------------------------------------------------------- Desenho
  let ordem = [];
  const larguras = new Map();
  /** De longe, nenhum ponto some: o menor tem 2 px na tela. */
  const raioDe = (n) => Math.max(n.r, 2 / vista.z);

  function pintar() {
    quadro = 0;
    if (state.view !== 'cerebro') return;
    if (calor > 0) {
      passo();
      passo();
      if (!vista.livre) enquadrar();
    }
    const tela = $('#cb-tela');
    const g = tela.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { l, a } = tamanho;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = FUNDO;
    g.fillRect(0, 0, l, a);
    g.translate(l / 2, a / 2);
    g.scale(vista.z, vista.z);
    g.translate(-vista.x, -vista.y);

    const foco = apontado >= 0 ? apontado : aberta;
    const riscar = (filtro, cor, grossura) => {
      g.beginPath();
      for (const [i, j] of links) {
        if (!visivel(nos[i]) || !visivel(nos[j]) || !filtro(i, j)) continue;
        g.moveTo(nos[i].x, nos[i].y);
        g.lineTo(nos[j].x, nos[j].y);
      }
      g.strokeStyle = cor;
      g.lineWidth = grossura / vista.z;
      g.stroke();
    };
    riscar(() => true, `rgba(150, 190, 198, ${acesos ? 0.05 : Math.min(0.3, 0.1 + vista.z * 0.1)})`, 1);
    if (foco >= 0) riscar((i, j) => i === foco || j === foco, 'rgba(245, 181, 46, .8)', 1.6);

    const bolas = (filtro, alfa) => {
      g.globalAlpha = alfa;
      for (const c of [...cerebros, null]) {
        const cor = c ? corDe({ cerebro: c.id }) : OUTRA;
        g.beginPath();
        nos.forEach((n, i) => {
          if ((c ? n.cerebro !== c.id : cerebros.some((x) => x.id === n.cerebro)) || !visivel(n) || !filtro(i)) return;
          const r = raioDe(n);
          g.moveTo(n.x + r, n.y);
          g.arc(n.x, n.y, r, 0, Math.PI * 2);
        });
        g.fillStyle = cor;
        g.fill();
      }
      g.globalAlpha = 1;
    };
    if (acesos) bolas((i) => !acesos.has(i), 0.16);
    bolas((i) => !acesos || acesos.has(i), 1);
    if (foco >= 0 && nos[foco]) {
      const n = nos[foco];
      g.beginPath();
      g.arc(n.x, n.y, raioDe(n) + 3.5 / vista.z, 0, Math.PI * 2);
      g.strokeStyle = '#F5B52E';
      g.lineWidth = 2.5 / vista.z;
      g.stroke();
    }
    escrever(g, foco);
    if (calor > 0) pedirQuadro();
  }

  /** Nomes: primeiro as notas mais ligadas, e só onde cabem. De perto, aparecem todas. */
  function escrever(g, foco) {
    const { l, a } = tamanho;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.lineJoin = 'round';
    const ocupado = [];
    // De longe, só os nomes que orientam; chegando perto, os outros.
    const limite = acesos ? 26 : (telaPequena.matches ? 5 : 12) + Math.max(0, vista.z - 0.35) * 70;
    let quantos = 0;
    const fila = foco >= 0 ? [foco, ...ordem.filter((i) => i !== foco)] : ordem;
    for (const i of fila) {
      if (quantos >= limite) break;
      const n = nos[i];
      if (!visivel(n) || (acesos && !acesos.has(i))) continue;
      if (i !== foco && !acesos && n.r * vista.z < 3.5 && vista.z < 1.1) continue;
      const x = (n.x - vista.x) * vista.z + l / 2;
      const y = (n.y - vista.y) * vista.z + a / 2 + raioDe(n) * vista.z + 4;
      if (x < -60 || x > l + 60 || y < -20 || y > a + 10) continue;
      const forte = i === foco;
      const nome = forte || n.titulo.length <= 38 ? n.titulo.slice(0, 90) : `${n.titulo.slice(0, 36).trimEnd()}…`;
      g.font = `${forte ? 700 : 500} ${forte ? 14 : 12}px "Schibsted Grotesk", system-ui, sans-serif`;
      const chave = `${forte}${nome}`;
      if (!larguras.has(chave)) larguras.set(chave, g.measureText(nome).width);
      const meia = larguras.get(chave) / 2 + 4;
      const caixa = [x - meia, y - 1, x + meia, y + (forte ? 17 : 14)];
      if (ocupado.some((o) => caixa[0] < o[2] && caixa[2] > o[0] && caixa[1] < o[3] && caixa[3] > o[1])) continue;
      ocupado.push(caixa);
      quantos++;
      g.strokeStyle = FUNDO;
      g.lineWidth = 4;
      g.strokeText(nome, x, y);
      g.fillStyle = forte ? '#FFFFFF' : TEXTO;
      g.fillText(nome, x, y);
    }
  }

  function pedirQuadro() {
    if (!quadro) quadro = requestAnimationFrame(pintar);
  }

  /** Quem fica aceso: o ponto apontado ou aberto e os vizinhos dele; senão, a busca; senão, o assunto escolhido. */
  function acender() {
    const foco = apontado >= 0 ? apontado : aberta;
    const quais = (f) => new Set(nos.flatMap((n, i) => (f(n) ? [i] : [])));
    if (foco >= 0) acesos = new Set([foco, ...vizinhos[foco]]);
    else if (busca) acesos = quais((n) => n.busca.includes(busca));
    else if (grupo) acesos = quais((n) => n.grupo === grupo);
    else acesos = null;
    pedirQuadro();
  }

  // ---------------------------------------------------------------- Vista
  function enquadrar(pedido = false) {
    const quais = nos.filter((n, i) => visivel(n) && (!pedido || !acesos || acesos.has(i)));
    if (!quais.length || !tamanho.l) return;
    const ponta = (eixo, qual) => qual(...quais.map((n) => n[eixo]));
    const [x0, x1, y0, y1] = [ponta('x', Math.min), ponta('x', Math.max), ponta('y', Math.min), ponta('y', Math.max)];
    // Espaço da busca em cima e dos assuntos embaixo.
    const [lado, cima, baixo] = telaPequena.matches ? [24, 112, 116] : [60, 76, 96];
    vista.z = Math.max(0.06, Math.min(1.6, (tamanho.l - lado * 2) / Math.max(120, x1 - x0), (tamanho.a - cima - baixo) / Math.max(120, y1 - y0)));
    vista.x = (x0 + x1) / 2;
    vista.y = (y0 + y1) / 2 + (baixo - cima) / 2 / vista.z;
    if (pedido) vista.livre = false;
    pedirQuadro();
  }

  function aproximar(fator, x = tamanho.l / 2, y = tamanho.a / 2) {
    const novo = Math.max(0.06, Math.min(5, vista.z * fator));
    const [dx, dy] = [x - tamanho.l / 2, y - tamanho.a / 2];
    vista.x += dx / vista.z - dx / novo;
    vista.y += dy / vista.z - dy / novo;
    vista.z = novo;
    vista.livre = true;
    pedirQuadro();
  }

  function irAte(i) {
    const n = nos[i];
    if (!n) return;
    vista.livre = true;
    const de = { x: vista.x, y: vista.y, z: vista.z };
    // Perto o bastante para ler, longe o bastante para caber a maioria das vizinhas.
    const longes = vizinhos[i].map((j) => Math.hypot(nos[j].x - n.x, nos[j].y - n.y)).sort((a, b) => a - b);
    const raio = longes[Math.floor(longes.length * 0.75)] ?? 100;
    const z = Math.max(0.35, Math.min(1.2, Math.min(tamanho.l, tamanho.a) / 2.4 / Math.max(90, raio)));
    if (semMovimento.matches) {
      Object.assign(vista, { x: n.x, y: n.y, z });
      return pedirQuadro();
    }
    const inicio = performance.now();
    const andar = (agora) => {
      const t = Math.min(1, (agora - inicio) / 380);
      const s = 1 - (1 - t) ** 3;
      Object.assign(vista, { x: de.x + (n.x - de.x) * s, y: de.y + (n.y - de.y) * s, z: de.z + (z - de.z) * s });
      pedirQuadro();
      if (t < 1 && state.view === 'cerebro') requestAnimationFrame(andar);
    };
    requestAnimationFrame(andar);
  }

  function ligarCanvas() {
    const tela = $('#cb-tela');
    new ResizeObserver(() => {
      const r = tela.parentElement.getBoundingClientRect();
      if (!r.width) return;
      tamanho = { l: r.width, a: r.height };
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      tela.width = Math.round(r.width * dpr);
      tela.height = Math.round(r.height * dpr);
      if (!vista.livre) enquadrar();
      pedirQuadro();
    }).observe(tela.parentElement);

    const ponto = (ev) => {
      const r = tela.getBoundingClientRect();
      return [ev.clientX - r.left, ev.clientY - r.top];
    };
    const noMapa = (x, y) => [(x - tamanho.l / 2) / vista.z + vista.x, (y - tamanho.a / 2) / vista.z + vista.y];
    const qualNo = (x, y, folga) => {
      const [mx, my] = noMapa(x, y);
      let melhor = -1;
      let perto = Infinity;
      nos.forEach((n, i) => {
        if (!visivel(n)) return;
        const d = Math.hypot(n.x - mx, n.y - my) - raioDe(n);
        if (d < folga / vista.z && d < perto) [melhor, perto] = [i, d];
      });
      return melhor;
    };

    const dedos = new Map();
    let arrasto = null;
    let pinca = 0;
    tela.addEventListener('pointerdown', (ev) => {
      const [x, y] = ponto(ev);
      tela.setPointerCapture(ev.pointerId);
      dedos.set(ev.pointerId, [x, y]);
      if (dedos.size === 2) {
        const [p, q] = [...dedos.values()];
        pinca = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (arrasto?.no >= 0) nos[arrasto.no].preso = false;
        arrasto = null;
        return;
      }
      const no = qualNo(x, y, ev.pointerType === 'mouse' ? 6 : 14);
      arrasto = { no, x, y, andou: false };
    });
    tela.addEventListener('pointermove', (ev) => {
      const [x, y] = ponto(ev);
      const antes = dedos.get(ev.pointerId);
      if (antes) dedos.set(ev.pointerId, [x, y]);
      if (dedos.size === 2) {
        const [p, q] = [...dedos.values()];
        const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (pinca) aproximar(d / pinca, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
        pinca = d;
        return;
      }
      if (!arrasto) {
        if (ev.pointerType !== 'mouse') return;
        const no = qualNo(x, y, 6);
        tela.style.cursor = no >= 0 ? 'pointer' : 'grab';
        if (no !== apontado) {
          apontado = no;
          acender();
        }
        return;
      }
      if (!arrasto.andou && Math.hypot(x - arrasto.x, y - arrasto.y) < 5) return;
      arrasto.andou = true;
      vista.livre = true;
      tela.style.cursor = 'grabbing';
      if (arrasto.no >= 0) {
        const n = nos[arrasto.no];
        n.preso = true;
        [n.x, n.y] = noMapa(x, y);
        if (!semMovimento.matches) calor = Math.max(calor, 0.25);
      } else {
        vista.x -= (x - antes[0]) / vista.z;
        vista.y -= (y - antes[1]) / vista.z;
      }
      pedirQuadro();
    });
    const soltar = (ev) => {
      dedos.delete(ev.pointerId);
      pinca = 0;
      if (!arrasto) return;
      const { no, andou } = arrasto;
      arrasto = null;
      tela.style.cursor = 'grab';
      if (no >= 0) nos[no].preso = false;
      if (andou || ev.type === 'pointercancel') return;
      if (no >= 0) location.hash = endereco(nos[no].id);
      else if (aberta >= 0) fechar();
    };
    tela.addEventListener('pointerup', soltar);
    tela.addEventListener('pointercancel', soltar);
    tela.addEventListener('pointerleave', () => {
      if (arrasto || apontado < 0) return;
      apontado = -1;
      acender();
    });
    tela.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const [x, y] = ponto(ev);
      const linhas = ev.deltaMode === 1 ? 30 : 1;
      aproximar(Math.exp(-Math.max(-60, Math.min(60, ev.deltaY * linhas)) * (ev.ctrlKey ? 0.012 : 0.004)), x, y);
    }, { passive: false });
    tela.addEventListener('keydown', (ev) => {
      const anda = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[ev.key];
      if (anda) {
        ev.preventDefault();
        vista.livre = true;
        vista.x += anda[0] / vista.z;
        vista.y += anda[1] / vista.z;
        pedirQuadro();
      } else if (ev.key === '+' || ev.key === '=') aproximar(1.3);
      else if (ev.key === '-') aproximar(1 / 1.3);
      else if (ev.key === '0') enquadrar(true);
    });
  }

  // ---------------------------------------------------------------- Filtros e busca
  function pintarFiltros() {
    const chip = (texto, n, ligado, cor, aoClicar) => {
      const b = el('button', 'cb-chip');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(ligado));
      if (cor) {
        const bola = el('i');
        bola.style.background = cor;
        b.append(bola);
      }
      b.append(texto, ' ', el('small', null, String(n)));
      b.onclick = aoClicar;
      return b;
    };
    const escolher = (id) => () => {
      cerebro = id;
      grupo = '';
      vista.livre = false;
      pintarFiltros();
      pintarAchados();
      acender();
      enquadrar();
    };
    $('#cb-cerebros').replaceChildren(
      ...(cerebros.length > 1 ? [chip('Tudo', nos.length, !cerebro, '', escolher(''))] : []),
      ...cerebros.map((c) => chip(c.nome, c.notas, cerebro === c.id, corDe({ cerebro: c.id }), escolher(cerebro === c.id ? '' : c.id))),
    );
    const contagem = new Map();
    for (const n of nos) if (visivel(n) && n.grupo) contagem.set(n.grupo, (contagem.get(n.grupo) ?? 0) + 1);
    const maiores = [...contagem].sort((a, b) => b[1] - a[1]).slice(0, 8);
    $('#cb-grupos').replaceChildren(
      ...maiores.map(([nome, n]) =>
        chip(nome, n, grupo === nome, '', () => {
          grupo = grupo === nome ? '' : nome;
          pintarFiltros();
          acender();
        }),
      ),
    );
  }

  const acharNotas = () =>
    nos
      .map((n, i) => ({ n, i }))
      .filter(({ n }) => visivel(n) && n.busca.includes(busca))
      .sort((a, b) => Number(simples(b.n.titulo).startsWith(busca)) - Number(simples(a.n.titulo).startsWith(busca)) || vizinhos[b.i].length - vizinhos[a.i].length);

  function itemDaNota(n) {
    const li = el('li');
    const b = el('button');
    b.type = 'button';
    const bola = el('i');
    bola.style.background = corDe(n);
    b.append(bola, el('span', null, n.titulo), el('small', null, n.grupo));
    b.onclick = () => {
      limparBusca();
      location.hash = endereco(n.id);
    };
    li.append(b);
    return li;
  }

  function pintarAchados() {
    const lista = $('#cb-achados');
    lista.hidden = !busca;
    if (!busca) return;
    const achadas = acharNotas();
    lista.replaceChildren(...achadas.slice(0, 12).map(({ n }) => itemDaNota(n)));
    if (!achadas.length) lista.append(el('li', 'cb-nada', 'Nenhuma nota com esse nome.'));
    else if (achadas.length > 12) lista.append(el('li', 'cb-nada', `Mais ${achadas.length - 12} acesas no mapa.`));
  }

  function limparBusca() {
    busca = '';
    $('#cb-busca').value = '';
    pintarAchados();
    acender();
  }

  // ---------------------------------------------------------------- Painel
  function abrirPainel(titulo, sub, ...conteudo) {
    $('#cb-painel').hidden = false;
    $('#cb-titulo').textContent = titulo;
    $('#cb-sub').textContent = sub;
    $('#cb-corpo').replaceChildren(...conteudo);
    $('#cb-corpo').scrollTop = 0;
  }

  function fechar() {
    $('#cb-painel').hidden = true;
    if (aberta >= 0) {
      aberta = -1;
      acender();
    }
    if (location.hash !== '#/cerebro') history.pushState(null, '', '#/cerebro');
    $('#cb-tela').focus({ preventScroll: true });
  }

  const AVISOS = { note: 'Nota', info: 'Info', tip: 'Dica', warning: 'Atenção', caution: 'Atenção', danger: 'Perigo', error: 'Erro', bug: 'Erro', success: 'Certo', question: 'Pergunta', example: 'Exemplo', quote: 'Citação', todo: 'A fazer', abstract: 'Resumo', summary: 'Resumo', tldr: 'Resumo', important: 'Importante' };

  /** O que é só do Obsidian vira markdown comum: [[links]] e caixas de aviso. */
  function traduzir(texto, para) {
    return texto
      .split(/(^```[\s\S]*?^```|`[^`\n]*`)/m)
      .map((parte, i) =>
        i % 2
          ? parte
          : parte
              .replace(/^(>\s*)\[!(\w+)\][+-]?[ \t]*(.*)$/gm, (_, seta, tipo, titulo) => `${seta}**${titulo || AVISOS[tipo.toLowerCase()] || tipo}**\n${seta}`)
              .replace(/!?\[\[([^\]|#^]+)([#^][^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, alvo, parteDela, apelido) => {
                const limpo = alvo.replace(/\\$/, '').trim();
                const nome = (apelido || limpo.split('/').pop()).replace(/([[\]\\*_`])/g, '\\$1');
                return para[limpo] ? `[${nome}](<${endereco(para[limpo])}>)` : nome;
              })
              .replace(/\]\(<?([^)>#]+\.md)(?:#[^)>]*)?>?\)/gi, (inteiro, alvo) => {
                let limpo = alvo;
                try {
                  limpo = decodeURIComponent(alvo);
                } catch { /* fica como está */ }
                return para[limpo] ? `](<${endereco(para[limpo])}>)` : inteiro;
              }),
      )
      .join('');
  }

  async function abrirNota(id) {
    const i = porId.get(id);
    aberta = i ?? -1;
    apontado = -1;
    if (i !== undefined) irAte(i);
    acender();
    const nome = nos[i]?.titulo ?? id.split('/').pop();
    abrirPainel(nome, 'Abrindo…');
    const vez = location.hash;
    try {
      const nota = await api(`/brain/nota?id=${encodeURIComponent(id)}`);
      if (location.hash !== vez) return;
      const { body } = splitFrontmatter(nota.conteudo.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'));
      const texto = el('div', 'md');
      // O painel já mostra o título.
      texto.innerHTML = renderMd(traduzir(body.replace(/^\s*#\s+.+(\n|$)/, ''), nota.links));
      const citam = i === undefined ? [] : links.filter(([a, b]) => a === i || b === i).map(([a, b]) => nos[a === i ? b : a]);
      const pe = el('section', 'cb-ligadas');
      if (citam.length) {
        pe.append(el('h4', null, citam.length === 1 ? 'Ligada a 1 nota' : `Ligada a ${citam.length} notas`));
        const ul = el('ul', 'cb-itens');
        ul.append(...citam.sort((a, b) => a.titulo.localeCompare(b.titulo)).map(itemDaNota));
        pe.append(ul);
      }
      const onde = [cerebros.find((c) => c.id === nota.cerebro)?.nome, nota.grupo].filter(Boolean).join(', ');
      abrirPainel(nota.titulo, nota.em ? `${onde}. Mudou em ${new Date(nota.em).toLocaleDateString('pt-BR')}` : onde, texto, pe);
      $('#cb-titulo').focus({ preventScroll: true });
    } catch (err) {
      if (location.hash === vez) abrirPainel(nome, err.message);
    }
  }

  function soPainel() {
    if (location.hash !== '#/cerebro') history.pushState(null, '', '#/cerebro');
    aberta = -1;
    acender();
  }

  function mostrarLista() {
    soPainel();
    const pastas = new Map();
    for (const n of nos.filter(visivel)) {
      const chave = `${cerebros.find((c) => c.id === n.cerebro)?.nome}${n.grupo ? `: ${n.grupo}` : ''}`;
      pastas.set(chave, [...(pastas.get(chave) ?? []), n]);
    }
    abrirPainel(
      'Todas as notas',
      `${nos.filter(visivel).length} notas`,
      ...[...pastas].map(([nome, notas]) => {
        const d = el('details', 'cb-pasta');
        const s = el('summary', null, nome);
        s.append(' ', el('small', null, String(notas.length)));
        const ul = el('ul', 'cb-itens');
        ul.append(...notas.sort((a, b) => a.titulo.localeCompare(b.titulo)).map(itemDaNota));
        d.append(s, ul);
        return d;
      }),
    );
  }

  async function mostrarRecentes() {
    soPainel();
    abrirPainel('Aprendizados recentes', 'O que o OS-Devs registrou, do mais novo para o mais antigo');
    try {
      const { history: historico } = await api('/brain');
      const ol = el('ol', 'brain-history');
      for (const h of historico) {
        const li = el('li');
        const t = el('time', null, new Date(h.date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }));
        t.dateTime = h.date;
        li.append(t, document.createTextNode(h.message.replace(/^aprendizado:\s*/, '')));
        ol.append(li);
      }
      $('#cb-corpo').replaceChildren(historico.length ? ol : el('p', 'muted', 'Nenhum aprendizado registrado ainda.'));
    } catch (err) {
      $('#cb-corpo').replaceChildren(el('p', 'muted', err.message));
    }
  }

  return {
    /** Devolve true se o endereço é desta tela. */
    rota(hash) {
      const m = hash.match(/^#\/cerebro(?:\/(.+))?$/);
      if (!m) return false;
      const chegando = state.view !== 'cerebro';
      montar();
      setView('cerebro');
      const abrir = () => {
        if (m[1]) return abrirNota(decodeURIComponent(m[1]));
        if (aberta >= 0) {
          aberta = -1;
          $('#cb-painel').hidden = true;
          acender();
        }
      };
      if (!chegando && nos.length) abrir();
      else if (nos.length) (abrir(), pedirQuadro(), void carregar());
      else void carregar().then(() => location.hash === hash && abrir());
      return true;
    },
  };
})();
