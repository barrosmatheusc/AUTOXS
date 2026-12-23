const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const { buscarFotos, escolherFoto, enviarFoto } = require('../celular-fotos');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// Imagens num servidor à parte e sem CORS, como no site.
async function servirImagens(t, responder) {
  const servidor = http.createServer(responder);
  await new Promise(pronto => servidor.listen(0, '127.0.0.1', pronto));
  t.after(() => { servidor.closeAllConnections(); servidor.close(); });
  return `http://127.0.0.1:${servidor.address().port}`;
}

test('o celular lista miniaturas, escolhe a foto e põe o título como legenda', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage();
  const imagens = await servirImagens(t, (req, res) => { res.setHeader('Content-Type', 'image/png'); res.end(PNG); });
  const cartao = id => `<article class="dt-card-item" data-id="${id}"><span class="card-title-item">foto${id}.jpg</span><img width="80" height="60" src="${imagens}/images/${id}.png"></article>`;
  await pagina.route('http://manual.test/news/add', rota => rota.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8">
    <input id="inp_title" value="Título da matéria"><button type="button">+</button><button type="button">+</button>
    <form><input name="image_id" value=""><div class="card"><button type="button" data-type="image">Editar</button></div></form>
    <div role="dialog" aria-label="Imagem de Destaque" hidden><div id="system_datatable_wrapper"><div class="dataTables_filter"><input></div></div>${cartao(7)}${cartao(8)}</div>
    <div id="inpModalImagemBox" hidden><input id="inpModalImagemBoxLegenda" value="Antiga"><input id="inpModalImagemBoxCreditos" value="Crédito original"><input id="inpModalImagemBoxUpdateGlobal" type="checkbox" checked><button class="btn-success">Salvar</button></div>
    <script>const banco=document.querySelector('[role=dialog]');document.querySelector('button').onclick=()=>banco.hidden=false;
    for(const a of document.querySelectorAll('.dt-card-item'))a.querySelector('img').onclick=()=>{document.querySelector('[name=image_id]').value=a.dataset.id;banco.hidden=true;};
    const m=document.querySelector('#inpModalImagemBox');document.querySelector('[data-type=image]').onclick=()=>m.hidden=false;
    m.querySelector('button').onclick=async()=>{await fetch('/images/save',{method:'POST'});m.hidden=true;};</script>` }));
  await pagina.route('http://manual.test/images/save', rota => rota.fulfill({ status:200, body:'{}' }));
  await pagina.goto('http://manual.test/news/add');
  const lista = await buscarFotos(pagina, { termo:'' });
  assert.equal(lista.titulo, 'Título da matéria');
  assert.deepEqual(lista.fotos.map(f => f.id), ['7', '8']);
  assert.ok(lista.fotos[0].imagem.length > 100);
  const resultado = await escolherFoto(pagina, { fotoId:'8' });
  assert.deepEqual(resultado, { legenda:'Título da matéria', aviso:'' });
  assert.equal(await pagina.locator('[name=image_id]').inputValue(), '8');
  assert.equal(await pagina.locator('#inpModalImagemBoxLegenda').inputValue(), 'Título da matéria');
  assert.equal(await pagina.locator('#inpModalImagemBoxCreditos').inputValue(), 'Crédito original');
  assert.equal(await pagina.locator('#inpModalImagemBoxUpdateGlobal').isChecked(), false);
});

test('cada miniatura vem do arquivo da foto, mesmo fora da área visível ou coberta', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage();
  // Cada foto tem um tom de cinza próprio, para reconhecer uma troca.
  const cores = await pagina.evaluate(() => Array.from({ length:12 }, (_, i) => {
    const tela = document.createElement('canvas'); tela.width = 900; tela.height = 600;
    const c = tela.getContext('2d'); c.fillStyle = `rgb(${i * 20},${i * 20},${i * 20})`; c.fillRect(0, 0, 900, 600);
    return tela.toDataURL('image/png').split(',')[1];
  }));
  const imagens = await servirImagens(t, (req, res) => {
    const id = Number(/(\d+)\.png/.exec(req.url)?.[1]);
    if (id === 11) { res.statusCode = 404; return res.end(); }
    res.setHeader('Content-Type', 'image/png'); res.end(Buffer.from(cores[id], 'base64'));
  });
  await pagina.route('http://manual.test/news/add', rota => rota.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8">
    <input id="inp_title" value="Título"><div role="dialog" aria-label="Imagem de Destaque" style="position:fixed;inset:0;height:300px;overflow:hidden;background:#111">
    ${cores.map((_, id) => `<article class="dt-card-item" data-id="${id}"><span class="card-title-item">${id}</span><img loading="lazy" width="300" height="200" src="${imagens}/images/${id}.png"></article>`).join('')}
    <div style="position:fixed;inset:0;background:red"></div></div>` }));
  await pagina.goto('http://manual.test/news/add');
  const { fotos } = await buscarFotos(pagina, { termo:'' });
  assert.equal(fotos.length, 12);
  assert.equal(fotos[11].imagem, '', 'sem arquivo, não inventa miniatura');
  const lidas = await pagina.evaluate(async lista => Promise.all(lista.map(async base64 => {
    const foto = new Image(); foto.src = 'data:image/jpeg;base64,' + base64; await foto.decode();
    const tela = document.createElement('canvas'); tela.width = foto.width; tela.height = foto.height;
    const c = tela.getContext('2d'); c.drawImage(foto, 0, 0);
    return { largura:foto.width, altura:foto.height, cor:[...c.getImageData(200, 130, 1, 1).data].slice(0, 3) };
  })), fotos.slice(0, 11).map(f => f.imagem));
  lidas.forEach(({ largura, altura, cor }, i) => {
    assert.deepEqual([largura, altura], [400, 267]);
    for (const canal of cor) assert.ok(Math.abs(canal - i * 20) <= 3, `foto ${i} veio com a cor ${cor}`);
  });
});

