// Percebe a foto escolhida à mão na galeria do site, no computador, para que a
// mesma matéria do outro jornal possa receber a mesma foto. Só observa.
const preparadas = new WeakSet();

function observar() {
  if (window.__autoxsFotoEscolhida) return;
  window.__autoxsFotoEscolhida = true;
  document.addEventListener('click', evento => {
    const cartao = evento.target.closest?.('.dt-card-item[data-id]');
    if (!cartao) return;
    const id = String(cartao.dataset.id);
    const nome = String(cartao.querySelector('.card-title-item')?.textContent || '').replace(/\s+/g, ' ').trim();
    // Só vale depois que o formulário ficou com essa foto.
    let vezes = 0;
    const relogio = setInterval(() => {
      const pronta = document.querySelector('[name="image_id"]')?.value === id;
      if (!pronta && ++vezes < 40) return;
      clearInterval(relogio);
      if (pronta) void window.__autoxsFotoNoComputador({ id, nome });
    }, 250);
  }, true);
}

async function instalarFotoEscolhida(aba, aoEscolher) {
  if (preparadas.has(aba)) return;
  preparadas.add(aba);
  await aba.exposeBinding('__autoxsFotoNoComputador', async ({ frame }, foto) => {
    if (frame !== aba.mainFrame() || !/^\d+$/.test(String(foto?.id))) return;
    await Promise.resolve().then(() => aoEscolher(aba, { id:String(foto.id), nome:String(foto.nome || '').slice(0, 300) }))
      .catch(erro => console.warn('[AUTOXS] Foto da matéria repetida:', erro.message));
  });
  await aba.addInitScript(observar);
  await aba.evaluate(observar);
}

module.exports = { instalarFotoEscolhida };
