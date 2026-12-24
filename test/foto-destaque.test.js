const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { verificarImagemDestaque, enviarMateria } = require('../autoxs');

let browser;
before(async () => { browser = await chromium.launch({ channel:'msedge', headless:true }); });
after(async () => { await browser?.close(); });

const FOTO = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="blue"/></svg>');
const img = `<img width="200" height="120" src="${FOTO}">`;
// Como no site: texto de um lado e, do outro, o destaque entre os dois botões "+".
function materia({ destaque = '', cartao = true, texto = '', fora = '', final = '' } = {}) {
  return `<!doctype html><meta charset="utf-8"><form style="display:flex;gap:20px">
    <div style="width:420px"><input id="inp_hat" name="hat" value="SAÚDE"><input id="inp_title" name="title" value="Título">
      <div class="rx-editor" contenteditable="true"><p style="height:60px">Abertura.</p>${texto}<p>Corpo.</p></div>${fora}<button type="submit">Enviar</button></div>
    <div style="width:320px"><h5>Imagem de Destaque</h5><button type="button">+</button>
      ${cartao ? `<div class="card" style="min-height:140px">${destaque}<button type="button" data-type="image">Editar</button></div>` : `<div style="min-height:140px">${destaque}</div>`}
      <h5>Galeria</h5><button type="button">+</button></div></form>${final}`;
}
async function abrir(html) {
  const pagina = await browser.newPage({ viewport:{ width:1000, height:800 } });
  await pagina.setContent(html);
  await pagina.waitForFunction(() => [...document.images].every(i => i.complete));
  return pagina;
}
const casos = [
  ['foto no destaque', { destaque:img }, true],
  ['foto no destaque, sem o lápis na tela', { destaque:img, cartao:false }, true],
  ['sem foto', {}, false],
  ['foto só no texto da matéria', { texto:img }, false],
  ['foto só no texto, sem o lápis na tela', { texto:img, cartao:false }, false],
  ['banco de imagens aberto por cima', { final:`<div role="dialog" style="position:fixed;top:130px;left:300px">${img}</div>` }, false],
  ['imagem solta ao lado do destaque', { fora:img }, null],
  ['foto no destaque e outra no texto', { destaque:img, texto:img }, true],
  ['foto do destaque que não carregou', { destaque:'<img width="200" height="120" src="data:image/png;base64,AAAA">' }, null]
];
for (const [nome, opcoes, esperado] of casos) test(nome, async () => {
  const pagina = await abrir(materia(opcoes));
  try { assert.equal((await verificarImagemDestaque(pagina)).temImagem, esperado); }
  finally { await pagina.close(); }
});

test('matéria com foto só no texto não é enviada e diz o motivo', async () => {
  const pagina = await abrir(materia({ texto:img }));
  try {
    await pagina.evaluate(() => document.querySelector('form').addEventListener('submit', e => { e.preventDefault(); window.enviou = true; }));
    let motivo = '';
    assert.equal(await enviarMateria(pagina, false, texto => { motivo = texto; }), false);
    assert.match(motivo, /sem foto de destaque/);
    assert.equal(await pagina.evaluate(() => Boolean(window.enviou)), false);
  } finally { await pagina.close(); }
});
