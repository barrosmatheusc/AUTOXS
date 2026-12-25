const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { criarSeletorFotosCms } = require('../foto-cms-adicao');
const { chromium } = require('playwright');
const { criarControleCelular } = require('../celular');
const { criarPendentes, mensagemSimples } = require('../celular-pendentes');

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
  assert.equal((await pendentes.pendentes())[0].conferindo, true, 'a lista não espera a conferência');
  let item; do { await new Promise(r => setTimeout(r, 50)); [item] = await pendentes.pendentes(); } while (item.conferindo);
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

// Duas matérias sem foto; o painel de sugestões cobre a galeria, como no site.
const paginaSemFoto = titulo => `<!doctype html><meta charset="utf-8">
  <form><input id="inp_title" value="${titulo}"><input id="inp_hat" value=""><textarea id="inp_text">Texto da economia e dos juros.</textarea>
  <input name="image_id" value=""><div class="card"><button type="button" data-type="image">Editar</button></div></form>
  <button type="button" id="mais">+</button><button type="button">+</button>
  <div role="dialog" aria-label="Imagem de Destaque" hidden><div id="system_datatable_wrapper"><div class="dataTables_filter"><input></div></div>
    <article class="dt-card-item" data-id="7"><span class="card-title-item">foto7.jpg</span><img width="80" height="60"></article>
    <div id="manual-ajuda-fotos" style="position:fixed;inset:0;z-index:9"></div></div>
  <div id="inpModalImagemBox" hidden><button class="btn-close"></button><input id="inpModalImagemBoxLegenda"><input id="inpModalImagemBoxCreditos"><input id="inpModalImagemBoxUpdateGlobal" type="checkbox"><button class="btn-success">Salvar</button></div>
  <script>const banco=document.querySelector('[role=dialog]'),m=document.querySelector('#inpModalImagemBox');
  document.querySelector('#mais').onclick=()=>banco.hidden=false;
  document.querySelector('article img').onclick=()=>{document.querySelector('[name=image_id]').value=7;banco.hidden=true;};
  document.querySelector('[data-type=image]').onclick=()=>m.hidden=false;m.querySelector('.btn-close').onclick=()=>m.hidden=true;
  m.querySelector('.btn-success').onclick=async()=>{await fetch('/images/save',{method:'POST'});m.hidden=true;};</script>`;

test('o celular escolhe as fotos em sequência e o computador faz a fila sozinho', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  let liberar; const travado = new Promise(pronto => { liberar = pronto; });
  await contexto.route('http://manual.test/**', async rota => {
    const caminho = new URL(rota.request().url()).pathname;
    if (caminho === '/images/save') { await travado; return rota.fulfill({ body:'{}' }); }
    return rota.fulfill({ contentType:'text/html', body:paginaSemFoto(caminho.endsWith('1') ? 'Primeira' : 'Segunda') });
  });
  const abas = [await contexto.newPage(), await contexto.newPage()];
  await abas[0].goto('http://manual.test/news/edit/1'); await abas[1].goto('http://manual.test/news/edit/2');
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-fila-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  let atualizacoes = 0;
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => abas, origens:['http://manual.test'], atualizar:async () => { atualizacoes++; return { enviadas:0, pendentes:0 }; },
    enviar:async () => ({}), compartilhamento:{}, reiniciar:() => {}, enviarPagina:async aba => { await aba.close(); return true; },
    lerSituacao:async p => ({ temChapeu:Boolean(await p.locator('#inp_hat').inputValue()), temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }) });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const porta = new URL((await controle.ligar()).enderecos[0].url).port;
  const celular = await navegador.newPage({ viewport:{ width:390, height:800 } });
  celular.on('dialog', d => d.accept());
  await celular.goto(`http://127.0.0.1:${porta}/`);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.locator('[data-ir=pendentes]').click();
  const item = nome => celular.locator('#p-lista button').filter({ hasText:nome });
  for (const nome of ['Primeira', 'Segunda']) {
    await item(nome).click();
    await celular.locator('#fotos-grade button').click();
    await celular.locator('#p-chapeu').fill('economia');
    await celular.getByRole('button', { name:'Usar este chapéu' }).click();
    await item(nome).filter({ hasText:'⏳' }).waitFor();
  }
  // As duas foram pedidas com a primeira ainda em andamento.
  assert.equal(await item('Primeira').isDisabled(), true);
  assert.equal(await abas[1].locator('[name=image_id]').inputValue(), '');
  await celular.locator('[data-ir=atualizar]').click();
  await celular.locator('[data-pagina="1"]').click();
  await celular.waitForFunction(() => /fila/.test(document.querySelector('#aviso').textContent));
  assert.equal(atualizacoes, 0);
  await celular.locator('[data-ir=pendentes]').click();
  liberar();
  // A lista se atualiza sozinha quando a fila anda.
  for (const nome of ['Primeira', 'Segunda']) await item(nome).filter({ hasText:'Toque para revisar' }).waitFor({ timeout:15000 });
  for (const aba of abas) assert.deepEqual([await aba.locator('[name=image_id]').inputValue(), await aba.locator('#inp_hat').inputValue()], ['7', 'ECONOMIA']);
  await item('Primeira').click();
  await celular.locator('#r-enviar').click();
  // Abre a próxima sozinho; dá para voltar à lista.
  await celular.locator('#r-titulo').getByText('Segunda').waitFor({ timeout:15000 });
  await celular.locator('#p-voltar').click();
  await item('Primeira').waitFor({ state:'detached', timeout:15000 });
  assert.equal(await item('Segunda').count(), 1);
  // A segunda sai direto da lista, sem abrir o resumo.
  await celular.locator('.pendente').filter({ hasText:'Segunda' }).getByRole('button', { name:'Enviar ao site' }).click();
  await item('Segunda').waitFor({ state:'detached', timeout:15000 });
  assert.ok(abas.every(aba => aba.isClosed()));
});

