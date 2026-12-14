const test = require('node:test');
const assert = require('node:assert');
const { chromium } = require('playwright');
const { selecionarPaginaListagem } = require('../pagina-listagem');

// Simula o CMS lento: logo após o filtro a fila ainda está carregando,
// sem paginação; só depois de alguns segundos aparecem as matérias e a página 1.
const HTML_LENTO = `
<div class="dataTables_processing">Carregando...</div>
<div id="fila"></div>
<script>
  setTimeout(() => {
    document.querySelector('.dataTables_processing').style.display = 'none';
    document.getElementById('fila').innerHTML =
      '<a href="/news/edit/1">Matéria 1</a>' +
      '<ul class="pagination"><li class="active"><a href="#">1</a></li><li><a href="#">2</a></li></ul>';
  }, 2500);
</script>`;

test('espera a fila lenta terminar de carregar antes de escolher a Página 1', async () => {
  const navegador = await chromium.launch();
  try {
    const aba = await navegador.newPage();
    await aba.setContent(HTML_LENTO);
    await selecionarPaginaListagem(aba, 1);
    assert.equal(await aba.locator('a[href="/news/edit/1"]').count(), 1);
  } finally {
    await navegador.close();
  }
});
