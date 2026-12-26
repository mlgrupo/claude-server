'use strict';
/* Equipe: kanban, projetos e webhooks. Usa os utilitários do app.js ($, el, api, renderMd, fmtWhen, setView). */

const equipe = (() => {
  const COLUNAS = [
    ['backlog', 'Backlog'],
    ['orquestrador', 'Orquestrador'],
    ['desenvolvimento', 'Desenvolvimento'],
    ['testes', 'Testes'],
    ['aprovacao', 'Sua aprovação'],
    ['concluido', 'Concluído'],
  ];
  const VAZIA = {
    backlog: 'Crie um card ou receba por webhook.',
    orquestrador: 'Mova um card para cá e a equipe começa.',
    desenvolvimento: 'Os devs pegam daqui a missão pronta.',
    testes: 'O Tester confere tudo antes da entrega.',
    aprovacao: 'O que foi aprovado nos testes espera você aqui.',
    concluido: 'O que você aprova vem para cá, e o código entra na main.',
  };
  const PRIORIDADES = [['baixa', 'Baixa'], ['media', 'Média'], ['alta', 'Alta'], ['urgente', 'Urgente']];
  const AMBIENTE = {
    pendente: 'Ambiente por preparar',
    preparando: 'Preparando o ambiente',
    pronto: 'Ambiente pronto',
    parcial: 'Ambiente pronto em parte',
    erro: 'Ambiente com problema',
  };
  const AUTOR_DO_TIPO = { pergunta: 'perguntou', resposta: 'respondeu', print: 'anexou um print', missao: 'montou a missão', entrega: 'entregou', veredito: 'testou' };
  /** Como cada estado do card aparece na tela. esperando: parou até quem pediu responder. */
  const ESTADO_DO_CARD = { parado: 'Parado', fila: 'Na fila', rodando: 'Trabalhando', erro: 'Parou', esperando: 'Esperando resposta' };
  const AUTONOMIAS = [['0', 'Nada: eu começo e aprovo cada card'], ['1', 'Começa os cards sozinha, e eu aprovo antes de publicar'], ['2', 'Também publica sozinha o que é pequeno e de risco baixo']];
  const ROTINAS = [
    ['falhas', 'Procurar falhas', 'Toda semana: acha e conserta até três problemas de verdade.'],
    ['dependencias', 'Atualizar bibliotecas', 'Toda semana, primeiro as que têm falha de segurança.'],
    ['skills', 'Atualizar as skills dos agentes', 'Toda semana: traz versões novas e procura skills novas. Marque no projeto do próprio OS-Devs.'],
    ['erros', 'Consertar erros que se repetem', 'De hora em hora, lê os erros de produção do HofOS. Marque só no projeto do HofOS.'],
  ];
  const nomeDe = (lista, id) => lista.find(([k]) => k === id)?.[1] ?? id;
  /** Começou sozinho e parou antes do código, porque o risco é alto: alguém confere o plano. */
  const esperaPlano = (c) => c.estado === 'parado' && Boolean(c.motivo) && ['orquestrador', 'desenvolvimento', 'testes'].includes(c.coluna);
  /** Pergunta, erro, plano para conferir, resposta de quem pediu ou a sua aprovação: o card chama alguém. */
  const chama = (c) => c.perguntas.length > 0 || ['erro', 'esperando'].includes(c.estado) || esperaPlano(c) || (c.coluna === 'aprovacao' && c.estado !== 'rodando');

  let dados = null; // último quadro
  let fluxo = null; // EventSource
  let tela = null; // 'tarefas' | 'projetos' | 'webhooks'
  let filtro = '';
  let arrastando = null;
  let aberto = null; // { card, aba, execucao, eventos }
  let detalheDoProjeto = null;

  /** h('div', { class, onclick, ... }, filhos...) */
  function h(tag, props, ...filhos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n && k !== 'list' && typeof v !== 'string') n[k] = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...filhos.flat(3).filter((f) => f !== null && f !== undefined && f !== false));
    return n;
  }
  /** Como replaceChildren, aceitando condições falsas e listas. */
  const trocar = (no, ...filhos) => no.replaceChildren(...filhos.flat(3).filter((f) => f !== null && f !== undefined && f !== false));
  const md = (texto, cls = 'md') => {
    const d = h('div', { class: cls });
    d.innerHTML = renderMd(texto || '');
    return d;
  };
  const botao = (rotulo, onclick, cls = 'btn-line', props = {}) => h('button', { type: 'button', class: cls, onclick, ...props }, rotulo);
  const projetoDe = (id) => dados?.projetos.find((p) => p.id === id);
  const enviar = (caminho, corpo, method = 'POST') => api(`/equipe${caminho}`, { method, body: JSON.stringify(corpo ?? {}) });
  const urlDoPrint = (cardId, arquivo) => `/api/equipe/cards/${cardId}/prints/${arquivo}`;

  let avisoTimer = 0;
  function avisar(texto, erro = true, link) {
    const a = $('#team-toast') ?? h('div', { id: 'team-toast', class: 'team-toast', role: 'status' });
    // Com uma janela aberta, só o que está dentro dela aparece por cima.
    (document.querySelector('dialog[open]') ?? document.body).append(a);
    trocar(a, texto, link && ' ', link && h('a', { href: link, onclick: () => (a.hidden = true) }, 'Ver e responder'));
    a.classList.toggle('bad', erro);
    a.hidden = false;
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => (a.hidden = true), link ? 20000 : erro ? 8000 : 3500);
  }
  /** Roda a ação do botão uma vez, mostrando o erro se houver. */
  const acao = (fn) => async (ev) => {
    const b = ev?.currentTarget;
    if (b?.disabled) return;
    if (b) b.disabled = true;
    try {
      await fn(ev);
    } catch (err) {
      avisar(err.message);
    } finally {
      if (b) b.disabled = false;
    }
  };

  // ---------------------------------------------------------------- Ao vivo
  function ligar() {
    if (fluxo) return;
    fluxo = new EventSource('/api/equipe/eventos');
    fluxo.addEventListener('quadro', (e) => {
      dados = JSON.parse(e.data);
      atualizar();
    });
    fluxo.addEventListener('aovivo', (e) => {
      const v = JSON.parse(e.data);
      const m = dados?.equipe.find((x) => x.id === v.membro);
      if (m?.trabalho?.execucao === v.execucao) m.trabalho.atividade = v.evento;
      if (tela === 'tarefas') {
        pintarEquipe();
        pintarAtividade(v.card);
      }
      if (aberto?.execucao === v.execucao && aberto.eventos) {
        aberto.eventos.push(v.evento);
        acrescentarEvento(v.evento);
      }
    });
    fluxo.onerror = () => {
      if (fluxo?.readyState !== EventSource.CLOSED) return;
      desligar();
      // Sessão caída: /me devolve 401 e mostra o login; senão, tenta de novo.
      api('/me').then(() => setTimeout(ligar, 3000), () => undefined);
    };
  }
  function desligar() {
    fluxo?.close();
    fluxo = null;
  }

  let perguntasVistas = null;
  function avisarPerguntas() {
    const abertas = dados.cards.flatMap((c) => c.perguntas.map((p) => ({ ...p, card: c })));
    const nova = perguntasVistas && abertas.find((p) => !perguntasVistas.has(p.id));
    perguntasVistas = new Set(abertas.map((p) => p.id));
    const espera = nova && (nova.para === 'solicitante' || nova.card.estado === 'esperando');
    if (nova && aberto?.card.id !== nova.card.id) avisar(`${nova.autor} perguntou no card #${nova.card.numero}${espera ? ' e espera a resposta para continuar' : ''}.`, false, `#/tarefas/${nova.card.numero}`);
  }

  function atualizar() {
    avisarPerguntas();
    const precisam = dados.cards.filter(chama).length;
    const selo = $('#tarefas-badge');
    selo.hidden = !precisam;
    selo.textContent = precisam;
    selo.title = `${precisam} ${precisam === 1 ? 'card precisa' : 'cards precisam'} de você`;
    if (tela === 'tarefas') {
      if (!$('#kanban')) montarQuadro();
      pintarEquipe();
      pintarFiltro();
      if (!arrastando) pintarQuadro();
      if (aberto) {
        const resumo = dados.cards.find((c) => c.id === aberto.card.id);
        if (resumo && resumo.atualizadoEm !== aberto.card.atualizadoEm) recarregarCard();
      }
    } else if (tela === 'projetos' && !detalheDoProjeto) pintarProjetos();
    else if (tela === 'projetos') pintarAmbiente();
  }

  // ---------------------------------------------------------------- Rotas
  function rota(hash) {
    const m = hash.match(/^#\/(tarefas|projetos|webhooks)(?:\/([A-Za-z0-9-]+))?$/);
    if (!m) {
      tela = null;
      fecharCard(false);
      $('#open-tarefas').classList.remove('active');
      $('#open-projetos').classList.remove('active');
      return false;
    }
    const mudou = tela !== m[1];
    tela = m[1];
    setView('equipe');
    $('#open-tarefas').classList.toggle('active', tela !== 'projetos');
    $('#open-projetos').classList.toggle('active', tela === 'projetos');
    if (tela !== 'tarefas') fecharCard(false);
    if (tela === 'tarefas') {
      $('#conv-title').textContent = 'Tarefas';
      if (mudou) {
        $('#team-view').replaceChildren();
        detalheDoProjeto = null;
        if (dados) atualizar();
        else $('#team-view').append(h('p', { class: 'team-loading' }, 'Carregando o quadro…'));
        acoesDoQuadro();
      }
      if (m[2]) abrirCard(m[2]);
      else fecharCard(false);
    } else if (tela === 'projetos') mostrarProjetos(m[2]);
    else mostrarWebhooks();
    return true;
  }

  // ---------------------------------------------------------------- Quadro
  function acoesDoQuadro() {
    const sel = h('select', { id: 'filtro-projeto', 'aria-label': 'Filtrar por projeto', onchange: (e) => {
      filtro = e.target.value;
      pintarQuadro();
    } });
    $('#team-actions').replaceChildren(
      h('span', { id: 'uso-claude', class: 'usage' }),
      sel,
      h('a', { class: 'btn-line', href: '#/webhooks' }, 'Webhooks'),
      botao('Novo card', () => formularioDoCard(), 'btn-primary'),
    );
    pintarFiltro();
  }
  function pintarFiltro() {
    const sel = $('#filtro-projeto');
    if (!sel || !dados) return;
    const chave = dados.projetos.map((p) => p.id + p.nome).join();
    if (sel.dataset.chave === chave) return;
    sel.dataset.chave = chave;
    if (!projetoDe(filtro)) filtro = '';
    sel.replaceChildren(h('option', { value: '' }, 'Todos os projetos'), ...dados.projetos.map((p) => h('option', { value: p.id }, p.nome)));
    sel.value = filtro;
  }

  function montarQuadro() {
    $('#team-view').replaceChildren(
      h('section', { id: 'team-strip', class: 'team-strip', 'aria-label': 'O que cada agente está fazendo' }),
      h('div', { id: 'team-alert', class: 'team-alert', hidden: true }),
      h('nav', { id: 'etapas', class: 'etapas', 'aria-label': 'Etapas' }, COLUNAS.map(([id, nome]) => h('button', { type: 'button', 'data-etapa': id, onclick: () => irParaEtapa(id) }, nome, h('span', {})))),
      h('div', { id: 'kanban', class: 'kanban' }, COLUNAS.map(([id, nome]) => {
        const lista = h('div', { class: 'col-list', 'data-coluna': id });
        const col = h('section', { class: `col col-${id}`, 'aria-label': nome }, h('header', { class: 'col-head' }, h('h3', {}, nome), h('span', { class: 'col-count' })), lista);
        col.addEventListener('dragover', (e) => {
          if (!arrastando) return;
          e.preventDefault();
          col.classList.add('over');
          const depois = [...lista.querySelectorAll('.card:not(.dragging)')].find((c) => e.clientY < c.getBoundingClientRect().top + c.offsetHeight / 2);
          lista.insertBefore(arrastando.no, depois ?? null);
        });
        col.addEventListener('dragleave', (e) => !col.contains(e.relatedTarget) && col.classList.remove('over'));
        col.addEventListener('drop', (e) => {
          e.preventDefault();
          soltar(id, lista);
        });
        return col;
      })),
    );
  }

  // ---- No celular, uma etapa por tela: as abas mostram onde a pessoa está e levam até as outras ----
  let etapaVista = null;
  const colunaDe = (id) => $(`#kanban .col-${id}`);
  function irParaEtapa(id, suave = true) {
    const quadro = $('#kanban');
    quadro.scrollTo({ left: colunaDe(id).offsetLeft - quadro.offsetLeft, behavior: suave && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
    marcarEtapa(id);
  }
  function marcarEtapa(id) {
    etapaVista = id;
    const abas = $('#etapas');
    for (const b of abas.children) b.setAttribute('aria-current', String(b.dataset.etapa === id));
    const aba = abas.querySelector(`[data-etapa="${id}"]`);
    abas.scrollTo({ left: aba.offsetLeft - abas.offsetLeft - (abas.clientWidth - aba.offsetWidth) / 2, behavior: 'smooth' });
  }
  /** Conta os cards nas abas e, na primeira vez, abre a etapa que espera a pessoa (ou a primeira com cards). */
  function pintarEtapas() {
    const visiveis = dados.cards.filter((c) => !filtro || c.projetoId === filtro);
    for (const b of $('#etapas').children) {
      const daqui = visiveis.filter((c) => c.coluna === b.dataset.etapa);
      b.lastElementChild.textContent = daqui.length || '';
      b.classList.toggle('chama', daqui.some(chama));
    }
    const quadro = $('#kanban');
    if (quadro.dataset.pronto || !telaPequena.matches) return;
    quadro.dataset.pronto = 'sim';
    const primeira = etapaVista ?? (visiveis.some((c) => c.coluna === 'aprovacao') ? 'aprovacao' : visiveis.find((c) => c.coluna !== 'concluido')?.coluna ?? 'backlog');
    irParaEtapa(primeira, false);
    let espera = 0;
    quadro.addEventListener('scroll', () => {
      clearTimeout(espera);
      espera = setTimeout(() => {
        const id = COLUNAS[Math.round(quadro.scrollLeft / quadro.clientWidth)]?.[0];
        if (id && id !== etapaVista && telaPequena.matches) marcarEtapa(id);
      }, 80);
    }, { passive: true });
  }

  /** Arrastar não serve para o dedo: no celular, o botão Mover abre as etapas. */
  function folhaDeEtapas(c) {
    const AJUDA = { backlog: 'Guarda para depois', orquestrador: 'A equipe começa a trabalhar', desenvolvimento: 'Direto para os devs', testes: 'O Tester confere', aprovacao: 'Espera você conferir', concluido: c.coluna === 'aprovacao' ? 'Abre o card para você conferir e aprovar' : 'Encerra o card' };
    const dlg = h('dialog', { class: 'folha', 'aria-label': `Mover o card #${c.numero}`, onclose: () => dlg.remove(), onclick: (e) => e.target === dlg && dlg.close() },
      h('header', { class: 'folha-head' }, h('h2', {}, `Mover o card #${c.numero}`), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Fechar', onclick: () => dlg.close() }, icone('M5 5l10 10M15 5L5 15'))),
      h('p', { class: 'folha-sub' }, c.titulo),
      h('div', { class: 'destinos' }, COLUNAS.map(([id, nome]) => h('button', { type: 'button', disabled: id === c.coluna, onclick: acao(async () => {
        if (id === 'concluido' && c.coluna === 'aprovacao') {
          dlg.close();
          location.hash = `#/tarefas/${c.numero}`;
          return;
        }
        await enviar(`/cards/${c.id}/mover`, { coluna: id });
        dlg.close();
        avisar(`Card #${c.numero} em ${nome}.`, false);
      }) }, h('b', {}, nome), h('small', {}, id === c.coluna ? 'Está aqui agora' : AJUDA[id])))));
    document.body.append(dlg);
    dlg.showModal();
  }

  async function soltar(coluna, lista) {
    if (!arrastando) return;
    const { card, no } = arrastando;
    const ordens = (n) => dados.cards.find((c) => c.id === n?.dataset.id)?.ordem;
    const antes = ordens(no.previousElementSibling);
    const depois = ordens(no.nextElementSibling);
    const ordem = antes !== undefined && depois !== undefined ? (antes + depois) / 2 : antes !== undefined ? antes + 1000 : depois !== undefined ? depois - 1000 : Date.now();
    lista.closest('.col').classList.remove('over');
    arrastando = null;
    if (coluna === 'concluido' && !confirmaAprovacao(card, card.aPublicar)) {
      pintarQuadro();
      return;
    }
    // Já mostra no lugar; se o servidor recusar, o próximo quadro desfaz.
    const de = { coluna: card.coluna, ordem: card.ordem };
    Object.assign(card, { coluna, ordem });
    dados.cards.sort((a, b) => a.ordem - b.ordem);
    pintarQuadro();
    try {
      await enviar(`/cards/${card.id}/mover`, { coluna, ordem });
    } catch (err) {
      Object.assign(card, de);
      dados.cards.sort((a, b) => a.ordem - b.ordem);
      pintarQuadro();
      avisar(err.message);
    }
  }

  const textoDoUso = () => (dados?.uso?.utilizacao != null ? `Claude: ${Math.round(dados.uso.utilizacao * 100)}% ${dados.uso.tipo === 'seven_day' ? 'da semana' : 'da janela de 5 h'}` : '');

  function pintarEquipe() {
    const faixa = $('#team-strip');
    if (!faixa || !dados) return;
    faixa.replaceChildren(...dados.papeis.map((p) => {
      const gente = dados.equipe.filter((m) => m.papel === p.id);
      const ocupados = gente.filter((m) => m.trabalho);
      return h('div', { class: `squad squad-${p.id}${ocupados.length ? ' busy' : ''}` },
        h('div', { class: 'squad-head', title: p.descricao },
          h('h3', {}, p.nome),
          h('span', { class: 'gente', role: 'img', 'aria-label': `${ocupados.length} de ${gente.length} trabalhando` }, gente.map((m) => bonecos.um(p.id, m.nome, Boolean(m.trabalho))))),
        ocupados.length
          ? h('ul', { class: 'squad-now' }, ocupados.map((m) => h('li', {}, h('a', { href: `#/tarefas/${m.trabalho.numero}`, title: m.trabalho.titulo },
              h('b', {}, `${m.nome} #${m.trabalho.numero}`), ' ', h('span', {}, descreverAtividade(m.trabalho.atividade))))))
          : h('p', { class: 'squad-idle' }, gente.length === 1 ? 'Livre' : 'Todos livres'));
    }));
    const uso = $('#uso-claude');
    if (uso && textoDoUso()) {
      uso.textContent = textoDoUso();
      uso.title = 'Uso da assinatura Claude que atende o chat e a equipe';
      uso.classList.toggle('high', dados.uso.utilizacao >= 0.9);
    }
    const alerta = $('#team-alert');
    const msg = !dados.claude
      ? 'Nenhuma conta do Claude em uso: a equipe está parada. Entre em Contas.'
      : !dados.projetos.length
        ? 'Cadastre um projeto para começar. Todo card pertence a um projeto.'
        : '';
    alerta.hidden = !msg;
    alerta.replaceChildren(msg, ' ', msg ? h('a', { href: dados.claude ? '#/projetos/novo' : '#/contas' }, dados.claude ? 'Cadastrar projeto' : 'Abrir Contas') : '');
  }

  const AVISO_DO_AR = 'Se o projeto sobe sozinho a partir dela, a mudança vai para o ar.';
  const destinoDe = (repos) => [...new Set(repos.map((r) => r.alvo ?? 'main'))].join(' e ') || 'main';

  const confirmaAprovacao = (card, repos) => card.coluna !== 'aprovacao' || !repos.length || confirm(`Aprovar o card #${card.numero} e publicar na ${destinoDe(repos)}? ${AVISO_DO_AR}`);

  const VERBO = { Bash: 'rodando', Read: 'lendo', Edit: 'editando', Write: 'escrevendo', Grep: 'procurando', Glob: 'procurando', Skill: 'usando a skill', Agent: 'com ajuda de', Task: 'com ajuda de', TodoWrite: 'organizando', WebFetch: 'lendo', WebSearch: 'pesquisando', comentar: 'comentando', anexar_print: 'anexando print', perguntar: 'perguntando', registrar_decisao: 'registrando decisão' };
  function descreverAtividade(a) {
    if (!a) return 'começando';
    if (a.tipo !== 'ferramenta') return a.texto.replace(/\s+/g, ' ').slice(0, 160);
    if (a.nome.startsWith('entregar_')) return 'entregando';
    if (a.resumo) return a.resumo;
    const alvo = ['comentar', 'anexar_print', 'perguntar', 'registrar_decisao'].includes(a.nome) ? '' : a.texto.split('/').length > 3 && !/\s/.test(a.texto) ? a.texto.split('/').slice(-2).join('/') : a.texto;
    return `${VERBO[a.nome] ?? a.nome} ${alvo}`.trim().slice(0, 160);
  }

  function linhaDeEstado(c) {
    if (c.estado === 'erro') return h('p', { class: 'card-state bad' }, `Parou: ${c.motivo ?? 'veja o card'}`);
    if (c.estado === 'esperando') return h('p', { class: 'card-state' }, c.motivo || 'Parado até quem pediu responder');
    if (c.estado === 'rodando') {
      if (c.vigia?.situacao === 'desfazendo') return h('p', { class: 'card-state run' }, h('span', {}, h('i', { class: 'run-dot' }), 'Desfazendo a publicação'));
      if (c.coluna === 'aprovacao') return h('p', { class: 'card-state run' }, h('span', {}, h('i', { class: 'run-dot' }), `Publicando na ${destinoDe(c.aPublicar)}`));
      const t = dados.equipe.filter((m) => m.trabalho?.cardId === c.id);
      return h('p', { class: 'card-state run' }, h('span', {}, h('i', { class: 'run-dot' }), t.length ? `${t.map((m) => m.nome).join(' e ')}: ${descreverAtividade(t[0].trabalho.atividade)}` : 'Em andamento'));
    }
    if (c.estado === 'fila') return h('p', { class: 'card-state' }, dados.semFolga ? 'Na fila: o servidor está cheio, começa assim que houver memória livre' : 'Na fila, esperando um agente livre');
    if (c.comecaSozinho && c.coluna === 'backlog') return h('p', { class: 'card-state' }, 'Começa sozinho em instantes');
    if (['orquestrador', 'desenvolvimento', 'testes'].includes(c.coluna)) return h('p', { class: `card-state${esperaPlano(c) ? ' ask' : ''}` }, c.motivo ? `Espera você: ${c.motivo}` : 'Parado');
    if (c.coluna === 'concluido' && c.vigia?.situacao === 'olhando') return h('p', { class: 'card-state run' }, h('span', {}, h('i', { class: 'run-dot' }), 'Publicado. Conferindo se nada quebrou'));
    if (c.coluna === 'concluido' && c.aPublicar.length) return h('p', { class: 'card-state bad' }, `Não entrou na ${destinoDe(c.aPublicar)}`);
    return null;
  }
  function pintarAtividade(cardId) {
    const c = dados.cards.find((x) => x.id === cardId);
    const no = document.querySelector(`#kanban .card[data-id="${cardId}"] .card-state.run`);
    if (c && no) no.replaceWith(linhaDeEstado(c));
  }

  function cartao(c) {
    const p = projetoDe(c.projetoId);
    const feitas = c.subtarefas.filter((s) => s.status === 'feita').length;
    const espera = c.estado === 'esperando';
    const no = h('article', { class: `card${c.perguntas.length || espera || esperaPlano(c) ? ' needs' : ''}${c.estado === 'erro' ? ' failed' : ''}`, 'data-id': c.id, draggable: c.tipo !== 'ambiente' || c.estado !== 'rodando' },
      h('div', { class: 'card-top' }, h('span', { class: 'card-num' }, `#${c.numero}`), h('span', { class: 'card-project' }, p?.nome ?? c.projetoId),
        ['alta', 'urgente'].includes(c.prioridade) && h('span', { class: `prio prio-${c.prioridade}` }, nomeDe(PRIORIDADES, c.prioridade))),
      h('a', { class: 'card-title', href: `#/tarefas/${c.numero}`, draggable: false }, c.titulo),
      espera
        ? h('p', { class: 'card-state ask' }, ESTADO_DO_CARD.esperando)
        : c.perguntas.length > 0 && h('p', { class: 'card-state ask' }, c.perguntas.length === 1 ? 'Pergunta para você' : `${c.perguntas.length} perguntas para você`),
      linhaDeEstado(c),
      c.subtarefas.length > 0 && c.coluna !== 'concluido' && h('div', { class: 'steps', title: `${feitas} de ${c.subtarefas.length} subtarefas prontas`, role: 'img', 'aria-label': `${feitas} de ${c.subtarefas.length} subtarefas prontas` },
        c.subtarefas.map((s) => h('span', { class: `step step-${s.papel} ${s.status}` }))),
      c.ultimoPrint && ['testes', 'aprovacao'].includes(c.coluna) && h('img', { class: 'card-shot', src: urlDoPrint(c.id, c.ultimoPrint), alt: '', loading: 'lazy', draggable: false }),
      h('div', { class: 'card-fim' },
        h('p', { class: 'card-foot' }, [c.comentarios && `${c.comentarios} ${c.comentarios === 1 ? 'atualização' : 'atualizações'}`, c.prints && `${c.prints} ${c.prints === 1 ? 'print' : 'prints'}`].filter(Boolean).join(', ')),
        c.tipo === 'tarefa' && !(c.coluna === 'aprovacao' && c.estado === 'rodando') && botao('Mover', () => folhaDeEtapas(c), 'btn-line card-mover', { 'aria-label': `Mover o card #${c.numero}` })));
    no.addEventListener('click', (e) => !e.target.closest('a, button') && (location.hash = `#/tarefas/${c.numero}`));
    no.addEventListener('dragstart', (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `#${c.numero}`);
      arrastando = { card: c, no };
      requestAnimationFrame(() => no.classList.add('dragging'));
    });
    no.addEventListener('dragend', () => {
      document.querySelectorAll('.col.over').forEach((x) => x.classList.remove('over'));
      if (!arrastando) return;
      arrastando = null;
      pintarQuadro(); // soltou fora: volta para o lugar
    });
    return no;
  }

  function pintarQuadro() {
    if (!dados) return;
    pintarEtapas();
    for (const lista of document.querySelectorAll('#kanban .col-list')) {
      const id = lista.dataset.coluna;
      const cards = dados.cards.filter((c) => c.coluna === id && (!filtro || c.projetoId === filtro));
      if (id === 'concluido') cards.reverse();
      const topo = lista.scrollTop;
      lista.replaceChildren(...(cards.length ? cards.map(cartao) : [h('p', { class: 'col-empty' }, VAZIA[id])]),
        ...(id === 'concluido' && dados.concluidosOcultos ? [h('p', { class: 'col-empty' }, `Mais ${dados.concluidosOcultos} antigos não aparecem aqui.`)] : []));
      lista.scrollTop = topo;
      lista.closest('.col').querySelector('.col-count').textContent = cards.length || '';
    }
  }

  // ---------------------------------------------------------------- Imagens coladas ou escolhidas
  function seletorDeImagens(alvo) {
    const imagens = [];
    const previas = h('div', { class: 'thumbs' });
    const pintar = () => previas.replaceChildren(...imagens.map((img, i) => h('span', { class: 'thumb' }, h('img', { src: img.base64, alt: img.nome }), botao('×', () => {
      imagens.splice(i, 1);
      pintar();
    }, 'thumb-del', { 'aria-label': `Tirar ${img.nome}` }))));
    const juntar = async (arquivos) => {
      for (const f of arquivos) {
        if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) continue;
        if (f.size > 12 * 1024 * 1024) avisar(`${f.name} passa de 12 MB`);
        else if (imagens.length >= 8) avisar('No máximo 8 imagens por vez');
        else imagens.push({ nome: f.name || 'imagem colada', base64: await new Promise((r) => {
          const l = new FileReader();
          l.onload = () => r(l.result);
          l.readAsDataURL(f);
        }) });
      }
      pintar();
    };
    const entrada = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, hidden: true, onchange: () => {
      juntar([...entrada.files]);
      entrada.value = '';
    } });
    alvo.addEventListener('paste', (e) => {
      const arquivos = [...(e.clipboardData?.files ?? [])];
      if (!arquivos.length) return;
      e.preventDefault();
      juntar(arquivos);
    });
    return { imagens, previas, limpar: () => {
      imagens.length = 0;
      pintar();
    }, botao: h('span', { class: 'anexar' }, entrada, botao([icone('M14.5 9.5l-5 5a3 3 0 0 1-4.3-4.3l6-6a2 2 0 0 1 2.9 2.9l-5.8 5.8a1 1 0 0 1-1.5-1.4L11.5 7'), h('span', {}, 'Anexar imagem')], () => entrada.click(), 'btn-line', { 'aria-label': 'Anexar imagem' })) };
  }

  // ---------------------------------------------------------------- Novo card / editar
  const campo = (rotulo, controle, dica) => h('label', { class: 'field' }, h('span', {}, rotulo), controle, dica && h('small', {}, dica));

  function formularioDoCard(card) {
    if (!dados?.projetos.length) {
      location.hash = '#/projetos/novo';
      avisar('Cadastre um projeto primeiro: todo card pertence a um projeto.');
      return;
    }
    const projeto = h('select', { required: true, disabled: Boolean(card?.execucoes.length) }, h('option', { value: '' }, 'Escolha o projeto'), dados.projetos.map((p) => h('option', { value: p.id }, p.nome)));
    projeto.value = card?.projetoId ?? (filtro || (dados.projetos.length === 1 ? dados.projetos[0].id : ''));
    const titulo = h('input', { required: true, maxlength: '200', value: card?.titulo ?? '' });
    const descricao = h('textarea', { rows: '9', placeholder: 'O que precisa acontecer, onde e por quê. Cole prints se ajudar.' });
    descricao.value = card?.descricao ?? '';
    const prioridade = h('select', {}, PRIORIDADES.map(([v, n]) => h('option', { value: v }, n)));
    prioridade.value = card?.prioridade ?? 'media';
    const imgs = seletorDeImagens(descricao);
    const salvar = h('button', { type: 'submit', class: 'btn-primary' }, card ? 'Salvar' : 'Criar card');
    const dlg = h('dialog', { class: 'sheet', onclose: () => dlg.remove(), onclick: (e) => e.target === dlg && !descricao.value && dlg.close() },
      h('form', { onsubmit: async (e) => {
        e.preventDefault();
        salvar.disabled = true;
        const corpo = { projetoId: projeto.value, titulo: titulo.value, descricao: descricao.value, prioridade: prioridade.value };
        try {
          if (card) await enviar(`/cards/${card.id}`, corpo, 'PATCH');
          else await enviar('/cards', { ...corpo, imagens: imgs.imagens });
          dlg.close();
          if (card) recarregarCard();
          else avisar('Card criado no Backlog. Mova para o Orquestrador quando quiser começar.', false);
        } catch (err) {
          avisar(err.message);
          salvar.disabled = false;
        }
      } },
        h('h2', {}, card ? `Editar card #${card.numero}` : 'Novo card'),
        h('div', { class: 'field-row' }, campo('Projeto', projeto), campo('Prioridade', prioridade)),
        campo('Título', titulo),
        campo('Descrição', descricao),
        !card && imgs.previas,
        h('footer', { class: 'sheet-foot' }, !card && imgs.botao, h('span', { class: 'grow' }), botao('Cancelar', () => dlg.close()), salvar)));
    document.body.append(dlg);
    dlg.showModal();
    (projeto.value ? titulo : projeto).focus();
  }

  // ---------------------------------------------------------------- Detalhe do card
  async function abrirCard(ref) {
    if (aberto && String(aberto.card.numero) === ref) return;
    try {
      const card = await api(`/equipe/cards/${ref}`);
      if (location.hash !== `#/tarefas/${ref}`) return;
      aberto = { card, aba: 'conversa', execucao: null, eventos: null };
      montarCard();
    } catch (err) {
      avisar(err.message);
      if (location.hash === `#/tarefas/${ref}`) location.hash = '#/tarefas';
    }
  }
  function fecharCard(navegar = true) {
    aberto = null;
    $('#drawer')?.remove();
    if (navegar) location.hash = '#/tarefas';
  }
  async function recarregarCard() {
    if (!aberto) return;
    const { id } = aberto.card;
    try {
      const card = await api(`/equipe/cards/${id}`);
      if (aberto?.card.id !== id) return;
      aberto.card = card;
      pintarCard();
    } catch {
      if (aberto?.card.id === id) fecharCard(); // apagado em outra aba
    }
  }

  /** Quem rola no detalhe: no computador, a coluna da conversa; no celular, o card inteiro. */
  const rolagemDoCard = () => (telaPequena.matches ? $('#drawer') : $('#drawer-main'));

  function montarCard() {
    $('#drawer')?.remove();
    const texto = h('textarea', { id: 'drawer-text', rows: '2', 'aria-label': 'Comentário' });
    const imgs = seletorDeImagens(texto);
    const mandar = acao(async () => {
      if (!texto.value.trim() && !imgs.imagens.length) return texto.focus();
      const card = await enviar(`/cards/${aberto.card.id}/comentarios`, { texto: texto.value, imagens: imgs.imagens });
      texto.value = '';
      imgs.limpar();
      aberto.card = card;
      aberto.aba = 'conversa';
      pintarCard();
      const corpo = rolagemDoCard();
      corpo.scrollTop = corpo.scrollHeight;
    });
    texto.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        $('#drawer-send').click();
      }
    });
    document.querySelector('.main').append(h('aside', { id: 'drawer', class: 'drawer', 'aria-label': 'Detalhe do card' },
      h('div', { id: 'drawer-main', class: 'drawer-main' },
        h('header', { id: 'drawer-head', class: 'drawer-head' }),
        h('nav', { id: 'drawer-tabs', class: 'tabs', role: 'tablist' }),
        h('div', { id: 'drawer-body', class: 'drawer-body' }),
        h('footer', { class: 'drawer-foot' }, texto, imgs.previas, h('div', { class: 'row' }, imgs.botao, h('span', { class: 'grow' }), botao('Comentar', mandar, 'btn-primary', { id: 'drawer-send' })))),
      // Em tela larga, todos os prints ficam ao lado da conversa.
      h('section', { id: 'drawer-prints', class: 'drawer-prints', 'aria-labelledby': 'drawer-prints-titulo' })));
    pintarCard();
  }

  /** Manda a resposta de uma pergunta. Trava os outros botões de resposta até voltar. */
  const responder = (texto, extra = {}) => acao(async () => {
    const botoes = [...document.querySelectorAll('#drawer [data-responde]')];
    for (const b of botoes) b.disabled = true;
    try {
      aberto.card = await enviar(`/cards/${aberto.card.id}/comentarios`, { texto, ...extra });
      pintarCard();
      if (!extra.confirma) avisar('Resposta enviada.', false);
    } finally {
      for (const b of botoes) b.disabled = false;
    }
  });
  const escreverResposta = () => $('#drawer-text').focus();

  /** As opções que o agente sugeriu: botões enquanto a pergunta está aberta; depois, só para consulta. */
  function opcoesDaPergunta(p, resposta) {
    if (!p.opcoes?.length) return null;
    if (p.aberta) return h('div', { class: 'opcoes', role: 'group', 'aria-label': 'Respostas sugeridas' }, p.opcoes.map((o) => botao(o, responder(o, { pergunta: p.id }), 'btn-line opcao', { 'data-responde': '' })));
    return h('ul', { class: 'chips', 'aria-label': 'Opções sugeridas' }, p.opcoes.map((o) => (o === resposta
      ? h('li', { class: 'escolhida' }, icone('M5 10.5l3.2 3.2L15 7'), o, h('span', { class: 'visually-hidden' }, ' (a escolhida)'))
      : h('li', {}, o))));
  }

  /** Painel de prints da tela larga. Só refaz quando a lista muda, para não piscar. */
  function pintarPrints(card, prints) {
    const painel = $('#drawer-prints');
    const chave = card.id + prints.map((p) => p.arquivo).join();
    if (painel.dataset.chave === chave) return;
    painel.dataset.chave = chave;
    trocar(painel,
      h('h3', { id: 'drawer-prints-titulo' }, 'Prints', prints.length > 0 && h('span', { class: 'col-count' }, prints.length)),
      prints.length ? galeria(card, prints, prints, true) : h('p', { class: 'muted' }, 'Os prints aparecem aqui quando os devs e o Tester anexarem.'));
  }

  function pintarCard() {
    const { card } = aberto;
    const perguntas = card.comentarios.filter((c) => c.tipo === 'pergunta' && c.aberta);
    const mover = (coluna) => acao(async () => {
      aberto.card = await enviar(`/cards/${card.id}/mover`, { coluna });
      pintarCard();
    });
    const sel = h('select', { 'aria-label': 'Mover para', onchange: acao(async () => {
      try {
        if (sel.value === 'concluido' && !confirmaAprovacao(card, faltaPublicar)) return;
        aberto.card = await enviar(`/cards/${card.id}/mover`, { coluna: sel.value });
      } finally {
        pintarCard();
      }
    }) }, COLUNAS.map(([v, n]) => h('option', { value: v }, n)));
    sel.value = card.coluna;
    const andando = ['fila', 'rodando'].includes(card.estado);
    const faltaPublicar = (card.entrega?.repos ?? []).filter((r) => r.commits && !r.principal);
    const publicando = card.coluna === 'aprovacao' && card.estado === 'rodando';
    const destino = destinoDe(faltaPublicar);
    const vigia = card.coluna === 'concluido' ? card.vigia?.situacao : undefined;
    const daParaDesfazer = card.coluna === 'concluido' && card.estado !== 'rodando' && (card.entrega?.repos ?? []).some((r) => r.principal && r.antes && !r.antiga);
    const publicar = acao(async () => {
      aberto.card = await enviar(`/cards/${card.id}/publicar`);
      pintarCard();
    });
    sel.disabled = publicando || vigia === 'desfazendo';
    const noMeio = ['orquestrador', 'desenvolvimento', 'testes'].includes(card.coluna);
    const esperando = card.estado === 'esperando';
    // Pergunta para quem pediu o card: a equipe parou e só segue com a resposta.
    const segura = esperando || perguntas.some((p) => p.para === 'solicitante');
    trocar($('#drawer-head'),
      h('div', { class: 'row' },
        h('span', { class: 'card-num' }, `#${card.numero}`),
        h('a', { class: 'card-project', href: `#/projetos/${card.projetoId}` }, projetoDe(card.projetoId)?.nome ?? card.projetoId),
        h('span', { class: `prio prio-${card.prioridade}` }, `Prioridade ${nomeDe(PRIORIDADES, card.prioridade).toLowerCase()}`),
        h('span', { class: 'grow' }),
        botao('Editar', () => formularioDoCard(aberto.card)),
        botao('Apagar', acao(async () => {
          if (!confirm(`Apagar o card #${card.numero}, com os comentários e prints? O que foi decidido continua no cérebro.`)) return;
          await api(`/equipe/cards/${card.id}`, { method: 'DELETE' });
          fecharCard();
        }), 'btn-ghost'),
        h('button', { type: 'button', class: 'icon-btn drawer-x', 'aria-label': 'Fechar', onclick: () => fecharCard() }, icone('M5 5l10 10M15 5L5 15'), icone('M12 4l-6 6 6 6'))),
      h('h2', {}, card.titulo),
      h('div', { class: 'row' },
        card.tipo === 'tarefa' && h('label', { class: 'move' }, 'Etapa', sel),
        card.estado !== 'parado' && ESTADO_DO_CARD[card.estado] && h('span', { class: `estado estado-${card.estado}`, title: card.motivo }, card.estado === 'rodando' && h('i', { class: 'run-dot' }), publicando ? 'Publicando' : vigia === 'desfazendo' ? 'Desfazendo' : ESTADO_DO_CARD[card.estado]),
        card.coluna === 'backlog' && botao('Mandar para o Orquestrador', mover('orquestrador'), 'btn-primary'),
        card.coluna === 'aprovacao' && !publicando && botao(!faltaPublicar.length ? 'Aprovar e concluir' : card.estado === 'erro' ? `Tentar publicar na ${destino} de novo` : `Aprovar e publicar na ${destino}`, mover('concluido'), 'btn-primary'),
        card.coluna === 'concluido' && faltaPublicar.length > 0 && botao(`Publicar na ${destino}`, (e) => confirm(`Publicar o card #${card.numero} na ${destino}? ${AVISO_DO_AR}`) && publicar(e), 'btn-primary'),
        vigia === 'problema' && botao('Está tudo certo', acao(async () => {
          aberto.card = await enviar(`/cards/${card.id}/publicacao-ok`);
          pintarCard();
        }), 'btn-line'),
        daParaDesfazer && botao('Desfazer publicação', acao(async () => {
          if (!confirm(`Tirar o card #${card.numero} da branch principal? O sistema volta ao que era antes dele, e a equipe conserta e traz de novo para aprovação.`)) return;
          aberto.card = await enviar(`/cards/${card.id}/desfazer`);
          pintarCard();
        }), vigia === 'problema' ? 'btn-primary' : 'btn-ghost'),
        noMeio && ['erro', 'parado'].includes(card.estado) && botao(card.estado === 'parado' && card.motivo ? 'Pode seguir' : 'Tentar de novo', acao(async () => {
          aberto.card = await enviar(`/cards/${card.id}/tentar`);
          pintarCard();
        }), 'btn-primary'),
        (andando || esperando) && !publicando && vigia !== 'desfazendo' && botao('Parar', acao(async () => {
          aberto.card = await enviar(`/cards/${card.id}/parar`);
          pintarCard();
        }), 'btn-stop'),
        (card.entrega?.repos ?? []).filter((r) => r.pr).map((r) => h('a', { class: 'btn-line', href: r.pr, target: '_blank', rel: 'noopener' }, `Pull request: ${r.nome}`))),
      perguntas.length > 0 && h('div', { class: 'banner ask' },
        h('strong', {}, perguntas.length === 1 ? `${perguntas[0].autor} perguntou` : `${perguntas.length} perguntas da equipe`),
        // Sem pergunta marcada para quem pediu, o motivo explica a espera.
        esperando && !perguntas.some((p) => p.para === 'solicitante') && h('p', {}, card.motivo || 'O card parou e espera a resposta de quem pediu.'),
        perguntas.map((p) => h('div', { class: 'pergunta' },
          perguntas.length > 1 && h('p', { class: 'quem' }, h('b', {}, p.autor), p.para === 'solicitante' ? ' pergunta a quem pediu o card' : ' pergunta'),
          md(p.texto),
          opcoesDaPergunta(p),
          p.para === 'solicitante'
            ? h('p', { class: 'goes-on' }, h('b', {}, 'A equipe parou e espera esta resposta para continuar.'))
            : h('p', { class: 'goes-on' }, h('b', {}, 'Enquanto você não responde: '), p.seguiuCom ?? 'a equipe segue com a opção mais segura.'))),
        h('div', { class: 'row' },
          botao(segura ? 'Seguir sem a resposta' : 'Pode seguir assim', responder('Pode seguir assim.', { confirma: true }), 'btn-line', { 'data-responde': '' }),
          botao(perguntas.some((p) => p.opcoes?.length) ? 'Escrever outra resposta' : 'Escrever a resposta', escreverResposta, 'btn-line'))),
      esperando && !perguntas.length && h('div', { class: 'banner ask' }, h('strong', {}, ESTADO_DO_CARD.esperando), h('p', {}, card.motivo || 'O card parou até quem pediu responder. Responda nos comentários, aqui embaixo, para a equipe continuar.')),
      card.estado === 'erro' && h('div', { class: 'banner bad' }, h('strong', {}, 'O trabalho parou'), h('p', {}, card.motivo)),
      noMeio && card.estado === 'parado' && card.motivo && h('div', { class: 'banner ask' }, h('strong', {}, 'A equipe espera você para continuar'), h('p', {}, card.motivo)),
      vigia === 'olhando' && h('div', { class: 'banner' }, h('p', {}, h('strong', {}, 'Publicado. '), 'O sistema confere por alguns minutos se nada quebrou.')),
      vigia === 'sem_sinal' && h('div', { class: 'banner' }, h('p', {}, 'Publicado, mas ninguém conferiu se algo quebrou: este projeto não tem endereço de saúde nem testes no GitHub. ', h('a', { href: `#/projetos/${card.projetoId}` }, 'Cadastrar o endereço'))),
      publicando && h('div', { class: 'banner' }, h('p', {}, h('strong', {}, `Publicando na ${destino}. `), 'As travas de cada repositório rodam agora, e isso leva alguns minutos. O card vai sozinho para Concluído.')),
      card.coluna === 'aprovacao' && !andando && h('div', { class: 'banner' }, h('p', {}, card.comentarios.some((c) => c.prints?.length) ? 'O Tester aprovou. Confira os prints e aprove. ' : 'O Tester aprovou, e a tela não mudou. ', faltaPublicar.length > 0 && `O código entra na ${destino} na hora. ${AVISO_DO_AR} `, 'Para pedir um ajuste, comente o que mudar e mova para o Orquestrador.')),
      card.coluna === 'concluido' && faltaPublicar.length > 0 && h('div', { class: 'banner bad' }, h('strong', {}, `Este trabalho não entrou na ${destino}`), h('p', {}, `Falta publicar ${faltaPublicar.map((r) => r.nome).join(' e ')}.`)));
    const responde = perguntas.length > 0 || esperando;
    $('#drawer-text').placeholder = responde ? 'Escreva a resposta…' : 'Comente ou oriente a equipe. Cole prints aqui.';
    $('#drawer-send').textContent = responde ? 'Responder' : 'Comentar';
    if (telaPequena.matches && !responde) $('#drawer-text').placeholder = 'Comente…';

    const prints = card.comentarios.flatMap((c) => (c.prints ?? []).map((p) => ({ ...p, autor: c.autor, em: c.em })));
    pintarPrints(card, prints);
    const abas = [['conversa', 'Conversa'], ['missao', 'Missão'], ['prints', `Prints${prints.length ? ` (${prints.length})` : ''}`], ['aovivo', 'Trabalho dos agentes']];
    $('#drawer-tabs').replaceChildren(...abas.map(([id, nome]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(aberto.aba === id), onclick: () => {
      aberto.aba = id;
      aberto.execucao = null;
      aberto.eventos = null;
      pintarCard();
      // Se a pessoa já rolou além do topo, as abas continuam no alto.
      const rola = rolagemDoCard();
      rola.scrollTop = Math.min(rola.scrollTop, $('#drawer-head').offsetHeight);
    } }, nome)));

    const corpo = $('#drawer-body');
    const rola = rolagemDoCard();
    const noFim = rola.scrollHeight - rola.scrollTop - rola.clientHeight < 80;
    if (aberto.aba === 'conversa') {
      corpo.replaceChildren(
        card.descricao ? md(card.descricao, 'md card-desc') : h('p', { class: 'muted' }, 'Sem descrição.'),
        h('ol', { class: 'talk' }, card.comentarios.map((c, i) => h('li', { class: `say say-${c.tipo}${c.papel ? ` by-${c.papel}` : ''}` },
          (c.papel || c.autor === 'Você') && bonecos.um(c.papel ?? 'voce', c.autor),
          h('p', { class: 'say-who' }, h('b', {}, c.autor), ' ', AUTOR_DO_TIPO[c.tipo] ?? '', ' ', h('time', { datetime: c.em, title: new Date(c.em).toLocaleString('pt-BR') }, fmtWhen(c.em))),
          c.texto && md(c.texto),
          c.tipo === 'pergunta' && opcoesDaPergunta(c, card.comentarios.slice(i + 1).find((x) => x.tipo === 'resposta')?.texto?.trim()),
          c.tipo === 'pergunta' && c.aberta && c.para === 'solicitante' && h('p', { class: 'goes-on' }, h('b', {}, 'A equipe parou e espera esta resposta.')),
          c.seguiuCom && h('p', { class: 'goes-on' }, h('b', {}, 'Enquanto a resposta não chegava: '), c.seguiuCom),
          c.prints?.length > 0 && galeria(card, c.prints.map((p) => ({ ...p, autor: c.autor, em: c.em })), prints)))));
      if (noFim && rola.scrollTop > 0) rola.scrollTop = rola.scrollHeight;
    } else if (aberto.aba === 'missao') corpo.replaceChildren(...missao(card));
    else if (aberto.aba === 'prints') corpo.replaceChildren(prints.length ? galeria(card, prints, prints, true) : h('p', { class: 'muted' }, 'Os prints aparecem aqui quando os devs e o Tester anexarem.'));
    else pintarExecucoes(card);
  }

  const icone = (d) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 20 20');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    s.append(p);
    return s;
  };

  function missao(card) {
    const m = card.missao;
    if (!m) return [h('p', { class: 'muted' }, card.tipo === 'ambiente' ? 'Este card prepara o ambiente de teste do projeto; não tem missão.' : 'O Orquestrador escreve a missão quando o card chega nele.')];
    const ESTADO = { pendente: 'A fazer', rodando: 'Fazendo', feita: 'Feita' };
    return [
      md(m.resumo),
      m.risco && h('p', { class: `risco risco-${m.risco}` }, h('b', {}, { baixo: 'Risco baixo', normal: 'Risco normal', alto: 'Risco alto' }[m.risco]), m.motivoDoRisco && `: ${m.motivoDoRisco}`),
      h('h3', {}, 'Critérios de aceite'),
      h('ul', { class: 'criteria' }, m.criterios.map((c, i) => {
        const t = card.criterios?.[i];
        return h('li', { class: t ? (t.ok ? 'ok' : 'bad') : '' }, h('span', { class: 'mark', role: 'img', 'aria-label': t ? (t.ok ? 'Passou' : 'Falhou') : 'Ainda não testado' }), h('div', {}, md(c), t?.evidencia && md(t.evidencia, 'md evidence')));
      })),
      h('h3', {}, 'Subtarefas'),
      h('ul', { class: 'subs' }, card.subtarefas.map((s) => h('li', {},
        h('details', {}, h('summary', {}, h('span', { class: `step step-${s.papel} ${s.status}` }), h('span', { class: 'grow' }, s.titulo), h('small', {}, `${s.papel === 'frontend' ? 'Frontend' : 'Backend'}, ${s.repos.join(' e ')}${s.rodada > 1 ? ', correção' : ''}`), h('small', { class: 'sub-state' }, ESTADO[s.status])),
          md(s.instrucoes), s.resumo && h('div', { class: 'sub-result' }, h('b', {}, 'Resultado'), md(s.resumo)))))),
      h('h3', {}, 'Plano de teste'),
      h('ul', {}, m.planoDeTeste.map((p) => h('li', {}, md(p)))),
      h('details', { class: 'analysis' }, h('summary', {}, 'Análise do código'), md(m.analise)),
    ];
  }

  function galeria(card, lista, todos, grande = false) {
    return h('div', { class: grande ? 'shots big' : 'shots' }, lista.map((p) => h('figure', {},
      h('button', { type: 'button', 'aria-label': `Ampliar: ${p.legenda}`, onclick: () => ampliar(card, todos, todos.findIndex((x) => x.arquivo === p.arquivo)) }, h('img', { src: urlDoPrint(card.id, p.arquivo), alt: p.legenda, loading: 'lazy' })),
      grande && h('figcaption', {}, p.legenda, h('small', {}, `${p.autor}, ${fmtWhen(p.em)}`)))));
  }

  function ampliar(card, lista, i) {
    const img = h('img', {});
    const legenda = h('p', {});
    const ir = (n) => {
      i = (n + lista.length) % lista.length;
      img.src = urlDoPrint(card.id, lista[i].arquivo);
      img.alt = lista[i].legenda;
      legenda.textContent = `${i + 1} de ${lista.length}. ${lista[i].legenda}`;
    };
    const dlg = h('dialog', { class: 'lightbox', onclose: () => dlg.remove(), onclick: (e) => e.target === dlg && dlg.close(), onkeydown: (e) => {
      if (e.key === 'ArrowRight') ir(i + 1);
      if (e.key === 'ArrowLeft') ir(i - 1);
    } }, img, h('footer', { class: 'row' }, legenda, h('span', { class: 'grow' }), lista.length > 1 && botao('Anterior', () => ir(i - 1)), lista.length > 1 && botao('Próximo', () => ir(i + 1)), botao('Fechar', () => dlg.close())));
    ir(i);
    // Passar com o dedo troca o print; com zoom, o dedo só anda pela imagem.
    let inicio = null;
    img.addEventListener('touchstart', (e) => (inicio = e.touches.length === 1 && (window.visualViewport?.scale ?? 1) < 1.05 ? e.touches[0] : null), { passive: true });
    img.addEventListener('touchend', (e) => {
      const fim = e.changedTouches[0];
      if (!inicio || lista.length < 2) return;
      const dx = fim.clientX - inicio.clientX;
      if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(fim.clientY - inicio.clientY)) ir(i + (dx < 0 ? 1 : -1));
      inicio = null;
    });
    document.body.append(dlg);
    dlg.showModal();
  }

  // ---- O que cada agente fez, passo a passo ----
  const STATUS = { rodando: 'Trabalhando agora', ok: 'Entregou', erro: 'Parou com erro', parada: 'Parada por você', pergunta: 'Fez uma pergunta', resposta: 'Parou para ler a sua resposta', interrompida: 'Interrompida por um reinício' };
  function pintarExecucoes(card) {
    const corpo = $('#drawer-body');
    if (!card.execucoes.length) {
      corpo.replaceChildren(h('p', { class: 'muted' }, 'Nenhum agente trabalhou neste card ainda.'));
      return;
    }
    const lista = [...card.execucoes].reverse();
    if (!aberto.execucao) {
      aberto.execucao = (lista.find((e) => e.status === 'rodando') ?? lista[0]).id;
      carregarEventos();
    }
    const log = $('#run-log') ?? h('ol', { id: 'run-log', class: 'run-log' });
    corpo.replaceChildren(
      h('div', { class: 'runs' }, lista.map((e) => h('button', { type: 'button', class: `turn turn-${e.status}`, 'aria-pressed': String(e.id === aberto.execucao), onclick: () => {
        aberto.execucao = e.id;
        aberto.eventos = null;
        $('#run-log').replaceChildren();
        pintarExecucoes(aberto.card);
        carregarEventos();
      } }, h('b', {}, e.membro), h('span', {}, e.titulo), h('small', {}, `${STATUS[e.status] ?? e.status}${e.fim ? `, ${fmtDuration(new Date(e.fim) - new Date(e.inicio))}` : ''}`)))),
      log);
  }
  async function carregarEventos() {
    const { execucao, card } = aberto;
    try {
      const { eventos } = await api(`/equipe/cards/${card.id}/execucoes/${execucao}`);
      if (aberto?.execucao !== execucao) return;
      aberto.eventos = eventos;
      $('#run-log')?.replaceChildren(...(eventos.length ? eventos.map(linhaDoEvento) : [h('li', { class: 'muted' }, 'Sem passos registrados ainda.')]));
      const corpo = rolagemDoCard();
      if (card.execucoes.find((e) => e.id === execucao)?.status === 'rodando') corpo.scrollTop = corpo.scrollHeight;
    } catch (err) {
      avisar(err.message);
    }
  }
  const linhaDoEvento = (e) => h('li', { class: `ev ev-${e.tipo}` }, h('time', {}, new Date(e.em).toLocaleTimeString('pt-BR')), e.tipo === 'texto' ? md(e.texto) : h('div', {}, e.nome && h('b', {}, e.nome), ' ', e.resumo && h('span', {}, e.resumo, ' '), h('code', {}, e.texto)));
  function acrescentarEvento(e) {
    const log = $('#run-log');
    if (!log) return;
    const corpo = rolagemDoCard();
    const noFim = corpo.scrollHeight - corpo.scrollTop - corpo.clientHeight < 120;
    log.querySelector('.muted')?.remove();
    log.append(linhaDoEvento(e));
    if (noFim) corpo.scrollTop = corpo.scrollHeight;
  }

  // ---------------------------------------------------------------- Projetos
  function mostrarProjetos(id) {
    $('#conv-title').textContent = 'Projetos';
    $('#team-actions').replaceChildren(id ? h('a', { class: 'btn-line', href: '#/projetos' }, 'Todos os projetos') : h('a', { class: 'btn-primary', href: '#/projetos/novo' }, 'Novo projeto'));
    detalheDoProjeto = id ?? null;
    if (!dados) {
      $('#team-view').replaceChildren(h('p', { class: 'team-loading' }, 'Carregando…'));
      setTimeout(() => tela === 'projetos' && detalheDoProjeto === (id ?? null) && mostrarProjetos(id), 400);
      return;
    }
    if (!id) return pintarProjetos();
    if (id === 'novo') return formularioDoProjeto();
    const p = projetoDe(id);
    if (!p) {
      avisar('Projeto não encontrado');
      location.hash = '#/projetos';
      return;
    }
    formularioDoProjeto(p);
  }

  const selo = (a) => h('span', { class: `env env-${a.status}` }, AMBIENTE[a.status]);
  /** O resumo do ambiente vem em markdown: aqui ele aparece cortado, então vai como texto simples. */
  const semMarcas = (s) => s.replace(/\*\*|__|`/g, '').replace(/^#{1,6}\s+/gm, '');
  const linkDoRepo = (url) => (url.startsWith('git@') ? `https://${url.slice(4).replace(':', '/')}` : url);

  function pintarProjetos() {
    $('#team-view').replaceChildren(h('div', { class: 'page' },
      !dados.projetos.length && h('div', { class: 'page-empty' }, h('h3', {}, 'Cadastre o primeiro projeto'), h('p', {}, 'Dê um nome, como CRM, e cole os links do GitHub. A equipe clona tudo, mapeia o código, sobe um ambiente de teste e tira prints para provar que está funcionando.'), h('a', { class: 'btn-primary', href: '#/projetos/novo' }, 'Novo projeto')),
      h('div', { class: 'projects' }, dados.projetos.map((p) => {
        const abertos = dados.cards.filter((c) => c.projetoId === p.id && c.coluna !== 'concluido').length;
        return h('article', { class: 'project' },
          h('header', {}, h('h3', {}, h('a', { href: `#/projetos/${p.id}` }, p.nome)), selo(p.ambiente)),
          p.descricao && h('p', { class: 'muted' }, semMarcas(p.descricao)),
          h('ul', { class: 'repo-list' }, p.repos.map((r) => h('li', {}, h('a', { href: linkDoRepo(r.url), target: '_blank', rel: 'noopener' }, r.url.replace(/^https:\/\/github\.com\//, '')), r.branch && h('small', {}, ` branch ${r.branch}`)))),
          p.ambiente.mensagem && h('p', { class: 'env-msg' }, semMarcas(p.ambiente.mensagem)),
          h('footer', { class: 'row' }, h('span', { class: 'grow' }, abertos ? `${abertos} ${abertos === 1 ? 'card aberto' : 'cards abertos'}` : 'Nenhum card aberto'), h('a', { class: 'btn-line', href: `#/projetos/${p.id}`, 'aria-label': `Editar o projeto ${p.nome}` }, 'Editar')));
      }))));
  }

  function formularioDoProjeto(p) {
    const nome = h('input', { required: true, maxlength: '80', placeholder: 'CRM', value: p?.nome ?? '' });
    const descricao = h('textarea', { rows: '2', placeholder: 'O que é e para quem serve' });
    descricao.value = p?.descricao ?? '';
    const instrucoes = h('textarea', { rows: '6', placeholder: 'Como rodar, padrões do time, o que não pode mexer…' });
    instrucoes.value = p?.instrucoes ?? '';
    const repos = h('div', { class: 'repos' });
    const addRepo = (r = {}) => {
      const linha = h('div', { class: 'repo', 'data-nome': r.nome ?? '' },
        h('input', { type: 'text', placeholder: 'https://github.com/empresa/repositorio', 'aria-label': 'Link do repositório', value: r.url ?? '', class: 'repo-url' }),
        h('input', { type: 'text', placeholder: 'branch padrão', 'aria-label': 'Branch (opcional)', value: r.branch ?? '', class: 'repo-branch' }),
        botao('Tirar', () => linha.remove(), 'btn-ghost'));
      repos.append(linha);
      return linha;
    };
    (p?.repos ?? [{}]).forEach(addRepo);
    const lerRepos = () => [...repos.querySelectorAll('.repo')].map((l) => ({ nome: l.dataset.nome || undefined, url: $('.repo-url', l).value.trim(), branch: $('.repo-branch', l).value.trim() })).filter((r) => r.url);

    const vars = h('div', { class: 'vars' });
    const addVar = () => {
      const linha = h('div', { class: 'var' }, h('input', { type: 'text', class: 'var-nome', placeholder: 'NOME', 'aria-label': 'Nome da variável', autocomplete: 'off', spellcheck: 'false' }), h('input', { type: 'password', class: 'var-valor', placeholder: 'valor', 'aria-label': 'Valor', autocomplete: 'new-password' }), botao('Tirar', () => linha.remove(), 'btn-ghost'));
      vars.append(linha);
      $('input', linha).focus();
    };
    const lerVars = () => Object.fromEntries([...vars.querySelectorAll('.var')].map((l) => [$('.var-nome', l).value.trim(), $('.var-valor', l).value]).filter(([n]) => n));
    const guardadas = h('ul', { class: 'var-list' });
    const pintarVars = (nomes) => guardadas.replaceChildren(...nomes.map((n) => h('li', {}, h('code', {}, n), botao('Remover', acao(async () => {
      if (!confirm(`Remover a variável ${n}?`)) return;
      pintarVars((await enviar(`/projetos/${p.id}/variaveis`, { [n]: null }, 'PUT')).variaveis);
    }), 'btn-ghost'))));
    pintarVars(p?.variaveis ?? []);

    const autonomia = h('select', {}, AUTONOMIAS.map(([v, n]) => h('option', { value: v }, n)));
    autonomia.value = String(p?.autonomia ?? 0);
    const saude = h('input', { type: 'url', placeholder: 'https://sistema.com/api/health', value: p?.saude ?? '', spellcheck: 'false' });
    const rotinas = ROTINAS.map(([v, n, dica]) => {
      const caixa = h('input', { type: 'checkbox', value: v });
      caixa.checked = (p?.rotinas ?? []).includes(v);
      return { v, caixa, no: h('label', { class: 'rotina' }, caixa, h('span', {}, n, h('small', {}, dica))) };
    });

    const salvar = h('button', { type: 'submit', class: 'btn-primary' }, p ? 'Salvar projeto' : 'Cadastrar e preparar o ambiente');
    const form = h('form', { class: 'project-form', onsubmit: async (e) => {
      e.preventDefault();
      const doRepo = (r) => `${r.url} ${r.branch ?? ''}`.trim();
      if (p && lerRepos().map(doRepo).join('\n') !== (projetoDe(p.id) ?? p).repos.map(doRepo).join('\n') && !confirm('Você mudou os repositórios ou a branch. Ao salvar, a equipe prepara o ambiente de teste de novo, e nenhum card começa até terminar. Continuar?')) return;
      salvar.disabled = true;
      const corpo = { nome: nome.value, descricao: descricao.value, instrucoes: instrucoes.value, repos: lerRepos(), autonomia: Number(autonomia.value), saude: saude.value.trim(), rotinas: rotinas.filter((r) => r.caixa.checked).map((r) => r.v) };
      try {
        const novas = lerVars();
        if (p) {
          if (Object.keys(novas).length) {
            pintarVars((await enviar(`/projetos/${p.id}/variaveis`, novas, 'PUT')).variaveis);
            vars.replaceChildren();
          }
          await enviar(`/projetos/${p.id}`, corpo, 'PATCH');
          avisar('Projeto salvo.', false);
        } else {
          await enviar('/projetos', { ...corpo, variaveis: novas });
          location.hash = '#/tarefas';
          avisar('Projeto cadastrado. A equipe já está clonando e preparando o ambiente.', false);
        }
      } catch (err) {
        avisar(err.message);
      }
      salvar.disabled = false;
    } },
      campo('Nome', nome), campo('Descrição', descricao),
      h('fieldset', {}, h('legend', {}, 'Repositórios'), repos, botao('Adicionar repositório', () => $('input', addRepo()).focus())),
      campo('Orientações para a equipe', instrucoes, 'Entram em toda tarefa deste projeto.'),
      h('fieldset', {}, h('legend', {}, 'Autonomia'),
        campo('O que a equipe faz sem esperar você', autonomia, 'Risco alto sempre espera uma pessoa antes do código. Banco, login, pagamento e bibliotecas sempre pedem aprovação.'),
        campo('Endereço de saúde do sistema', saude, 'Depois de publicar, o servidor confere se ele responde e desfaz sozinho se parar. É obrigatório para publicar sem aprovação.'),
        h('p', { class: 'rotinas-titulo' }, 'Trabalho que ela procura sozinha'),
        h('div', { class: 'rotinas' }, rotinas.map((r) => r.no))),
      h('fieldset', {}, h('legend', {}, 'Variáveis do ambiente de teste'), h('p', { class: 'hint' }, 'Só credenciais de teste, nunca de produção: os agentes usam estes valores sem pedir aprovação. Depois de salvos, os valores não aparecem mais.'), guardadas, vars, botao('Adicionar variável', addVar)),
      h('div', { class: 'row' }, salvar, p && h('span', { class: 'grow' }), p && botao('Apagar projeto', acao(async () => {
        if (!confirm(`Apagar o projeto ${p.nome}? Os clones e as variáveis saem do servidor. As decisões continuam no cérebro.`)) return;
        await api(`/equipe/projetos/${p.id}`, { method: 'DELETE' });
        location.hash = '#/projetos';
      }), 'btn-ghost')));

    if (!p) {
      $('#team-view').replaceChildren(h('div', { class: 'page narrow' }, form));
      nome.focus();
      return;
    }
    const caixa = h('section', { class: 'memory' });
    $('#team-view').replaceChildren(h('div', { class: 'page split' }, h('div', {}, h('div', { id: 'project-env' }), form), caixa));
    pintarAmbiente();
    memoria(p, caixa);
  }

  function pintarAmbiente() {
    const caixa = $('#project-env');
    const p = projetoDe(detalheDoProjeto);
    if (!caixa || !p) return;
    const card = dados.cards.filter((c) => c.tipo === 'ambiente' && c.projetoId === p.id).sort((a, b) => b.numero - a.numero)[0];
    caixa.replaceChildren(h('div', { class: 'env-box' }, selo(p.ambiente), p.ambiente.mensagem && md(p.ambiente.mensagem), h('span', { class: 'grow' }),
      card && h('a', { class: 'btn-line', href: `#/tarefas/${card.numero}` }, `Ver card #${card.numero}`),
      p.ambiente.status !== 'preparando' && botao('Preparar ambiente de novo', acao(() => enviar(`/projetos/${p.id}/ambiente`)))));
  }

  async function memoria(p, caixa) {
    const ABAS = [['decisoes', 'Decisões'], ['mapa', 'Mapa'], ['ambiente', 'Ambiente de teste'], ['entregas', 'Entregas']];
    const VAZIO = { decisoes: 'Nada decidido ainda. As decisões da equipe e as suas aparecem aqui.', mapa: 'O mapa nasce quando o ambiente fica pronto.', ambiente: 'O roteiro nasce quando o ambiente fica pronto.', entregas: 'Cada card concluído deixa um registro aqui.' };
    let textos = {};
    let aba = 'decisoes';
    const pintar = () => {
      const texto = splitFrontmatter(textos[aba] ?? '').body.trim();
      const titulo = h('input', { required: true, maxlength: '160' });
      const decisao = h('textarea', { rows: '3', required: true });
      const motivo = h('textarea', { rows: '2' });
      trocar(caixa,
        h('h2', {}, 'Cérebro do projeto'),
        h('nav', { class: 'tabs', role: 'tablist' }, ABAS.map(([id, n]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === aba), onclick: () => {
          aba = id;
          pintar();
        } }, n))),
        aba === 'decisoes' && h('details', { class: 'new-decision' }, h('summary', {}, 'Registrar uma decisão'), h('form', { onsubmit: async (e) => {
          e.preventDefault();
          try {
            textos.decisoes = (await enviar(`/projetos/${p.id}/decisoes`, { titulo: titulo.value, decisao: decisao.value, motivo: motivo.value })).decisoes;
            pintar();
          } catch (err) {
            avisar(err.message);
          }
        } }, campo('Título', titulo), campo('O que foi decidido', decisao), campo('Por quê', motivo), h('button', { type: 'submit', class: 'btn-primary' }, 'Registrar decisão'))),
        texto ? md(texto) : h('p', { class: 'muted' }, VAZIO[aba]));
    };
    pintar();
    try {
      textos = await api(`/equipe/projetos/${p.id}/memoria`);
      pintar();
    } catch (err) {
      avisar(err.message);
    }
  }

  // ---------------------------------------------------------------- Webhooks
  async function mostrarWebhooks() {
    $('#conv-title').textContent = 'Webhooks';
    $('#team-actions').replaceChildren(h('a', { class: 'btn-line', href: '#/tarefas' }, 'Voltar para Tarefas'));
    $('#team-view').replaceChildren(h('p', { class: 'team-loading' }, 'Carregando…'));
    try {
      pintarWebhooks(await api('/equipe/integracoes'));
    } catch (err) {
      avisar(err.message);
    }
  }
  const copiar = (texto) => botao('Copiar', async (e) => {
    const b = e.currentTarget;
    try {
      await navigator.clipboard.writeText(texto);
      b.textContent = 'Copiado';
    } catch {
      avisar('O navegador não deixou copiar: selecione o texto.');
    }
    setTimeout(() => (b.textContent = 'Copiar'), 1500);
  });
  const mudar = (caminho, corpo, method) => acao(async () => pintarWebhooks(await (method === 'DELETE' ? api(`/equipe${caminho}`, { method }) : enviar(caminho, corpo, method))));

  function pintarWebhooks(d) {
    if (tela !== 'webhooks') return;
    const url = d.entrada.url ?? `${location.origin}${d.entrada.caminho}`;
    const projeto = dados?.projetos[0]?.id ?? 'crm';
    const exemplo = `curl -X POST ${url} \\\n  -H "Authorization: Bearer SEU_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"projeto":"${projeto}","titulo":"Filtro por data na lista de leads","descricao":"Detalhes…","prioridade":"alta","externoId":"123"}'`;
    const token = h('input', { type: 'password', readonly: true, value: d.entrada.token, 'aria-label': 'Token', onfocus: (e) => e.target.select() });
    const nome = h('input', { placeholder: 'Nome do sistema', maxlength: '80' });
    const destino = h('input', { type: 'url', required: true, placeholder: 'https://…' });
    const nomes = Object.fromEntries(d.destinos.map((x) => [x.id, x.nome]));
    $('#team-view').replaceChildren(h('div', { class: 'page narrow hooks' },
      h('section', {},
        h('h2', {}, 'Criar card de fora'),
        h('p', {}, 'Outro sistema manda um POST e o card nasce no Backlog. A equipe só começa quando alguém move o card para o Orquestrador.'),
        h('div', { class: 'copy-row' }, h('input', { readonly: true, value: url, 'aria-label': 'Endereço', onfocus: (e) => e.target.select() }), copiar(url)),
        h('div', { class: 'copy-row' }, token, botao('Mostrar', (e) => {
          token.type = token.type === 'password' ? 'text' : 'password';
          e.currentTarget.textContent = token.type === 'password' ? 'Mostrar' : 'Esconder';
        }), copiar(d.entrada.token), botao('Trocar token', (e) => confirm('Trocar o token? Quem usa o atual para de funcionar na hora.') && mudar('/integracoes/token')(e), 'btn-ghost')),
        h('p', { class: 'hint' }, 'Obrigatórios: projeto (nome, id ou link do repositório) e titulo. Repetir o mesmo externoId devolve o card que já existe. Se o sistema não manda cabeçalho, ponha o token no fim do endereço: /api/webhooks/kanban/SEU_TOKEN.'),
        h('pre', {}, exemplo)),
      h('section', {},
        h('h2', {}, 'Avisar cada atualização'),
        h('p', {}, 'A cada mudança em um card (movido, comentário, print, pergunta, veredito, entrega), o OS-Devs manda um POST com o que mudou e como o card ficou.'),
        h('form', { class: 'hook-form', onsubmit: async (e) => {
          e.preventDefault();
          try {
            pintarWebhooks(await enviar('/integracoes/destinos', { nome: nome.value, url: destino.value }));
          } catch (err) {
            avisar(err.message);
          }
        } }, campo('Nome', nome), campo('Endereço', destino), h('button', { type: 'submit', class: 'btn-primary' }, 'Adicionar destino')),
        d.destinos.map((x) => {
          const segredo = h('code', {}, '••••••••');
          return h('article', { class: `hook${x.ativo ? '' : ' off'}` },
            h('header', { class: 'row' }, h('b', {}, x.nome), !x.ativo && h('small', {}, 'Pausado'), x.pendentes > 0 && h('small', {}, `${x.pendentes} na fila`), h('span', { class: 'grow' }),
              botao('Testar', mudar(`/integracoes/destinos/${x.id}/testar`)),
              botao(x.ativo ? 'Pausar' : 'Retomar', mudar(`/integracoes/destinos/${x.id}`, { ativo: !x.ativo }, 'PATCH')),
              botao('Apagar', (e) => confirm(`Apagar o destino ${x.nome}?`) && mudar(`/integracoes/destinos/${x.id}`, null, 'DELETE')(e), 'btn-ghost')),
            h('p', { class: 'hook-url' }, x.url),
            h('p', { class: 'hint' }, 'Segredo da assinatura: ', segredo, ' ', botao('Mostrar', (e) => {
              const escondido = segredo.textContent === '••••••••';
              segredo.textContent = escondido ? x.segredo : '••••••••';
              e.currentTarget.textContent = escondido ? 'Esconder' : 'Mostrar';
            }, 'link-btn')));
        }),
        h('details', {}, h('summary', {}, 'Como conferir a assinatura'), h('p', {}, 'O cabeçalho X-OS-Devs-Assinatura traz sha256= seguido do HMAC-SHA256 de X-OS-Devs-Momento, um ponto e o corpo recebido, com o segredo do destino. Se o destino responder com erro, o OS-Devs tenta mais 5 vezes em cerca de 2h40, na ordem.'))),
      h('section', {},
        h('h2', {}, 'Últimos envios'),
        d.ultimos.length
          ? h('ol', { class: 'hook-log' }, d.ultimos.map((u) => h('li', { class: u.ok ? '' : 'bad' }, h('time', {}, new Date(u.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' })), h('span', {}, `${u.evento}${u.card ? ` #${u.card}` : ''}`), h('span', {}, nomes[u.destinoId] ?? 'destino apagado'), h('span', {}, u.detalhe))))
          : h('p', { class: 'muted' }, 'Nada enviado ainda.'))));
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && aberto && !document.querySelector('dialog[open]')) fecharCard();
  });

  return { ligar, desligar, rota, uso: textoDoUso };
})();
