const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { criarControleCelular, enderecosDaRede, hostPermitido, guardarFoto } = require('../celular');
const { esperarListagemEstavel } = require('../espera-listagem');
const { montarTextoCompartilhamento } = require('../compartilhar-materias');
const { chromium } = require('playwright');

const SENHA = 'senha-de-teste-123';

async function montar(t, extras = {}) {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-cel-'));
  const chamadas = [];
  const controle = criarControleCelular({
    arquivo:path.join(pasta, 'celular.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    atualizar:async (progresso, pagina, modo) => { chamadas.push(['atualizar', pagina, modo]); return { enviadas:1, pendentes:2 }; },
    enviar:Object.assign(async entrada => { chamadas.push(['enviar', entrada]); return { avisos:[] }; },
      { listarCategorias:async () => ['Esportes'] }),
    compartilhamento:{ consultarCandidatos:async () => [], consultarMateria:async () => ({ ok:true, texto:'x' }) },
    reiniciar:() => chamadas.push(['reiniciar']), ...extras });
  t.after(async () => { await controle.encerrar(); await fs.rm(pasta, { recursive:true, force:true }); });
  await controle.definirAcesso({ usuario:'redacao', senha:SENHA });
  return { controle, chamadas, pasta };
}


function pedir(porta, caminho, corpo, cabecalhos = {}) {
  return new Promise((resolver, rejeitar) => {
    const req = http.request({ host:'127.0.0.1', port:porta, path:caminho, method:'POST',
      headers:{ 'Content-Type':'application/json', ...cabecalhos } }, res => {
      let texto = '';
      res.on('data', d => { texto += d; });
      res.on('end', () => resolver({ status:res.statusCode, ...JSON.parse(texto) }));
    });
    req.on('error', rejeitar);
    req.end(JSON.stringify(corpo || {}));
  });
}

const redeFalsa = () => [{ ip:'127.0.0.1', tailscale:true }];

async function ligado(t, extras) {
  const m = await montar(t, { redes:redeFalsa, ...extras });
  const porta = Number(new URL((await m.controle.ligar()).enderecos[0].url).port);
  return { ...m, porta };
}
const login = (porta, senha = SENHA, cabecalhos) =>
  pedir(porta, '/api/entrar', { usuario:'Redacao', senha }, cabecalhos);

test('login libera a sessão, e sem ela nada é executado', async t => {
  const { porta, chamadas, pasta } = await ligado(t);
  assert.equal((await pedir(porta, '/api/atualizar', { pagina:1 })).status, 401);
  assert.equal((await login(porta, 'errada-errada')).status, 401);
  assert.equal(chamadas.length, 0);
  const auth = { 'X-AutoXS':(await login(porta)).token };
  assert.equal((await pedir(porta, '/api/atualizar', { pagina:1 }, auth)).ok, true);
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(chamadas[0], ['atualizar', 1, 'discreto']);
  assert.match((await pedir(porta, '/api/estado', {}, auth)).tarefas.atualizar.resultado, /1 enviadas/);
  assert.equal((await pedir(porta, '/api/estado', {}, { ...auth, Host:'site-malicioso.com' })).status, 403);
  const gravado = await fs.readFile(path.join(pasta, 'celular.json'), 'utf8');
  assert.ok(!gravado.includes(SENHA) && !gravado.includes(auth['X-AutoXS']));
});

test('cinco senhas erradas bloqueiam só quem errou', async t => {
  const { porta } = await ligado(t);
  const de = ip => ({ 'X-Forwarded-For':ip });
  for (let i = 0; i < 5; i++) await login(porta, 'errada-errada', de('203.0.113.9'));
  assert.equal((await login(porta, SENHA, de('203.0.113.9'))).status, 429);
  assert.equal((await login(porta, SENHA, de('198.51.100.2'))).status, 200);
});

test('trocar a senha ou desligar derruba as sessões', async t => {
  const { controle, porta } = await ligado(t);
  const auth = { 'X-AutoXS':(await login(porta)).token };
  await controle.definirAcesso({ usuario:'redacao', senha:'outra-senha-456' });
  assert.equal((await pedir(porta, '/api/estado', {}, auth)).status, 401);
});

test('não liga sem usuário e senha, e exige senha longa', async t => {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-cel-'));
  t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', soTailscale:false });
  await assert.rejects(controle.ligar(), /usuário e a senha/);
  await assert.rejects(controle.definirAcesso({ usuario:'redacao', senha:'curta' }), /10 caracteres/);
});

test('no modo nuvem não liga sem o Tailscale', async t => {
  const { controle } = await montar(t, { soTailscale:true, redes:() => [{ ip:'203.0.113.5', tailscale:false }] });
  await assert.rejects(controle.ligar(), /Tailscale/);
});

test('escolhe endereços alcançáveis e recusa nomes de fora', () => {
  const rede = enderecosDaRede({
    'Tailscale':[{ family:'IPv4', address:'100.90.1.2' }],
    'Wi-Fi':[{ family:'IPv4', address:'192.168.0.9' }],
    'vEthernet (WSL)':[{ family:'IPv4', address:'172.20.0.1' }] });
  assert.deepEqual(rede.map(r => r.ip), ['192.168.0.9', '100.90.1.2']);
  assert.equal(hostPermitido('192.168.0.9:8765'), true);
  assert.equal(hostPermitido('exemplo.com'), false);
  assert.equal(hostPermitido('meu-pc.rede.ts.net'), true);
});

test('recusa arquivo que não é imagem', async () => {
  await assert.rejects(guardarFoto({ nome:'a.jpg', base64:Buffer.from('texto qualquer aqui').toString('base64') }, os.tmpdir()), /JPG/);
});

test('a espera da listagem termina quando a página para de mudar', async () => {
  let leituras = 0;
  await esperarListagemEstavel({ evaluate:async () => { leituras++; return leituras < 3 ? String(leituras) : 'pronta'; },
    waitForTimeout:async () => {} });
  assert.equal(leituras, 7);
});

test('o texto para compartilhar leva o chapéu que aparece na lista do site', async t => {
  const materia = { url:'https://www.tribunadosertao.com.br/x/2026/12/23/1-a', titulo:'Título', chapeu:'POLÍTICA' };
  const { porta } = await ligado(t, { compartilhamento:{ consultarCandidatos:async () => [materia],
    consultarMateria:async m => ({ ok:true, texto:montarTextoCompartilhamento(m) }) } });
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage();
  await pagina.addInitScript(() => { navigator.clipboard.writeText = async texto => { window.copiado = texto; }; });
  await pagina.goto(`http://127.0.0.1:${porta}/`);
  await pagina.locator('#usuario').fill('redacao'); await pagina.locator('#senha').fill(SENHA); await pagina.keyboard.press('Enter');
  await pagina.locator('[data-ir=links]').click();
  await pagina.locator('#carregar-links').click();
  await pagina.locator('#links button').click();
  await pagina.getByRole('button', { name:'Copiar' }).click();
  await pagina.waitForFunction(() => window.copiado);
  assert.equal(await pagina.evaluate(() => window.copiado), `*POLÍTICA*\n\n*Título*\n\n${materia.url}`);
});

test('link colado vira o texto pronto, com o chapéu achado na lista do site', async t => {
  const url = 'https://www.tribunadosertao.com.br/x/2026/12/23/1-a', titulo = 'Título comprido da matéria';
  let candidatos = [{ url, titulo, chapeu:'POLÍTICA' }];
  const { porta } = await ligado(t, { compartilhamento:{
    consultarMateria:async () => ({ ok:true, dados:{ titulo, chapeu:'', subtitulo:'Bigode' } }),
    consultarPaginas:async () => ({ candidatos, paginasVisitadas:1 }) } });
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage({ viewport:{ width:390, height:800 } });
  await pagina.goto(`http://127.0.0.1:${porta}/`);
  await pagina.locator('#usuario').fill('redacao'); await pagina.locator('#senha').fill(SENHA); await pagina.keyboard.press('Enter');
  await pagina.locator('[data-ir=links]').click();
  const preparar = async link => {
    await pagina.locator('#link').fill(link); await pagina.locator('#link-form button').click();
    await pagina.waitForFunction(() => !document.querySelector('#link-form button').disabled);
  };
  await preparar(`manda essa: ${url}?utm_source=x`);
  assert.equal(await pagina.locator('.texto-pronto').textContent(), `*POLÍTICA*\n\n*${titulo}*\n\n*_Bigode_*\n\n${url}`);
  candidatos = [];
  await preparar(url.replace('https://', ''));
  assert.match(await pagina.locator('#aviso').textContent(), /sem ele/);
  assert.equal(await pagina.locator('.texto-pronto').count(), 1);
  await preparar('https://outrosite.com/a');
  assert.match(await pagina.locator('#aviso').textContent(), /Somente links/);
  assert.equal(await pagina.locator('.texto-pronto').count(), 0);
});

test('página 2 sem matérias explica o motivo em vez de mostrar zero enviadas', async t => {
  const { porta } = await ligado(t, { atualizar:async () => ({ enviadas:0, pendentes:0, aviso:'A página 2 não tem matéria para atualizar.' }) });
  const auth = { 'X-AutoXS':(await login(porta)).token };
  await pedir(porta, '/api/atualizar', { pagina:2 }, auth);
  await new Promise(r => setTimeout(r, 20));
  assert.equal((await pedir(porta, '/api/estado', {}, auth)).tarefas.atualizar.resultado, 'A página 2 não tem matéria para atualizar.');
});

test('a busca de fotos é montada tocando nas palavras, sem digitar', async t => {
  const { porta } = await ligado(t);
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage({ viewport:{ width:390, height:800 } });
  const buscas = []; let liberar; const travada = new Promise(r => { liberar = r; });
  const responder = (acao, corpo) => pagina.route('**/api/' + acao, async rota => rota.fulfill({ json:{ ok:true, ...await corpo(rota.request().postDataJSON()) } }));
  await responder('pendentes', () => ({ materias:[{ id:1, titulo:'Morte após abordagem da GCM', faltaFoto:true }] }));
  await responder('materia', () => ({ titulo:'Morte após abordagem da GCM', bigode:'Carlos da Silva, de 38 anos, passou mal.', faltaFoto:true }));
  await responder('fotos', async ({ termo, inicio }) => {
    buscas.push([termo, inicio]);
    if (buscas.length === 1) await travada;
    return { termo:termo ?? 'Morte', fotos:[{ id:'7', nome:'foto', imagem:'' }], total:5 };
  });
  await pagina.goto(`http://127.0.0.1:${porta}/`);
  await pagina.locator('#usuario').fill('redacao'); await pagina.locator('#senha').fill(SENHA); await pagina.keyboard.press('Enter');
  await pagina.locator('[data-ir=pendentes]').click();
  await pagina.locator('#p-lista button').click();
  const palavra = texto => pagina.locator('.palavras').getByRole('button', { name:texto, exact:true });
  // A primeira busca ainda está carregando: dá para montar e pedir a próxima.
  await palavra('GCM').click(); await palavra('Silva').click(); await palavra('38').click(); await palavra('38').click();
  assert.equal(await pagina.locator('#fotos-termo').inputValue(), 'GCM Silva');
  await pagina.getByRole('button', { name:'Pesquisar' }).click();
  liberar();
  await pagina.waitForFunction(() => /Toque na foto/.test(document.querySelector('#p-estado').textContent) && !document.querySelector('#fotos-mais').hidden);
  while (buscas.length < 2) await new Promise(r => setTimeout(r, 20));
  await pagina.locator('#fotos-grade button').waitFor();
  assert.deepEqual(buscas, [[undefined, 0], ['GCM Silva', 0]]);
  assert.equal(await pagina.locator('#fotos-termo').inputValue(), 'GCM Silva');
  assert.equal(await palavra('GCM').getAttribute('aria-pressed'), 'true');
  assert.match(await pagina.locator('#palavras-bigode').textContent(), /^Carlos da Silva, de 38 anos, passou mal\.$/);
  // Mudar a seleção não troca o assunto de "Mais fotos".
  await palavra('Morte').click();
  await pagina.waitForFunction(() => !trabalhando);
  await pagina.locator('#fotos-mais').click();
  while (buscas.length < 3) await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(buscas[2], ['GCM Silva', 1]);
  await pagina.locator('#palavras-limpar').click();
  assert.equal(await pagina.locator('#fotos-termo').inputValue(), '');
});