test('falha na fila aparece na lista, sem texto técnico, e não trava as próximas', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const aba = await navegador.newPage();
  await aba.route('http://manual.test/**', rota => rota.fulfill({ contentType:'text/html', body:paginaSemFoto('Primeira') }));
  await aba.goto('http://manual.test/news/edit/1');
  const pendentes = criarPendentes({ abas:() => [aba], origens:['http://manual.test'], enviarPagina:async () => true,
    lerSituacao:async () => ({ temChapeu:false, temImagem:true }) });
  const [{ id }] = await pendentes.pendentes();
  await assert.rejects(pendentes.enviar({ id, direto:true, titulo:'Outra' }), /Ainda falta/);
  await pendentes.enfileirar('enviar', { id, versao:'x' });
  await pendentes.enfileirar('salvar', { id, campos:{ chapeu:'mundo' } });
  await assert.rejects(async () => pendentes.materia({ id }), /ainda está trabalhando/);
  while (pendentes.ocupada()) await new Promise(r => setTimeout(r, 50));
  assert.match((await pendentes.pendentes())[0].falha, /Ainda falta/);
  assert.equal(await aba.locator('#inp_hat').inputValue(), 'MUNDO');
  assert.doesNotMatch(mensagemSimples(new Error('locator.click: Timeout 20000ms exceeded.\nCall log:\n - waiting')), /locator|Call/);
});

test('a lista responde na hora mesmo com conferências lentas, e se corrige depois', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  await contexto.route('http://manual.test/**', rota => rota.fulfill({ contentType:'text/html', body:paginaSemFoto('Matéria ' + rota.request().url().split('/').pop()) }));
  const abas = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(async n => { const aba = await contexto.newPage(); await aba.goto('http://manual.test/news/edit/' + n); return aba; }));
  let temImagem = false;
  const pendentes = criarPendentes({ abas:() => abas, origens:['http://manual.test'], enviarPagina:async () => true,
    lerSituacao:async () => { await new Promise(r => setTimeout(r, 700)); return { temChapeu:true, temImagem }; } });
  const medir = async () => { const inicio = Date.now(); const lista = await pendentes.pendentes(); return [Date.now() - inicio, lista]; };
  const [primeira, lista] = await medir();
  assert.ok(primeira < 600, `demorou ${primeira} ms`); assert.equal(lista.length, 8);
  await new Promise(r => setTimeout(r, 2200));
  const antes = pendentes.fila();
  temImagem = true;
  const [segunda, conhecidas] = await medir();
  assert.ok(segunda < 600); assert.ok(conhecidas.every(m => m.faltaFoto === true));
  await new Promise(r => setTimeout(r, 2200));
  assert.notEqual(pendentes.fila(), antes, 'o celular é avisado da mudança');
  assert.ok((await medir())[1].every(m => m.faltaFoto === false));
});

