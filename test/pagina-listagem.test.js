const test = require('node:test');
const assert = require('node:assert');
const { chromium } = require('playwright');
const { selecionarPaginaListagem } = require('../pagina-listagem');

// Nos testes, as falhas esperadas não precisam gravar retrato em logs/.
process.env.AUTOXS_SEM_RETRATO_FALHA = '1';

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

// Paginação responsiva: em janela estreita os números ficam escondidos e só
// aparecem "Anterior / Próxima" (como no CMS com a janela pequena).
function paginaResponsiva(atual) {
  const item = n => n === atual
    ? `<li class="page-item active" aria-current="page"><span class="page-link">${n}</span></li>`
    : `<li class="page-item"><a class="page-link" href="http://cms.teste/news?page=${n}">${n}</a></li>`;
  return `<!doctype html><style>
    .so-largo { display: none; } @media (min-width: 900px) { .so-largo { display: block; } .so-estreito { display: none; } }
  </style>
  <a href="/news/edit/${atual}0">Matéria da página ${atual}</a>
  <nav role="navigation" aria-label="Pagination Navigation">
    <div class="so-estreito"><a href="http://cms.teste/news?page=${atual + 1}">Próxima »</a></div>
    <div class="so-largo"><ul class="pagination">${item(1)}${item(2)}${item(3)}</ul></div>
  </nav>`;
}

async function abrirJanelaEstreita(navegador) {
  const aba = await navegador.newPage({ viewport: { width: 500, height: 800 } });
  await aba.route('http://cms.teste/**', rota => {
    const pagina = Number(new URL(rota.request().url()).searchParams.get('page') || 1);
    return rota.fulfill({ contentType: 'text/html', body: paginaResponsiva(pagina) });
  });
  await aba.goto('http://cms.teste/news');
  return aba;
}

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

test('reconhece a Página 1 com a janela estreita e os números escondidos', async () => {
  const navegador = await chromium.launch();
  try {
    const aba = await abrirJanelaEstreita(navegador);
    await selecionarPaginaListagem(aba, 1);
    assert.equal(aba.url(), 'http://cms.teste/news');
  } finally {
    await navegador.close();
  }
});

test('vai para a Página 2 pelo link quando o número está escondido', async () => {
  const navegador = await chromium.launch();
  try {
    const aba = await abrirJanelaEstreita(navegador);
    await selecionarPaginaListagem(aba, 2);
    assert.equal(aba.url(), 'http://cms.teste/news?page=2');
    assert.equal(await aba.locator('a[href="/news/edit/20"]').count(), 1);
  } finally {
    await navegador.close();
  }
});

test('espera o "Carregando..." da paginação sumir depois do Filtrar', async () => {
  const navegador = await chromium.launch();
  try {
    const aba = await navegador.newPage();
    // Como no CMS real: a paginação aparece primeiro só com "Carregando...".
    await aba.setContent(`<div id="fila"></div><ul class="pagination"><li>Carregando...</li></ul>
      <script>setTimeout(() => {
        document.getElementById('fila').innerHTML = '<a href="/news/edit/1">Matéria 1</a>';
        document.querySelector('.pagination').innerHTML = '<li class="active"><a href="#">1</a></li><li><a href="#">2</a></li>';
      }, 3000);</script>`);
    await selecionarPaginaListagem(aba, 1);
    assert.equal(await aba.locator('a[href="/news/edit/1"]').count(), 1);
  } finally {
    await navegador.close();
  }
});

test('um "Carregando..." escondido na paginação não trava a escolha da página', async () => {
  const navegador = await chromium.launch();
  try {
    const aba = await navegador.newPage();
    await aba.setContent(`<a href="/news/edit/1">Matéria 1</a>
      <div class="dataTables_paginate"><span style="display:none">Carregando...</span>
      <ul><li class="active"><a href="#">1</a></li><li><a href="#">2</a></li></ul></div>`);
    const inicio = Date.now();
    await selecionarPaginaListagem(aba, 1);
    assert.ok(Date.now() - inicio < 5000, 'não deveria esperar o aviso escondido');
  } finally {
    await navegador.close();
  }
});

test('o erro mostra como estava a paginação quando a página não existe', async () => {
  const navegador = await chromium.launch();
  try {
    const aba = await navegador.newPage();
    await aba.setContent('<a href="/news/edit/1">M</a><ul class="pagination"><li><a href="#">« Anterior</a></li></ul>');
    await assert.rejects(selecionarPaginaListagem(aba, 2), /paginação: « Anterior/);
  } finally {
    await navegador.close();
  }
});
