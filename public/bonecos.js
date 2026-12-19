'use strict';
/* Os bonecos de pixel da equipe e a cena do escritório. A cor da camisa e o acessório dizem o papel;
   cabelo e pele mudam de um para outro, para "Frontend 1" e "Frontend 2" não serem a mesma pessoa. */

const bonecos = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const PELE = ['#F2C9A1', '#A86B43', '#D9A074', '#7F4E31', '#F7DABD'];
  const CABELO = ['#4A3225', '#D39A35', '#23202E', '#9A4527', '#D9D3C6', '#6A4390'];

  // 12 colunas. h cabelo, s pele, e olhos, m boca, c camisa, d sombra da camisa; o ponto é vazio.
  const CORPO = [
    '............',
    '............',
    '..ssssssss..',
    '..ssssssss..',
    '..ssessess..',
    '..ssssssss..',
    '..sssmmsss..',
    '...ssssss...',
    '.....ss.....',
    '...cccccc...',
    '..cccccccc..',
    '.dccccccccd.',
  ];
  const CORTES = [
    ['...hhhhhh...', '..hhhhhhhh..', '..hhhhhhhh..', '..h......h..'],
    ['...hhhhhh...', '..hhhhhhhh..', '..hhhhhhhh..', '.hh......hh.', '.hh......hh.', '.hh......hh.', '.hh......hh.', '.hh......hh.'],
    ['..hhhhhhhh..', '.hhhhhhhhhh.', '.hhhhhhhhhh.', '.hhh....hhh.', '.hh......hh.'],
    ['...hhhhhh...', '..hhhhhhhh..', '..hhhhhhhh..', '..hhhhh..h..', '..hh........'],
    ['....hhhh....', '..hhhhhhhh..', '..hhhhhhhh..', '..h......h..'],
    ['............', '...hhhhhh...', '..hhhhhhhh..'],
  ];
  // a acessório, b detalhe claro, o armação, l lente
  const ACESSORIO = {
    orquestrador: ['', '', '', '', '', '', '', '', '', '....baab....', '.....aa.....', '.....aa.....'], // gravata
    frontend: ['..aaaaaa....', '.aaaaaaaaaa.'], // boina
    backend: ['...bbbbbb...', '', '', '.b........b.', '.b........b.', '.b........b.'], // fone
    tester: ['', '', '', '', '..oleooelo..', '...ll..ll...'], // óculos
    mascote: ['...bbbbbb...', '', '', '.b........b.', '.b........b.', '.b........b.', '..b.........'], // fone com microfone
  };
  const COR = {
    orquestrador: ['var(--time-orquestrador, #7A5AC8)', '#F5B52E'],
    frontend: ['var(--time-frontend, #2C6BD6)', '#FF7A66'],
    backend: ['var(--time-backend, #1F7A6E)', '#F5B52E'],
    tester: ['var(--time-tester, #C2571A)', '#F5B52E'],
    voce: ['#F5B52E', '#F5B52E'],
    mascote: ['#F5B52E', '#F5B52E'],
  };

  /** Pixels de um boneco, já agrupados: [cor, "d" do path]. */
  function pixels(papel, semente) {
    const [camisa, acessorio] = COR[papel] ?? COR.voce;
    const cores = {
      h: papel === 'mascote' ? '#4A3225' : CABELO[(semente * 5 + papel.length) % CABELO.length],
      s: papel === 'mascote' ? PELE[0] : PELE[(semente * 3 + papel.length) % PELE.length],
      e: '#1B1A22', m: '#8C3B3B', c: camisa, d: camisa, a: acessorio, b: '#F3F7F7', o: '#1B1A22', l: '#D6F1F5',
    };
    const grade = CORPO.map((l) => [...l]);
    const por = (camada = []) => camada.forEach((linha, y) => [...linha].forEach((p, x) => p !== '.' && (grade[y][x] = p)));
    por(CORTES[papel === 'mascote' ? 0 : (semente + papel.length) % CORTES.length]);
    por(ACESSORIO[papel]);
    const caminhos = {};
    grade.forEach((linha, y) => {
      for (let x = 0; x < 12; ) {
        const p = linha[x];
        let n = 1;
        while (x + n < 12 && linha[x + n] === p) n++;
        if (p !== '.') caminhos[cores[p]] = `${caminhos[cores[p]] ?? ''}M${x} ${y}h${n}v1h-${n}z`;
        x += n;
      }
    });
    return Object.entries(caminhos);
  }
  const grupo = (papel, semente) => pixels(papel, semente).map(([cor, d]) => `<path fill="${cor}" d="${d}"/>`).join('');

  function svg(viewBox, dentro, classe) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', viewBox);
    s.setAttribute('class', classe);
    s.setAttribute('shape-rendering', 'crispEdges');
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = dentro; // só desenho gerado aqui, nunca texto de fora
    return s;
  }

  /** Um boneco. O número no nome ("Backend 2") escolhe quem é. */
  const um = (papel, nome = '', ativo = false) => svg('0 0 12 12', grupo(papel, Number(String(nome).match(/\d+/)?.[0] ?? 1)), `boneco${ativo ? ' ativo' : ''}`);

  /** O escritório no fim da tarde: três agentes trabalhando, a janela e o quadro de tarefas. */
  function cena() {
    const r = (x, y, w, h, cor) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${cor}"/>`;
    const partes = [r(0, 0, 192, 84, '#17576A'), r(0, 0, 192, 3, '#1F6A80'), r(0, 80, 192, 4, '#0F4150')];
    // piso
    for (let y = 0; y < 4; y++) for (let x = 0; x < 17; x++) partes.push(r(x * 12 - (y % 2) * 6, 84 + y * 6, 12, 6, (x + y) % 2 ? '#0E3A47' : '#124453'));
    // janela: céu em faixas, sol baixo, prédios com luz acesa
    partes.push(r(12, 10, 64, 42, '#F2E3C0'));
    ['#2B4A86', '#4A5FA3', '#8A74B4', '#D98A93', '#F6B070', '#FFD28A'].forEach((c, i) => partes.push(r(14, 12 + i * 6, 60, i === 5 ? 8 : 6, c)));
    partes.push(r(54, 30, 10, 10, '#FFF0C2'), r(52, 32, 14, 6, '#FFF0C2'));
    [[14, 34, 9], [23, 28, 8], [33, 37, 10], [45, 31, 7], [60, 38, 14]].forEach(([x, y, w], i) => {
      partes.push(r(x, y, w, 50 - y, i % 2 ? '#1D2B52' : '#26376A'));
      for (let k = 0; k < 3; k++) partes.push(r(x + 2 + ((k * 3) % (w - 3)), y + 3 + k * 4, 1.5, 2, '#FFCF6B'));
    });
    partes.push(r(43, 12, 2, 38, '#F2E3C0'), r(10, 52, 68, 3, '#D9C496'));
    // quadro de tarefas
    partes.push(r(110, 10, 68, 36, '#0F4150'), r(112, 12, 64, 32, '#F5FAF9'));
    const fichas = [['#B9A4F0', '#7FB0FF'], ['#7FB0FF', '#5FC9B5', '#FF9D66'], ['#5FC9B5', '#B9A4F0'], ['#F5B52E']];
    fichas.forEach((col, i) => {
      partes.push(r(114 + i * 15.5, 14, 13.5, 28, '#E1ECEA'));
      col.forEach((c, k) => partes.push(r(115.5 + i * 15.5, 16 + k * 8, 10.5, 6, c)));
    });
    // prateleira com a planta
    partes.push(r(92, 16, 3, 13, '#2E8F6B'), r(87, 20, 5, 4, '#3FB286'), r(95, 14, 5, 5, '#3FB286'), r(89, 11, 4, 6, '#3FB286'), r(96, 22, 4, 3, '#2E8F6B'), r(87, 28, 13, 2.5, '#E77F55'), r(88, 30.5, 11, 5.5, '#C9623B'), r(83, 36, 21, 2, '#F2E3C0'), r(83, 38, 21, 1, '#0F4150'));
    // três mesas, com a luz vindo da janela (esquerda)
    const mesa = (x, papel, n, atraso) => [
      r(x - 2, 101, 56, 4, '#08262F'),
      `<g transform="translate(${x + 11} 44) scale(2.5)"><g class="boneco ativo" style="animation-delay:${atraso}s">${grupo(papel, n)}</g></g>`,
      r(x, 73, 52, 4, '#F6CE93'), r(x, 77, 52, 3, '#D99F5C'), r(x + 2, 80, 48, 21, '#B67C43'), r(x + 2, 80, 4, 21, '#CC9153'), r(x + 22, 83, 24, 7, '#A26B36'), r(x + 32, 86, 4, 1.5, '#F6CE93'),
      r(x + 27, 60, 22, 13, '#DCE8EA'), r(x + 27, 60, 22, 1.5, '#FFFFFF'), r(x + 36, 65, 4, 4, '#F5B52E'), r(x + 25, 72, 26, 1.5, '#A9BDC1'),
      r(x + 5, 67, 5, 6, '#FF7A66'), r(x + 10, 68.5, 2, 3, '#FF7A66'),
    ].join('');
    partes.push(mesa(8, 'frontend', 2, 0), mesa(70, 'orquestrador', 3, -0.35), mesa(132, 'tester', 1, -0.7));
    const s = svg('0 0 192 108', partes.join(''), 'cena');
    s.setAttribute('preserveAspectRatio', 'xMidYMax slice');
    return s;
  }

  return { um, cena, grupo };
})();