test('enviar direto da lista só vale para a mesma matéria, completa e sem aviso', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const aba = await navegador.newPage();
  await aba.route('http://manual.test/**', rota => rota.fulfill({ contentType:'text/html', body:paginaSemFoto('Primeira') }));
  await aba.goto('http://manual.test/news/edit/1');
  let envios = 0, situacao = { temChapeu:true, temImagem:false };
  const pendentes = criarPendentes({ abas:() => [aba], origens:['http://manual.test'], lerSituacao:async () => situacao,
    enviarPagina:async () => { envios++; return true; } });
  const [{ id }] = await pendentes.pendentes();
  await assert.rejects(pendentes.enviar({ id, direto:true, titulo:'Primeira' }), /Ainda falta/);
  situacao = { temChapeu:true, temImagem:true };
  await assert.rejects(pendentes.enviar({ id, direto:true, titulo:'Outra' }), /título mudou/);
  await assert.rejects(pendentes.enviar({ id, titulo:'Primeira' }), /mudou no computador/);
  assert.equal(envios, 0);
  assert.deepEqual(await pendentes.enviar({ id, direto:true, titulo:'Primeira' }), { enviada:true });
  assert.equal(envios, 1);
});

test('nova matéria preenchida pode ser enviada ou revisada na mesma tela', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  await contexto.route('http://manual.test/**', rota => rota.fulfill({ contentType:'text/html',
    body:paginaSemFoto('Ifal abre vagas').replace('id="inp_hat" value=""', 'id="inp_hat" value="EDUCAÇÃO"').replace('name="image_id" value=""', 'name="image_id" value="7"') }));
  const aba = await contexto.newPage();
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-nova-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  let liberar, falhar = false, envios = 0;
  const fotosPedidas = [], legendas = [];
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => [aba], origens:['http://manual.test'], atualizar:async () => ({}), compartilhamento:{}, reiniciar:() => {},
    seletorFotos:criarSeletorFotosCms({ garantirLogin:async () => true, criarAba:async () => {
      const consulta = await contexto.newPage();
      await consulta.route('https://redacao.tribunaweb.com.br/**', rota => rota.fulfill({ contentType:'text/html', body:paginaSemFoto('') }));
      return consulta;
    } }),
    enviar:Object.assign(async ({ aoAbrir, fotoBanco, fotoCaminho, campos }) => {
      fotosPedidas.push([fotoBanco, fotoCaminho]); legendas.push(campos.legendaImagem || '');
      aoAbrir(aba);
      await aba.goto('http://manual.test/news/add');
      await new Promise(pronto => { liberar = pronto; });
      if (falhar) throw new Error('O site caiu.');
      return { avisos:[], foto:{ estado:'foto-e-metadados-confirmados' } };
    }, { listarCategorias:async () => ['Educação'] }),
    // O formulário continua aberto depois de enviado.
    enviarPagina:async () => { envios++; return true; },
    lerSituacao:async p => ({ temChapeu:Boolean(await p.locator('#inp_hat').inputValue()), temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }) });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const porta = new URL((await controle.ligar()).enderecos[0].url).port;
  const celular = await navegador.newPage({ viewport:{ width:390, height:800 } });
  celular.on('dialog', d => d.accept());
  await celular.goto(`http://127.0.0.1:${porta}/`);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.locator('[data-ir=materia]').click();
  const preencher = async comBanco => {
    liberar = null;
    await celular.locator('#texto').fill('EDUCAÇÃO\n\nIfal abre vagas\n\nTexto da matéria com as informações.');
    await celular.locator('#identificar').click();
    await celular.locator('#titulo').fill('Ifal abre vagas');
    if (comBanco) {
      await celular.locator('#n-banco').click();
      await celular.locator('#palavras-titulo button').first().waitFor();
      await celular.locator('#fotos-grade button').click();
      await celular.locator('#n-foto-nome').getByText('foto7.jpg').waitFor();
      await celular.locator('#n-ilustrativa').check();
    }
    await celular.locator('#preencher').click();
    while (!liberar) await new Promise(r => setTimeout(r, 50));
  };
  const pronta = celular.locator('#m-pronta'), botao = pronta.getByRole('button', { name:'Enviar ao site' });
  await preencher(true);
  assert.deepEqual(fotosPedidas, [[{ id:'7', nome:'foto7.jpg' }, undefined]]);
  // Ainda preenchendo: nem aqui nem em Pendentes dá para enviar.
  await celular.locator('[data-ir=pendentes]').click();
  await celular.locator('#p-lista').getByText('Preenchendo').waitFor();
  assert.equal(await celular.getByRole('button', { name:'Enviar ao site' }).filter({ visible:true }).count(), 0);
  await celular.locator('[data-ir=materia]').click();
  liberar();
  await botao.waitFor({ timeout:15000 });
  // Tocar na matéria abre a revisão.
  await pronta.locator('.pronta').click();
  await celular.locator('#r-enviar').waitFor();
  await celular.locator('[data-ir=materia]').click();
  await botao.click();
  await celular.getByText('Enviada ao site.').waitFor({ timeout:15000 });
  await botao.waitFor({ state:'detached', timeout:15000 });
  assert.equal(envios, 1);
  // A tela fica limpa para a próxima.
  assert.equal(await celular.locator('#texto').inputValue(), '');
  assert.equal(await celular.locator('#revisao').isVisible(), false);
  await celular.locator('[data-ir=pendentes]').click();
  await celular.getByText('Nenhuma matéria pendente.').waitFor();
  // Preenchimento que falhou no meio não vira matéria pronta.
  await celular.locator('[data-ir=materia]').click();
  falhar = true; await preencher();
  assert.deepEqual(fotosPedidas[1], [undefined, undefined], 'a foto da anterior não passa para a próxima');
  assert.deepEqual(legendas, ['Ifal abre vagas (imagem ilustrativa)', ''], 'nem a marca de ilustrativa');
  liberar();
  await celular.getByText('O site caiu.').waitFor();
  await celular.locator('[data-ir=pendentes]').click();
  await celular.locator('#p-lista').getByText('O preenchimento não terminou').waitFor({ timeout:15000 });
  assert.equal(await celular.getByRole('button', { name:'Enviar ao site' }).filter({ visible:true }).count(), 0);
  assert.equal(envios, 1);
  // Desistir: sai da tela e fecha no computador o formulário não enviado.
  await celular.locator('[data-ir=materia]').click();
  const descartar = celular.locator('#n-descartar');
  if (process.env.TELAS) { await descartar.scrollIntoViewIfNeeded(); await celular.screenshot({ path:process.env.TELAS + '/descartar.png' }); }
  await descartar.click();
  await celular.getByText('Matéria descartada.').waitFor();
  assert.equal(aba.isClosed(), true);
  assert.equal(await celular.locator('#texto').inputValue(), '');
  await descartar.waitFor({ state:'hidden' });
  await celular.locator('[data-ir=pendentes]').click();
  await celular.getByText('Nenhuma matéria pendente.').waitFor();
  assert.equal(envios, 1);
});

