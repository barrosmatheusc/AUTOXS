const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { legendaDoTitulo, ehIlustrativa } = require('../legenda-ilustrativa');
const { instalarBotaoLegenda } = require('../botao-legenda');
const { criarControleCelular } = require('../celular');

let navegador;
before(async () => { navegador = await chromium.launch({ channel:'msedge', headless:true }); });
after(async () => { await navegador?.close(); });

test('a marca entra uma vez só no fim da legenda', () => {
  assert.equal(legendaDoTitulo('Título', true), 'Título (imagem ilustrativa)');
  assert.equal(legendaDoTitulo('Título (Imagem Ilustrativa)', true), 'Título (Imagem Ilustrativa)');
  assert.equal(legendaDoTitulo('Título', false), 'Título');
  assert.equal(ehIlustrativa('A imagem ilustrativa do livro'), false);
});

test('no computador, o botão troca a legenda pelo título com a marca, sem virar padrão da foto', async t => {
  const contexto = await navegador.newContext({ viewport:{ width:1366, height:700 } }); t.after(() => contexto.close());
  const salvos = [];
  await contexto.route('https://redacao.tribunaweb.com.br/**', rota => {
    if (new URL(rota.request().url()).pathname !== '/images/save') return rota.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8">
      <form style="padding:20px" onsubmit="window.enviou=true;return false"><input id="inp_title" value="Ifal abre vagas"><div style="margin-top:30px">Imagem Destaque</div></form>
      <button type="button">+</button><div class="card" style="width:240px;height:100px"><img alt=""><button type="button" id="editar">Editar</button></div><button type="button">+</button>
      <div class="modal" hidden><label>Legenda<input id="l"></label><label><input type="checkbox" id="p" checked>Tornar legenda e créditos padrão da imagem</label><button type="button" id="s">Salvar</button></div>
      <script>const m=document.querySelector('.modal');document.querySelector('#editar').onclick=()=>{m.hidden=false;const l=document.querySelector('#l');l.value='';setTimeout(()=>{l.value=window.legenda;},300);};window.legenda='Fachada do Ifal';
      document.querySelector('#s').onclick=async()=>{await fetch('/images/save',{method:'POST',body:JSON.stringify([document.querySelector('#l').value,document.querySelector('#p').checked])});m.hidden=true;};</script>` });
    salvos.push(JSON.parse(rota.request().postData()));
    return rota.fulfill({ body:'{}' });
  });
  const aba = await contexto.newPage();
  await aba.goto('https://redacao.tribunaweb.com.br/news/edit/1');
  await instalarBotaoLegenda(aba);
  await aba.getByRole('button', { name:'Imagem ilustrativa' }).click();
  await aba.getByText('Legenda: Ifal abre vagas (imagem ilustrativa)').waitFor();
  // Título corrigido depois, e foto sem legenda.
  await aba.evaluate(() => { window.legenda = ''; document.querySelector('#inp_title').value = 'Ifal abre 200 vagas'; });
  await aba.getByRole('button', { name:'Imagem ilustrativa' }).click();
  await aba.getByText('Legenda: Ifal abre 200 vagas (imagem ilustrativa)').waitFor();
  assert.deepEqual(salvos, [['Ifal abre vagas (imagem ilustrativa)', false], ['Ifal abre 200 vagas (imagem ilustrativa)', false]]);
  if (process.env.FOTO_BOTAO) await aba.screenshot({ path:process.env.FOTO_BOTAO });
  assert.equal(await aba.evaluate(() => Boolean(window.enviou)), false);
});

test('no celular, a caixa marca a foto, segue o título novo e pode ser tirada na revisão', async t => {
  const contexto = await navegador.newContext(); t.after(() => contexto.close());
  await contexto.route('http://localhost:9/**', rota => rota.request().url().endsWith('/images/save') ? rota.fulfill({ body:'{}' }) : rota.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8">
    <form><input id="inp_title" value="Juros caem"><input id="inp_hat" value="ECONOMIA"><textarea id="inp_text">Texto.</textarea>
    <input name="image_id" value=""><div class="card"><button type="button" data-type="image">Editar</button></div></form>
    <button type="button" id="mais">+</button><button type="button">+</button>
    <div role="dialog" aria-label="Imagem de Destaque" hidden><div id="system_datatable_wrapper"><div class="dataTables_filter"><input></div></div>
      <article class="dt-card-item" data-id="7"><span class="card-title-item">foto7.jpg</span><img width="80" height="60"></article></div>
    <div id="inpModalImagemBox" hidden><button class="btn-close"></button><input id="inpModalImagemBoxLegenda"><input id="inpModalImagemBoxCreditos" value="Ana"><input id="inpModalImagemBoxUpdateGlobal" type="checkbox"><button class="btn-success">Salvar</button></div>
    <script>const banco=document.querySelector('[role=dialog]'),m=document.querySelector('#inpModalImagemBox');
    document.querySelector('#mais').onclick=()=>banco.hidden=false;
    document.querySelector('article img').onclick=()=>{document.querySelector('[name=image_id]').value=7;banco.hidden=true;};
    document.querySelector('[data-type=image]').onclick=()=>m.hidden=false;m.querySelector('.btn-close').onclick=()=>m.hidden=true;
    m.querySelector('.btn-success').onclick=async()=>{await fetch('/images/save',{method:'POST'});m.hidden=true;};</script>` }));
  const aba = await contexto.newPage(); await aba.goto('http://localhost:9/news/edit/1');
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-ilustrativa-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => [aba], origens:['http://localhost:9'], atualizar:async () => ({}), enviar:async () => ({}), compartilhamento:{}, reiniciar:() => {},
    lerSituacao:async p => ({ temChapeu:true, temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }) });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const porta = new URL((await controle.ligar()).enderecos[0].url).port;
  const celular = await navegador.newPage({ viewport:{ width:360, height:740 } }); t.after(() => celular.close());
  await celular.goto(`http://127.0.0.1:${porta}/`);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.locator('[data-ir=pendentes]').click();
  const item = celular.locator('#p-lista button').filter({ hasText:'Juros caem' }).first();
  await item.click();
  await celular.locator('#fotos-grade button').waitFor();
  await celular.locator('#fotos-ilustrativa').check();
  if (process.env.FOTO_CEL) await celular.screenshot({ path:process.env.FOTO_CEL });
  await celular.locator('#fotos-grade button').click();
  await item.filter({ hasText:'Toque para revisar' }).waitFor({ timeout:15000 });
  const legenda = aba.locator('#inpModalImagemBoxLegenda');
  assert.equal(await legenda.inputValue(), 'Juros caem (imagem ilustrativa)');
  await item.click();
  await celular.locator('#r-revisar').click();
  assert.equal(await celular.locator('#e-ilustrativa').isChecked(), true);
  await celular.locator('#e-titulo').fill('Juros caem de novo');
  await celular.getByRole('button', { name:'Salvar alterações' }).click();
  await celular.locator('#r-dados-foto').getByText('Juros caem de novo (imagem ilustrativa)').waitFor({ timeout:15000 });
  await celular.locator('#r-revisar').click();
  await celular.locator('#e-ilustrativa').uncheck();
  assert.equal(await celular.locator('#e-legenda').inputValue(), 'Juros caem de novo');
  await celular.locator('#e-legenda').fill('Notas de real');
  await celular.locator('#e-ilustrativa').check();
  assert.equal(await celular.locator('#e-legenda').inputValue(), 'Juros caem de novo (imagem ilustrativa)');
  await celular.locator('#e-ilustrativa').uncheck();
  await celular.getByRole('button', { name:'Salvar alterações' }).click();
  await celular.waitForFunction(() => !document.querySelector('[data-passo=resumo]').hidden && !/ilustrativa/.test(document.querySelector('#r-dados-foto').textContent), null, { timeout:15000 });
  assert.equal(await legenda.inputValue(), 'Juros caem de novo');
});
