// Espera a listagem parar de mudar, em vez de uma pausa fixa de 5 segundos.
async function esperarListagemEstavel(pagina, { intervalo = 300, iguais = 4, limite = 5000 } = {}) {
  const fim = Date.now() + limite;
  let anterior = null;
  let repetidas = 0;
  while (Date.now() < fim && repetidas < iguais) {
    const atual = await pagina.evaluate(() =>
      document.readyState === 'complete' ? document.body.innerText : null).catch(() => null);
    repetidas = atual !== null && atual === anterior ? repetidas + 1 : 0;
    anterior = atual;
    await pagina.waitForTimeout(intervalo);
  }
}

module.exports = { esperarListagemEstavel };