test('nova matéria: desistir antes de preencher limpa a tela, e a já preenchida só fecha com confirmação', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  await contexto.route('http://manual.test/**', rota => rota.fulfill({ contentType:'text/html', body:paginaSemFoto('Ifal abre vagas') }));
  const aba = await contexto.newPage();
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-descartar-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  let preenchidas = 0, liberar = null;
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => [aba], origens:['http://manual.test'], atualizar:async () => ({}), compartilhamento:{}, reiniciar:() => {},
    enviar:Object.assign(async ({ aoAbrir }) => { preenchidas++; aoAbrir(aba); await aba.goto('http://manual.test/news/add'); await new Promise(pronto => { liberar = pronto; }); return { avisos:[] }; }, { listarCategorias:async () => [] }),
    enviarPagina:async () => true, lerSituacao:async () => ({ temChapeu:true, temImagem:false }) });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const porta = new URL((await controle.ligar()).enderecos[0].url).port;
  const celular = await navegador.newPage({ viewport:{ width:390, height:800 } });
  let aceitar = true; celular.on('dialog', d => aceitar ? d.accept() : d.dismiss());
  const erros = []; celular.on('pageerror', e => erros.push(e.message));
  await celular.goto(`http://127.0.0.1:${porta}/`);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.locator('[data-ir=materia]').click();
  const descartar = celular.locator('#n-descartar');
  assert.equal(await descartar.isVisible(), false);
  const colar = async () => { await celular.locator('#texto').fill('EDUCAÇÃO\n\nIfal abre vagas\n\nTexto da matéria.'); await celular.locator('#identificar').click(); await descartar.waitFor(); };
  await colar();
  await descartar.click();
  await celular.getByText('Matéria descartada.').waitFor();
  assert.deepEqual([await celular.locator('#texto').inputValue(), await celular.locator('#revisao').isVisible(), preenchidas], ['', false, 0]);
  await colar();
  await celular.locator('#preencher').click();
  while (!liberar) await new Promise(r => setTimeout(r, 50));
  // Com o computador preenchendo, ainda não dá.
  await descartar.click();
  await celular.getByText('ainda está preenchendo').waitFor();
  liberar();
  await celular.locator('#m-pronta .pendente').waitFor({ timeout:15000 });
  aceitar = false; await descartar.click();
  assert.equal(aba.isClosed(), false);
  // Mesmo com a página do celular recarregada, a preenchida pode ser descartada.
  aceitar = true; await celular.reload();
  await celular.locator('[data-ir=materia]').click();
  await descartar.click();
  await celular.getByText('Matéria descartada.').waitFor();
  assert.equal(aba.isClosed(), true);
  await celular.locator('#m-pronta .pendente').waitFor({ state:'detached' });
  assert.deepEqual(erros, []);
});

