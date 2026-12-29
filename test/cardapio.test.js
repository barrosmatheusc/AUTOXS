const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { criarCardapio, interpretarComando, SITES } = require('../cardapio');
const { criarControleCelular } = require('../celular');

let browser;
before(async () => { browser = await chromium.launch({ channel:'msedge', headless:true }); });
after(async () => { await browser?.close(); });

test('entende os comandos da redação', () => {
  const casos = [
    ['trocar a manchete pelo slide 1 no sertão', { site:'sertao', de:'manchete', para:'slide 1' }],
    ['Troca o destaque 4 com o destaque onze', { site:'sertao', de:'destaque 4', para:'destaque 11' }],
    ['trocar o campo b1 pelo c3', { site:'agreste', de:'b1', para:'c3' }],
    ['trocar slide 1 do agreste por slide 3', { site:'agreste', de:'slide 1', para:'slide 3' }],
    ['colocar o slide 2 na manchete do Sertão.', { site:'sertao', de:'slide 2', para:'manchete' }],
    ['trocar a manchete do sertão por Lula tomará posse em 5 de janeiro', { site:'sertao', para:'manchete', titulo:'Lula tomará posse em 5 de janeiro' }],
    ['Colocar a matéria "Chuva no Sertão atinge 3 cidades" no b2 do agreste', { site:'agreste', para:'b2', titulo:'Chuva no Sertão atinge 3 cidades' }],
    ['bota Calor cai a 30,8% em Arapiraca no destaque 7', { site:'sertao', para:'destaque 7', titulo:'Calor cai a 30,8% em Arapiraca' }]
  ];
  for (const [texto, esperado] of casos) assert.deepEqual(interpretarComando(texto), esperado, texto);
  assert.throws(() => interpretarComando('trocar slide 1 pelo slide 2'), /sertão ou agreste/);
  assert.throws(() => interpretarComando('trocar a manchete pelo slide 1 no agreste'), /Não existe manchete no Agreste/);
  assert.throws(() => interpretarComando('trocar a manchete pelo b1'), /mesmo site/);
  assert.throws(() => interpretarComando('trocar slide 1 pelo slide 1 no sertão'), /são o mesmo/);
  assert.throws(() => interpretarComando('oi'), /Não entendi/);
});

// Cópia mínima do Cardápio: mesmos atributos, busca e gravação só dos campos mexidos.
async function cms({ recusar = false, ignorar = false } = {}) {
  const context = await browser.newContext();
  const partes = chave => chave === 'manchete' ? ['hat', 'title', 'subtitle'] : /^slide0/.test(chave) ? ['title'] : /^slide/.test(chave) ? ['hat', 'title', 'subtitle'] : ['hat', 'title'];
  const materias = {}, capa = {}, posts = [];
  let numero = 100;
  for (const site of Object.values(SITES)) {
    capa[site.numero] = {};
    for (const { nome, chave } of site.campos) {
      const key = 'Post-' + ++numero;
      materias[key] = { key, title:`Matéria ${numero} do ${nome}`, hat:'CHAPÉU ' + numero, subtitle:'Subtítulo ' + numero, publish_date:'29/12/2026 10:00:00' };
      capa[site.numero][chave] = { ...materias[key] };
    }
  }
  materias['Post-900'] = { key:'Post-900', title:'Matéria nova & boa', hat:'NOVO', subtitle:'Sub novo', publish_date:'29/12/2026 11:00:00', image:{ small:'https://cms.test/foto.jpg' } };
  const estado = { logado:true, logins:0, abertas:0 };
  const escapar = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  await context.route('https://cms.test/**', async rota => {
    const pedido = rota.request(), url = new URL(pedido.url());
    const html = body => rota.fulfill({ status:200, contentType:'text/html; charset=utf-8', body });
    if (url.pathname === '/login') return html('login');
    if (!estado.logado) return html('<script>location.replace("/login")</script>');
    const [, , id, acao] = url.pathname.split('/');
    if (acao === 'ajax') {
      const termo = url.searchParams.get('query').toLowerCase();
      const pagina = Number(url.searchParams.get('page')) || 1;
      const achadas = Object.values(materias).reverse().filter(m => m.title.toLowerCase().includes(termo));
      return rota.fulfill({ json:{ items:achadas.slice((pagina - 1) * 20, pagina * 20), nextPage:achadas.length > pagina * 20 ? pagina + 1 : null } });
    }
    if (acao === 'save') {
      const { blocos } = pedido.postDataJSON(); posts.push({ id, blocos });
      if (recusar) return rota.fulfill({ json:{ status:false } });
      if (!ignorar) for (const b of blocos) capa[id][b.chave] = { key:b.valor, title:b.titulo, hat:b.chapeu, subtitle:b.subtitulo };
      return rota.fulfill({ json:{ status:true } });
    }
    return html(`<div id="cardapio" data-url-ajax="/home-cards/${id}/ajax">${Object.entries(capa[id]).map(([chave, m]) =>
      `<a data-cardapio="${chave}" data-cardapio-id="${m.key}">${partes(chave).map(p => `<span data-cardapio-box="${p}">${escapar(m[p] ?? '')}</span>`).join('')}</a>`).join('')}</div>
      <div id="cardapio_lateral"><a class="salvar" style="display:none">s</a></div><script>
      document.querySelector('.salvar').onclick = () => { const texto = (b, n) => b.querySelector('[data-cardapio-box=' + n + ']')?.textContent || null;
        fetch('/home-cards/${id}/save', { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ blocos:[...document.querySelectorAll('.js-item-atualizado,.js-item-editado')].map(b => ({
          chave:b.getAttribute('data-cardapio'), valor:b.getAttribute('data-cardapio-id'), chapeu:texto(b, 'hat'), titulo:texto(b, 'title'), subtitulo:texto(b, 'subtitle') })) }) }); };</script>`);
  });
  const cardapio = criarCardapio({ origem:'https://cms.test', espera:5000,
    criarAba:() => { estado.abertas++; return context.newPage(); },
    garantirLogin:async aba => { if (!aba.url().includes('/login')) return true; estado.logins++; estado.logado = true; return true; } });
  return { context, cardapio, capa, materias, posts, estado };
}

