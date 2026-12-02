// Lembretes fixos do painel: aparecem como tarefas pendentes enquanto o AutoXS está aberto.
(function (raiz) {
  const HORARIOS = ['10:30', '14:30', '17:30', '20:30'];
  const TAREFAS = [
    { id:'cardapio', titulo:'Atualizar cardápio', icone:'🍽️', horarios:['10:20', '14:20', '17:20', '20:20'] },
    { id:'destaques', titulo:'Compartilhar destaques', icone:'⭐', horarios:HORARIOS }
  ];

  const dia = data => `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;

  // Horários que chegaram entre a última checagem (exclusive) e agora (inclusive).
  function horariosVencidos(anterior, agora, horarios = HORARIOS) {
    const vencidos = [];
    for (const dataBase of new Set([dia(anterior), dia(agora)])) {
      const [ano, mes, diaMes] = dataBase.split('-').map(Number);
      for (const horario of horarios) {
        const [h, m] = horario.split(':').map(Number);
        const momento = new Date(ano, mes - 1, diaMes, h, m, 0, 0);
        if (momento > anterior && momento <= agora) vencidos.push({ chave:`${dataBase}|${horario}`, horario, momento });
      }
    }
    return vencidos.sort((a, b) => a.momento - b.momento);
  }

  // Disparos de todas as tarefas, cada uma no seu próprio horário.
  function disparosVencidos(anterior, agora, tarefas = TAREFAS) {
    return tarefas.flatMap(tarefa => horariosVencidos(anterior, agora, tarefa.horarios || HORARIOS)
      .map(vencido => ({ ...vencido, chave:`${vencido.chave}|${tarefa.id}`, tarefa })))
      .sort((a, b) => a.momento - b.momento);
  }

  // Cada tarefa tem um único cartão: um novo horário só atualiza o "pendente desde".
  function aplicarDisparo(estado, vencido, tarefas = vencido.tarefa ? [vencido.tarefa] : TAREFAS) {
    const disparados = new Set(estado.disparados || []);
    if (disparados.has(vencido.chave)) return estado;
    disparados.add(vencido.chave);
    const pendentes = { ...(estado.pendentes || {}) };
    for (const tarefa of tarefas) if (!pendentes[tarefa.id]) pendentes[tarefa.id] = { desde:vencido.horario, dia:vencido.chave.split('|')[0] };
    return { disparados:[...disparados].slice(-40), pendentes };
  }

  const api = { HORARIOS, TAREFAS, horariosVencidos, disparosVencidos, aplicarDisparo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!raiz.document) return;

  const CHAVE = 'autoxs-lembretes';
  const ler = () => { try { return JSON.parse(raiz.localStorage.getItem(CHAVE)) || {}; } catch { return {}; } };
  const gravar = estado => { try { raiz.localStorage.setItem(CHAVE, JSON.stringify(estado)); } catch {} };

  const estilo = raiz.document.createElement('style');
  estilo.textContent = `
    #lembretes { position:fixed; top:14px; right:14px; z-index:60; display:flex; flex-direction:column; gap:10px; width:min(300px, calc(100vw - 28px)); }
    #lembretes[hidden] { display:none; }
    .lembrete { display:flex; align-items:center; gap:12px; padding:12px 14px; border-radius:14px; border:2px solid var(--lembrete-borda); background:var(--lembrete-fundo); color:var(--lembrete-texto); box-shadow:0 8px 28px #0007, 0 0 0 4px var(--lembrete-brilho); animation:lembrete-entrada .35s ease-out; }
    .lembrete-icone { font-size:26px; line-height:1; }
    .lembrete-texto { flex:1; min-width:0; }
    .lembrete-texto strong { display:block; font-size:15px; letter-spacing:.01em; }
    .lembrete-texto span { display:block; margin-top:2px; font-size:12px; opacity:.85; }
    #lembretes .lembrete button { width:auto; margin:0; padding:8px 12px; border-radius:9px; border:0; font:700 13px "Segoe UI", sans-serif; background:var(--lembrete-borda); color:var(--lembrete-botao); cursor:pointer; }
    #lembretes .lembrete button:hover:not(:disabled) { filter:brightness(1.12); background:var(--lembrete-borda); }
    .lembrete[data-tarefa="cardapio"] { --lembrete-borda:#ffb347; --lembrete-fundo:#4a2f0a; --lembrete-texto:#ffe9c7; --lembrete-brilho:#ffb34733; --lembrete-botao:#3a2305; }
    .lembrete[data-tarefa="destaques"] { --lembrete-borda:#b78cff; --lembrete-fundo:#2e1c52; --lembrete-texto:#eadfff; --lembrete-brilho:#b78cff33; --lembrete-botao:#1f1038; }
    #lembretes-popup { position:fixed; inset:0; z-index:90; display:grid; place-items:center; background:#07120cc9; padding:16px; }
    #lembretes-popup[hidden] { display:none; }
    .lembrete-popup { width:min(460px, 100%); padding:22px; border-radius:20px; background:#1b2824; border:1px solid #577563; box-shadow:0 24px 90px #000a; color:#edf5f1; }
    .lembrete-popup h2 { margin:0 0 4px; font-size:22px; }
    .lembrete-popup > p { margin:0 0 16px; color:#a4b8ae; font-size:13px; }
    .lembrete-popup .lembrete { margin-bottom:10px; animation:none; }
    #lembretes-popup .lembrete-popup-fechar { width:100%; margin:8px 0 0; padding:12px; border:0; border-radius:10px; background:#a2edc5; color:#10281b; font:700 15px "Segoe UI", sans-serif; cursor:pointer; }
    @keyframes lembrete-entrada { from { transform:translateX(30px); opacity:0; } to { transform:none; opacity:1; } }
    @media (prefers-reduced-motion:reduce) { .lembrete { animation:none; } }
  `;
  raiz.document.head.appendChild(estilo);

  const caixa = raiz.document.createElement('section');
  caixa.id = 'lembretes';
  caixa.setAttribute('aria-label', 'Tarefas pendentes');
  caixa.setAttribute('aria-live', 'polite');
  caixa.hidden = true;
  raiz.document.body.appendChild(caixa);

  let estado = ler();
  const hoje = dia(new Date());
  // Pendências de dias anteriores não valem mais.
  for (const [id, item] of Object.entries(estado.pendentes || {})) if (item.dia !== hoje) delete estado.pendentes[id];

  const popup = raiz.document.createElement('div');
  popup.id = 'lembretes-popup';
  popup.hidden = true;
  popup.setAttribute('role', 'alertdialog');
  popup.setAttribute('aria-modal', 'true');
  popup.setAttribute('aria-labelledby', 'lembretes-popup-titulo');
  raiz.document.body.appendChild(popup);

  function cartaoDaTarefa(tarefa, item, aoFeito) {
    const cartao = raiz.document.createElement('div');
    cartao.className = 'lembrete';
    cartao.dataset.tarefa = tarefa.id;
    cartao.innerHTML = '<span class="lembrete-icone" aria-hidden="true"></span><div class="lembrete-texto"><strong></strong><span></span></div><button type="button">✔ Feito</button>';
    cartao.querySelector('.lembrete-icone').textContent = tarefa.icone;
    cartao.querySelector('strong').textContent = tarefa.titulo;
    cartao.querySelector('.lembrete-texto span').textContent = `Pendente desde ${item.desde}`;
    cartao.querySelector('button').addEventListener('click', aoFeito);
    return cartao;
  }

  function marcarFeito(id) {
    delete estado.pendentes[id];
    gravar(estado);
    desenhar();
  }

  function mostrarPopup() {
    const pendentes = estado.pendentes || {};
    const lista = TAREFAS.filter(t => pendentes[t.id]);
    if (!lista.length) { popup.hidden = true; return; }
    const painel = raiz.document.createElement('div');
    painel.className = 'lembrete-popup';
    painel.innerHTML = '<h2 id="lembretes-popup-titulo">⏰ Hora de agir</h2><p>As tarefas continuam pendentes no AutoXS até você marcar como feitas.</p>';
    for (const tarefa of lista) painel.appendChild(cartaoDaTarefa(tarefa, pendentes[tarefa.id], () => { marcarFeito(tarefa.id); mostrarPopup(); }));
    const fechar = raiz.document.createElement('button');
    fechar.type = 'button';
    fechar.className = 'lembrete-popup-fechar';
    fechar.textContent = 'Fechar e deixar pendente';
    fechar.addEventListener('click', () => { popup.hidden = true; });
    painel.appendChild(fechar);
    popup.replaceChildren(painel);
    popup.hidden = false;
    fechar.focus();
    try {
      const Audio = raiz.AudioContext || raiz.webkitAudioContext;
      const ctx = new Audio(); const osc = ctx.createOscillator(); const ganho = ctx.createGain();
      osc.frequency.value = 880; ganho.gain.value = 0.08; osc.connect(ganho); ganho.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.35);
    } catch {}
  }

  function desenhar() {
    const pendentes = estado.pendentes || {};
    caixa.replaceChildren();
    for (const tarefa of TAREFAS) {
      const item = pendentes[tarefa.id];
      if (!item) continue;
      caixa.appendChild(cartaoDaTarefa(tarefa, item, () => marcarFeito(tarefa.id)));
    }
    caixa.hidden = !caixa.children.length;
  }

  let ultima = new Date();
  function verificar() {
    const agora = new Date();
    let mudou = false;
    for (const vencido of disparosVencidos(ultima, agora)) {
      const novo = aplicarDisparo(estado, vencido);
      if (novo !== estado) { estado = novo; mudou = true; }
    }
    ultima = agora;
    if (mudou) { gravar(estado); desenhar(); mostrarPopup(); }
  }
  gravar(estado);
  desenhar();
  raiz.setInterval(verificar, 15000);
  raiz.document.addEventListener('visibilitychange', verificar);
  raiz.__autoxsLembretes = { verificar, mostrarPopup };
})(typeof window !== 'undefined' ? window : globalThis);