test('envio sozinho: só sai a matéria que o celular acabou de completar', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  await contexto.route('http://manual.test/**', rota => rota.fulfill({ contentType:'text/html', body:paginaSemFoto('Matéria ' + rota.request().url().split('/').pop()) }));
  const enviadas = [], sobre = new Map(); let ligado = true;
  const abrir = async (n, estado) => { const aba = await contexto.newPage(); await aba.goto('http://manual.test/news/edit/' + n); sobre.set(aba, estado); return aba; };
  // 1: falta só o chapéu. 2: já completa. 3: assunto a conferir. 4: falta também a foto. 5: opção desligada.
  const abas = [await abrir(1, { temImagem:true }), await abrir(2, { temImagem:true, temChapeu:true }),
    await abrir(3, { temImagem:true, conferenciaCategoria:{ revisar:true, mensagem:'Confira a categoria.' } }), await abrir(4, { temImagem:false }), await abrir(5, { temImagem:true })];
  const pendentes = criarPendentes({ abas:() => abas, origens:['http://manual.test'], envioSozinho:() => ligado,
    lerSituacao:async p => ({ temChapeu:Boolean(await p.locator('#inp_hat').inputValue()), ...sobre.get(p) }),
    enviarPagina:async aba => { enviadas.push(aba.url().split('/').pop()); return true; } });
  const ids = Object.fromEntries((await pendentes.pendentes()).map(m => [m.titulo.split(' ')[1], m.id]));
  const chapeu = async n => { await pendentes.enfileirar('salvar', { id:ids[n], campos:{ chapeu:'economia' } });
    while (pendentes.ocupada()) await new Promise(r => setTimeout(r, 30)); };
  for (const n of [2, 3, 4]) await chapeu(n);
  assert.deepEqual(enviadas, []);
  await chapeu(1);
  assert.deepEqual(enviadas, ['1']);
  ligado = false; await chapeu(5);
  assert.deepEqual(enviadas, ['1']);
  assert.ok(!(await pendentes.pendentes()).some(m => m.titulo === 'Matéria 1'));
});