test('foto enviada pelo celular vai para o banco e entra na matéria com legenda e crédito', async t => {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-envio-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const caminho = path.join(pasta, 'IMG_1-1797.png'); await fs.writeFile(caminho, PNG);
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage();
  const site = 'https://redacao.tribunaweb.com.br';
  await pagina.route(site + '/**', rota => rota.request().url().endsWith('/images/save')
    ? rota.fulfill({ json:{ status:true, caption:'IMG_1-1797.png' } })
    : rota.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8">
    <input id="inp_title" value="Título da matéria"><button type="button">+</button><button type="button">+</button><input type="file" id="datatableMultipleUploadImages">
    <form><input name="image_id" value=""><div class="card"><button type="button" data-type="image">Editar</button></div></form>
    <div role="dialog" aria-label="Imagem de Destaque" hidden><div id="system_datatable_wrapper"><div class="dataTables_filter"><input></div></div><div id="g"></div></div>
    <div id="inpModalImagemBox" hidden><input id="inpModalImagemBoxLegenda" value="IMG"><input id="inpModalImagemBoxCreditos"><input id="inpModalImagemBoxUpdateGlobal" type="checkbox"><button class="btn-success">Salvar</button></div>
    <script>const banco=document.querySelector('[role=dialog]'),g=document.querySelector('#g');
    const por=(id,nome)=>{const a=document.createElement('article');a.className='dt-card-item';a.dataset.id=id;a.innerHTML='<span class="card-title-item">'+nome+'</span><img width="80" height="60">';
      a.lastChild.onclick=()=>{document.querySelector('[name=image_id]').value=id;banco.hidden=true;};g.prepend(a);};
    por(1,'Antiga');document.querySelector('button').onclick=()=>banco.hidden=false;
    document.querySelector('#datatableMultipleUploadImages').onchange=async e=>{const nome=e.target.files[0].name;await fetch('/images/save',{method:'POST'});por(9,nome);};
    const m=document.querySelector('#inpModalImagemBox');document.querySelector('[data-type=image]').onclick=()=>m.hidden=false;
    m.querySelector('button').onclick=async()=>{await fetch('/images/save',{method:'POST'});m.hidden=true;};</script>` }));
  await pagina.goto(site + '/news/add');
  assert.deepEqual(await enviarFoto(pagina, { caminho, credito:'Ana' }), { legenda:'Título da matéria', aviso:'' });
  assert.equal(await pagina.locator('[name=image_id]').inputValue(), '9');
  assert.equal(await pagina.locator('#inpModalImagemBoxCreditos').inputValue(), 'Ana');
});