test('troca a manchete pelo slide 1, completa chapéu e subtítulo, e desfaz', async () => {
  const s = await cms();
  try {
    s.capa[3].manchete.title = 'Título curto feito à mão';
    const antes = structuredClone(s.capa[3]);
    const plano = await s.cardapio.comando('trocar a manchete pelo slide 1 no sertão');
    assert.equal(s.posts.length, 0, 'ver como fica não salva');
    assert.deepEqual(plano.mudancas.map(m => [m.campo, m.antes, m.depois]), [
      ['manchete', antes.manchete.title, antes.slide01.title], ['slide 1', antes.slide01.title, antes.manchete.title]]);
    const { resultado, desfazer } = await s.cardapio.salvar(plano.plano);
    assert.match(resultado, /Sertão salva: manchete e slide 1/);
    assert.deepEqual(s.posts[0].blocos, [
      { chave:'manchete', valor:antes.slide01.key, chapeu:antes.slide01.hat, titulo:antes.slide01.title, subtitulo:antes.slide01.subtitle },
      { chave:'slide01', valor:antes.manchete.key, chapeu:null, titulo:'Título curto feito à mão', subtitulo:null }]);
    await assert.rejects(s.cardapio.salvar(plano.plano), /outra vez/);
    await s.cardapio.salvar(desfazer);
    assert.equal(s.capa[3].manchete.key, antes.manchete.key);
    assert.equal(s.capa[3].manchete.subtitle, antes.manchete.subtitle);
    assert.equal(s.context.pages().length, 0, 'não deixa aba aberta');
  } finally { await s.context.close(); }
});

test('coloca matéria nova; a que já está na capa troca de lugar; dúvida vira lista', async () => {
  const s = await cms();
  try {
    s.estado.logado = false;
    const nova = await s.cardapio.planejar({ site:'agreste', para:'b2', titulo:'matéria nova & boa' });
    assert.equal(s.estado.logins, 1);
    await s.cardapio.salvar(nova.plano);
    assert.deepEqual(s.posts.at(-1).blocos, [{ chave:'homeb02', valor:'Post-900', chapeu:'NOVO', titulo:'Matéria nova & boa', subtitulo:null }]);
    const repetida = await s.cardapio.planejar({ site:'agreste', para:'c1', titulo:'Matéria nova & boa' });
    assert.match(repetida.aviso, /já está em b2/);
    assert.equal(repetida.mudancas.length, 2);
    const duvida = await s.cardapio.comando('colocar Matéria 1 no destaque 7');
    assert.ok(duvida.opcoes.length > 1 && duvida.para === 'destaque 7');
    await assert.rejects(s.cardapio.planejar({ site:'agreste', para:'c1', titulo:'inexistente' }), /Não achei/);
  } finally { await s.context.close(); }
});

test('não salva por cima de capa que mudou e não diz que salvou sem confirmar', async () => {
  const s = await cms();
  try {
    const plano = await s.cardapio.comando('trocar b1 por b2');
    s.capa[1].homeb01 = { ...s.materias['Post-900'] };
    await assert.rejects(s.cardapio.salvar(plano.plano), /capa mudou/);
    assert.equal(s.posts.length, 0);
  } finally { await s.context.close(); }
  for (const [opcao, erro] of [[{ recusar:true }, /não confirmou/], [{ ignorar:true }, /a capa não mudou/]]) {
    const r = await cms(opcao);
    try {
      const plano = await r.cardapio.comando('trocar b1 por b2');
      await assert.rejects(r.cardapio.salvar(plano.plano), erro);
    } finally { await r.context.close(); }
  }
});