test('envio sozinho: foto do Claude ainda não vista espera a conferência', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const aba = await navegador.newPage();
  await aba.route('http://manual.test/**', rota => rota.fulfill({ contentType:'text/html', body:rota.request().url().endsWith('save') ? '{}' : paginaSemFoto('Primeira') }));
  await aba.goto('http://manual.test/news/edit/1');
  let envios = 0;
  const pendentes = criarPendentes({ abas:() => [aba], origens:['http://manual.test'], envioSozinho:() => true,
    escolher:async () => ({ foto:{ id:'7', nome:'foto7.jpg' }, ilustrativa:false, motivo:'combina' }),
    lerSituacao:async p => ({ temChapeu:Boolean(await p.locator('#inp_hat').inputValue()), temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }),
    enviarPagina:async () => { envios++; return true; } });
  const [{ id }] = await pendentes.pendentes();
  await pendentes.pedirClaude({ id });
  for (let i = 0; i < 300 && !await pendentes.fotoDoClaude(aba); i++) await new Promise(r => setTimeout(r, 50));
  let item; do { await new Promise(r => setTimeout(r, 50)); [item] = await pendentes.pendentes(); } while (item.andamento || item.conferindo);
  assert.equal(item.faltaFoto, false);
  await pendentes.enfileirar('salvar', { id, campos:{ chapeu:'economia' } });
  while (pendentes.ocupada()) await new Promise(r => setTimeout(r, 50));
  assert.equal(envios, 0);
});

test('envio sozinho: começa desligado e, ligado no celular, publica depois da foto e do chapéu', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  await contexto.route('http://manual.test/**', rota => rota.fulfill({ contentType:'text/html', body:rota.request().url().endsWith('save') ? '{}' : paginaSemFoto('Primeira') }));
  const aba = await contexto.newPage(); await aba.goto('http://manual.test/news/edit/1');
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-sozinho-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  let envios = 0;
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => [aba], origens:['http://manual.test'], atualizar:async () => ({}), enviar:async () => ({}), compartilhamento:{}, reiniciar:() => {},
    enviarPagina:async () => { envios++; await aba.close(); return true; }, claudeInstalado:() => false,
    lerSituacao:async p => ({ temChapeu:Boolean(await p.locator('#inp_hat').inputValue()), temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }) });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const celular = await navegador.newPage({ viewport:{ width:360, height:740 } });
  const perguntas = []; celular.on('dialog', d => { perguntas.push(d.message()); return perguntas.length === 1 ? d.dismiss() : d.accept(); });
  await celular.goto((await controle.ligar()).enderecos[0].url.replace(/\/\/[^:]+/, '//127.0.0.1'));
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.locator('[data-ir=pendentes]').click();
  const caixa = celular.locator('#envio-sozinho');
  assert.equal(await caixa.isChecked(), false);
  await caixa.click(); assert.equal(await caixa.isChecked(), false, 'recusou a pergunta');
  await caixa.click();
  while (!/"envioSozinho": true/.test(await fs.readFile(path.join(pasta, 'c.json'), 'utf8'))) await new Promise(r => setTimeout(r, 30));
  await celular.locator('#p-lista button').filter({ hasText:'Primeira' }).waitFor();
  if (process.env.FOTO_SOZINHO) await celular.screenshot({ path:process.env.FOTO_SOZINHO });
  await celular.locator('#p-lista button').filter({ hasText:'Primeira' }).click();
  await celular.locator('#fotos-grade button').click();
  await celular.locator('#p-chapeu').fill('economia');
  assert.equal(envios, 0);
  await celular.getByRole('button', { name:'Usar este chapéu' }).click();
  await celular.locator('#p-lista').filter({ hasText:'Nenhuma matéria pendente' }).waitFor({ timeout:15000 });
  assert.equal(envios, 1);
  assert.match(perguntas[0], /publicada/);
});

