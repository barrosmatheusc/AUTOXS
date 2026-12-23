const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { criarPendentes } = require('../celular-pendentes');

test('o celular resolve a pendência e só envia o que mostrou no resumo', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const aba = await navegador.newPage();
  await aba.route('https://manual.test/news/edit/1', rota => rota.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8">
    <form><select id="inp_category_id"><option value="">-</option><option value="3" selected>Economia</option></select>
    <input id="inp_title" value="Juros caem"><input id="inp_hat" value=""><input id="inp_subtitle" value="Bigode"><input id="inp_author" value="Ana">
    <textarea id="inp_text">A inflação e os juros da economia.</textarea><input name="image_id" value="5"></form>` }));
  await aba.goto('https://manual.test/news/edit/1');
  const envios = [];
  const pendentes = criarPendentes({ abas:() => [aba], origens:['https://manual.test'],
    lerSituacao:async p => ({ temChapeu:Boolean(await p.locator('#inp_hat').inputValue()), temImagem:true }),
    enviarPagina:async () => { envios.push(1); return true; } });
  const [item] = await pendentes.pendentes();
  assert.equal(item.faltaChapeu, true);
  assert.equal(item.faltaFoto, false);
  const antes = await pendentes.materia({ id:item.id });
  assert.ok(antes.sugestoes.includes('ECONOMIA'));
  await assert.rejects(pendentes.enviar({ id:item.id, versao:antes.versao }), /falta/i);
  await pendentes.salvar({ id:item.id, campos:{ chapeu:'economia' } });
  const resumo = await pendentes.materia({ id:item.id });
  assert.deepEqual([resumo.chapeu, resumo.titulo, resumo.autor, resumo.categoria], ['ECONOMIA', 'Juros caem', 'Ana', 'Economia']);
  await aba.locator('#inp_title').fill('Mudou no computador');
  await assert.rejects(pendentes.enviar({ id:item.id, versao:resumo.versao }), /mudou/);
  assert.equal(envios.length, 0);
  const novo = await pendentes.materia({ id:item.id });
  assert.deepEqual(await pendentes.enviar({ id:item.id, versao:novo.versao }), { enviada:true });
  assert.equal(envios.length, 1);
});

test('o resumo mostra legenda e crédito da foto sem salvar, e a revisão corrige os dois', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const aba = await navegador.newPage();
  let salvamentos = 0;
  await aba.route('http://manual.test/images/save', rota => { salvamentos++; return rota.fulfill({ status:200, body:'{}' }); });
  // Como no Bootstrap: fechar durante a animação de abertura não tem efeito.
  await aba.route('http://manual.test/news/edit/1', rota => rota.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8">
    <form><input id="inp_title" value="Juros caem"><input id="inp_hat" value="ECONOMIA"><textarea id="inp_text">Texto.</textarea>
    <input name="image_id" value="5"><div class="card"><button type="button" data-type="image">Editar</button><button type="button" class="btn-delete-box">Deletar</button></div></form>
    <div id="inpModalImagemBox" hidden><button class="btn-close"></button><input id="inpModalImagemBoxLegenda"><input id="inpModalImagemBoxCreditos">
    <input id="inpModalImagemBoxUpdateGlobal" type="checkbox"><button class="btn btn-secondary" data-bs-dismiss="modal">Cancelar</button><button class="btn-success">Salvar</button></div>
    <script>const m=document.querySelector('#inpModalImagemBox'),l=m.querySelector('#inpModalImagemBoxLegenda'),c=m.querySelector('#inpModalImagemBoxCreditos');
    const foto=window.foto={legenda:'Sede do Banco Central',credito:'Ana/Agência'};let pronta=false;
    document.querySelector('[data-type=image]').onclick=()=>{m.hidden=false;pronta=false;l.value=c.value='';setTimeout(()=>{l.value||=foto.legenda;c.value||=foto.credito;},150);setTimeout(()=>pronta=true,1200);};
    for(const b of m.querySelectorAll('.btn-close,[data-bs-dismiss]'))b.onclick=()=>{if(pronta)m.hidden=true;};
    m.querySelector('.btn-success').onclick=async()=>{await fetch('/images/save',{method:'POST'});foto.legenda=l.value;foto.credito=c.value;m.hidden=true;};
    document.querySelector('.btn-delete-box').onclick=()=>window.apagou=true;</script>` }));
  await aba.goto('http://manual.test/news/edit/1');
  let envios = 0;
  const pendentes = criarPendentes({ abas:() => [aba], origens:['http://manual.test'],
    lerSituacao:async () => ({ temChapeu:true, temImagem:true }), enviarPagina:async () => { envios++; return true; } });
  const [{ id }] = await pendentes.pendentes();
  const antes = await pendentes.materia({ id });
  assert.deepEqual(antes.dadosFoto, { legenda:'Sede do Banco Central', credito:'Ana/Agência' });
  assert.equal(await aba.locator('#inpModalImagemBox').isVisible(), false);
  assert.equal(salvamentos, 0, 'ler não salva');
  // O crédito muda depois do resumo: não envia o que não foi conferido.
  await aba.evaluate(() => { window.foto.credito = 'Outro'; });
  await assert.rejects(pendentes.enviar({ id, versao:antes.versao }), /mudou/);
  assert.equal(envios, 0);
  assert.deepEqual(await pendentes.salvar({ id, campos:{ credito:'Beto/Assessoria' } }), {});
  assert.equal(salvamentos, 1);
  const depois = await pendentes.materia({ id });
  assert.deepEqual(depois.dadosFoto, { legenda:'Sede do Banco Central', credito:'Beto/Assessoria' });
  assert.match((await pendentes.salvar({ id, campos:{ legenda:'' } })).aviso, /em branco/);
  assert.equal(salvamentos, 1);
  assert.deepEqual(await pendentes.enviar({ id, versao:depois.versao }), { enviada:true });
  assert.equal(await aba.evaluate(() => Boolean(window.apagou)), false);
});