test('no celular: comando, toque em dois campos, botão nos Links e desfazer', async t => {
  const s = await cms();
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-capa-'));
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'celular.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    redes:() => [{ ip:'127.0.0.1', tailscale:true }], atualizar:async () => ({}), reiniciar() {}, cardapio:s.cardapio,
    enviar:Object.assign(async () => ({}), { listarCategorias:async () => [] }),
    compartilhamento:{ consultarCandidatos:async () => [{ url:'https://x.test/1', titulo:'Matéria nova & boa', chapeu:'NOVO' }] } });
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const endereco = (await controle.ligar()).enderecos[0].url;
  const celular = await browser.newContext({ viewport:{ width:390, height:844 }, hasTouch:true });
  t.after(async () => { await celular.close(); await controle.encerrar(); await s.context.close(); await fs.rm(pasta, { recursive:true, force:true }); });
  await celular.route('https://cms.test/**', rota => rota.fulfill({ status:200, contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="76" height="57"><rect width="76" height="57" fill="#48a"/></svg>' }));
  const tela = await celular.newPage();
  tela.on('dialog', d => d.accept());
  const erros = []; tela.on('pageerror', e => erros.push(e.message));
  const foto = nome => process.env.CAPTURAS ? tela.screenshot({ path:path.join(process.env.CAPTURAS, nome + '.png') }) : null;
  await tela.goto(endereco);
  await tela.fill('#usuario', 'redacao'); await tela.fill('#senha', 'senha-de-teste-123'); await tela.click('#entrada button');
  await tela.click('[data-ir=capa]');
  assert.equal(await tela.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const salva = async n => { for (let i = 0; i < 100 && s.posts.length < n; i++) await tela.waitForTimeout(50); assert.equal(s.posts.length, n); };

  // Colocar: últimas matérias, pesquisa pelo título e o mesmo destaque nos dois sites.
  await tela.locator('#c-lista button').first().waitFor();
  assert.equal(await tela.locator('#c-lista button').count(), 20);
  assert.match(await tela.locator('#c-lista button').first().innerText(), /Matéria nova & boa/);
  assert.equal(await tela.locator('#c-sites').isVisible(), false);
  await foto('0-ultimas');
  await tela.click('#c-mais');
  await tela.waitForFunction(() => document.querySelectorAll('#c-lista button').length > 20);
  await tela.fill('#c-titulo', 'NOVA & boa'); await tela.click('#c-pesquisa button');
  await tela.waitForFunction(() => document.querySelectorAll('#c-lista button').length === 1);
  await tela.click('#c-lista button');
  await tela.click('[data-site=agreste]'); await tela.click('[data-campo=c3]');
  await tela.locator('#c-plano').waitFor(); await tela.click('#c-salvar'); await salva(1);
  assert.equal(s.capa[1].homec03.key, 'Post-900');
  await tela.waitForFunction(() => /outro site/.test(document.querySelector('#aviso').textContent));
  await foto('0-outro-site');
  await tela.locator('#c-desfazer').waitFor();
  await tela.click('[data-site=sertao]'); await tela.click('[data-campo="destaque 5"]');
  await tela.locator('#c-plano').waitFor(); await tela.click('#c-salvar'); await salva(2);
  assert.equal(s.capa[3].mini1_02.key, 'Post-900');
  await tela.locator('#c-desfazer').waitFor(); await tela.click('#c-desfazer'); await salva(3);
  assert.notEqual(s.capa[3].mini1_02.key, 'Post-900');
  await tela.waitForFunction(() => /✅ Salvar a capa/.test(document.querySelector('#tarefas').textContent));

  await tela.click('[data-modo=trocar]');
  const manchete = s.capa[3].manchete.key, slide = s.capa[3].slide01.key;
  await tela.fill('#c-texto', 'trocar a manchete pelo slide 1 no sertão');
  await foto('1-comando');
  await tela.click('#c-comando button');
  await tela.locator('#c-plano').waitFor();
  await foto('2-como-fica');
  assert.equal(s.posts.length, 3);
  await tela.click('#c-salvar'); await salva(4);
  assert.equal(s.capa[3].manchete.key, slide);
  await tela.locator('#c-desfazer').waitFor();
  await foto('3-salva');
  await tela.click('#c-desfazer'); await salva(5);
  assert.equal(s.capa[3].manchete.key, manchete);

  await tela.click('[data-site=agreste]');
  await tela.click('[data-campo=b1]');
  await foto('4-campos');
  await tela.click('[data-campo=c2]');
  await tela.locator('#c-plano').waitFor();
  assert.deepEqual(await tela.locator('.mudanca strong').allInnerTexts(), ['b1', 'c2']);
  await tela.click('#c-cancelar');

  await tela.click('[data-ir=links]'); await tela.click('#carregar-links');
  await tela.click('text=Colocar na capa >> visible=true');
  await tela.click('[data-site=sertao]');
  await tela.click('[data-campo="destaque 7"]');
  await tela.locator('#c-plano').waitFor();
  await foto('5-materia-nova');
  await tela.click('#c-salvar'); await salva(6);
  assert.equal(s.capa[3].mini1_04.key, 'Post-900');
  assert.deepEqual(erros, []);
});