test('revisão: depois de enviar, abre a próxima pronta e no fim volta para a lista', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  const nomes = { 1:'Primeira', 2:'Sem chapéu', 3:'Terceira', 4:'Quarta' };
  await contexto.route('http://manual.test/**', rota => { const n = rota.request().url().split('/').pop();
    return rota.fulfill({ contentType:'text/html', body:paginaSemFoto(nomes[n]).replace('id="inp_hat" value=""', `id="inp_hat" value="${n === '2' ? '' : 'ECONOMIA'}"`).replace('name="image_id" value=""', 'name="image_id" value="7"') }); });
  const abas = [];
  for (const n of [1, 2, 3, 4]) { const aba = await contexto.newPage(); await aba.goto('http://manual.test/news/edit/' + n); abas.push(aba); }
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-proxima-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const envios = [];
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => abas, origens:['http://manual.test'], atualizar:async () => ({}), enviar:async () => ({}), compartilhamento:{}, reiniciar:() => {}, claudeInstalado:() => false,
    enviarPagina:async aba => { envios.push(aba.url().split('/').pop()); await aba.close(); return true; },
    lerSituacao:async p => ({ temChapeu:Boolean(await p.locator('#inp_hat').inputValue()), temImagem:true }) });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const porta = new URL((await controle.ligar()).enderecos[0].url).port;
  const celular = await navegador.newPage({ viewport:{ width:360, height:740 } });
  await celular.goto(`http://127.0.0.1:${porta}/`);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.locator('[data-ir=pendentes]').click();
  await celular.getByText('Prontas para enviar (3)').waitFor({ timeout:15000 });
  // Começa pela do meio: segue para a de baixo e depois volta à de cima, pulando a incompleta.
  await celular.locator('#p-lista .pronta').filter({ hasText:'Terceira' }).click();
  for (const [nome, seguinte] of [['Terceira', 'Quarta'], ['Quarta', 'Primeira']]) {
    await celular.locator('#r-titulo').getByText(nome).waitFor();
    await celular.locator('#r-enviar').click();
    await celular.locator('#r-titulo').getByText(seguinte).waitFor({ timeout:15000 });
    assert.match(await celular.locator('#p-estado').textContent(), seguinte === 'Quarta' ? /próxima de 2/ : /última/);
  }
  await celular.locator('#r-enviar').click();
  await celular.locator('#p-lista .pendente').filter({ hasText:'Sem chapéu' }).waitFor({ timeout:15000 });
  assert.match(await celular.locator('#aviso').textContent(), /Não há outra pronta/);
  for (let i = 0; i < 200 && envios.length < 3; i++) await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(envios, ['3', '4', '1']);
});

test('cada grupo de Pendentes tem a sua cor, e a foto do Claude por conferir fica separada', async t => {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-cores-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => [], atualizar:async () => ({}), enviar:async () => ({}), compartilhamento:{}, reiniciar:() => {} });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const porta = new URL((await controle.ligar()).enderecos[0].url).port;
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const celular = await navegador.newPage({ viewport:{ width:360, height:900 } });
  const claude = { ilustrativa:false, motivo:'ok' };
  await celular.route('**/api/pendentes', rota => rota.fulfill({ json:{ ok:true, avisoClaude:'', materias:[
    { id:1, titulo:'Ifal abre vagas para cursos técnicos' }, { id:2, titulo:'Chuva alaga ruas de Maceió', claude:{ ...claude, vista:false } },
    { id:3, titulo:'Juros caem pela terceira vez', claude:{ ...claude, vista:true } }, { id:4, titulo:'Feira reúne produtores', faltaFoto:true, faltaChapeu:true },
    { id:5, titulo:'Festival começa hoje', andamento:'Claude escolhendo a foto', claudeAgora:true }] } }));
  await celular.goto(`http://127.0.0.1:${porta}/`);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.locator('[data-ir=pendentes]').click();
  await celular.locator('#p-lista h2').first().waitFor();
  assert.deepEqual(await celular.locator('#p-lista h2').allTextContents(),
    ['Prontas para enviar (2)', 'Conferir a foto do Claude (1)', 'Falta completar (1)', 'Computador trabalhando (1)']);
  const cores = await celular.locator('#p-lista h2').evaluateAll(t => t.map(h => getComputedStyle(h).color));
  assert.equal(new Set(cores).size, 4);
  if (process.env.FOTO_CORES) await celular.screenshot({ path:process.env.FOTO_CORES });
});
