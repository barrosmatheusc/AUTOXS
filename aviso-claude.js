// Aviso na aba da matéria: mostra, no computador, que o Claude está escolhendo
// a foto, em que etapa está e o que ele decidiu. Fica fora do formulário e não
// cobre cliques; só o botão de fechar responde ao mouse.
const LIMITE = 2000;

function desenhar({ estado, titulo, texto }) {
  const antigo = document.getElementById('autoxs-aviso-claude');
  if (!estado) { antigo?.remove(); return; }
  // Mudou só a etapa: troca o texto sem recomeçar a animação.
  if (antigo?.dataset.estado === estado) {
    antigo.querySelector('[data-titulo]').textContent = titulo;
    antigo.querySelector('[data-texto]').textContent = texto || '';
    return;
  }
  antigo?.remove();
  const cores = { trabalhando:['#183b29', '#a2edc5'], espera:['#263d34', '#c9ded1'], pronta:['#183b29', '#a2edc5'], falta:['#4a2a00', '#ffe0a3'] }[estado];
  const caixa = document.createElement('div');
  caixa.id = 'autoxs-aviso-claude'; caixa.dataset.estado = estado; caixa.setAttribute('role', 'note');
  caixa.style.cssText = `position:fixed;left:16px;bottom:16px;z-index:2147483000;display:flex;gap:12px;align-items:center;box-sizing:border-box;width:340px;max-width:calc(100vw - 32px);padding:12px 14px;border-radius:12px;background:${cores[0]};color:#fff;font:13px/1.4 Segoe UI,Arial,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);pointer-events:none;overflow:hidden`;
  const icone = document.createElement('span');
  icone.style.cssText = `flex:none;display:flex;gap:4px;align-items:center;justify-content:center;width:34px;color:${cores[1]};font-size:20px`;
  const parado = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (estado === 'trabalhando') for (let i = 0; i < 3; i++) {
    const ponto = document.createElement('span');
    ponto.style.cssText = `width:8px;height:8px;border-radius:50%;background:${cores[1]}`;
    icone.append(ponto);
    if (!parado) ponto.animate([{ transform:'translateY(0)', opacity:.4 }, { transform:'translateY(-7px)', opacity:1 }, { transform:'translateY(0)', opacity:.4 }],
      { duration:1000, delay:i * 160, iterations:Infinity, easing:'ease-in-out' });
  } else icone.textContent = { espera:'⏳', pronta:'✓', falta:'!' }[estado];
  const miolo = document.createElement('div'); miolo.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere';
  const forte = document.createElement('strong'); forte.dataset.titulo = ''; forte.textContent = titulo;
  const detalhe = document.createElement('div'); detalhe.dataset.texto = ''; detalhe.textContent = texto || '';
  miolo.append(forte, detalhe);
  const fechar = document.createElement('button'); fechar.type = 'button'; fechar.textContent = '×'; fechar.setAttribute('aria-label', 'Fechar o aviso do Claude');
  fechar.style.cssText = 'flex:none;align-self:flex-start;border:0;background:transparent;color:#fff;font-size:18px;line-height:1;cursor:pointer;pointer-events:auto;padding:2px 4px';
  fechar.onclick = () => caixa.remove();
  caixa.append(icone, miolo, fechar);
  if (estado === 'trabalhando') {
    const barra = document.createElement('span');
    barra.style.cssText = `position:absolute;left:0;bottom:0;height:3px;width:40%;background:${cores[1]}`;
    caixa.append(barra);
    if (parado) barra.style.width = '100%';
    else barra.animate([{ transform:'translateX(-100%)' }, { transform:'translateX(250%)' }], { duration:1600, iterations:Infinity, easing:'ease-in-out' });
  }
  document.body.append(caixa);
}

// Só informa: uma aba travada ou fechada não atrasa a escolha da foto.
async function avisarNaAba(aba, aviso) {
  let relogio;
  const limite = new Promise(pronto => { relogio = setTimeout(pronto, LIMITE); });
  await Promise.race([Promise.resolve().then(() => aba.evaluate(desenhar, aviso)).catch(() => {}), limite]);
  clearTimeout(relogio);
}

module.exports = { avisarNaAba };
