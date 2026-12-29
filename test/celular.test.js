const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { criarControleCelular, enderecosDaRede, hostPermitido, guardarFoto } = require('../celular');
const { esperarListagemEstavel } = require('../espera-listagem');
const { montarTextoCompartilhamento } = require('../compartilhar-materias');
const { criarPastasVideos } = require('../pastas-videos');
const { criarPreferenciasAutoXS } = require('../preferencias-autoxs');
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
  await pagina.locator('#links').getByRole('button', { name:'Preparar texto' }).click();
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

const REEL = 'https://www.instagram.com/reel/ABC_123/';
const conferirAte = async (condicao, limite = 5000) => {
  for (const fim = Date.now() + limite; Date.now() < fim; await new Promise(r => setTimeout(r, 20))) { const valor = await condicao(); if (valor) return valor; }
  throw new Error('Tempo esgotado.');
};
function baixarArquivo(porta, caminho, cabecalhos = {}) {
  return new Promise((resolver, rejeitar) => http.get({ host:'127.0.0.1', port:porta, path:caminho, headers:cabecalhos }, res => {
    const partes = []; res.on('data', d => partes.push(d));
    res.on('end', () => resolver({ status:res.statusCode, cabecalhos:res.headers, corpo:Buffer.concat(partes) }));
  }).on('error', rejeitar));
}
async function comVideo(t, processador) {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-video-'));
  t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const caminho = path.join(pasta, 'Instagram_ABC_123.mp4');
  await fs.writeFile(caminho, Buffer.alloc(200000, 7));
  const pronto = { caminho, arquivo:'Instagram_ABC_123.mp4', transcricao:'Olá, João.', erroTranscricao:null };
  const m = await ligado(t, { criarVideos:async informar => processador({ informar, pronto }) });
  return { ...m, caminho, pronto };
}

test('vídeo: baixa pelo celular e o arquivo só sai com endereço sorteado', async t => {
  const links = [];
  const { controle, porta, caminho } = await comVideo(t, ({ informar, pronto }) => ({
    iniciar:async url => { links.push(url); informar('⏳ Baixando vídeo...'); return pronto; }, cancelar:() => false }));
  assert.equal((await pedir(porta, '/api/baixarVideo', { link:REEL })).status, 401);
  const auth = { 'X-AutoXS':(await login(porta)).token };
  const api = (acao, corpo) => pedir(porta, '/api/' + acao, corpo, auth);
  assert.match((await api('baixarVideo', { link:'https://example.com/v' })).mensagem, /Instagram/);
  assert.match((await api('enderecoVideo')).mensagem, /outra vez/);
  assert.equal((await api('baixarVideo', { link:`olha: ${REEL}?igsh=abc` })).ok, true);
  await conferirAte(async () => (await api('estado')).tarefas.video.videoId);
  assert.deepEqual(links, [REEL]);
  const texto = await api('video');
  assert.equal(texto.transcricao, 'Olá, João.');
  assert.ok(!JSON.stringify([texto, (await api('estado')).tarefas.video]).includes(path.dirname(caminho)));
  const { endereco } = await api('enderecoVideo');
  const arquivo = await baixarArquivo(porta, endereco);
  assert.equal(arquivo.status, 200);
  assert.equal(arquivo.corpo.length, 200000);
  assert.match(arquivo.cabecalhos['content-disposition'], /^attachment; filename="Instagram_ABC_123\.mp4"$/);
  assert.equal((await baixarArquivo(porta, endereco, { Host:'site-malicioso.com' })).status, 403);
  assert.equal((await baixarArquivo(porta, '/video/' + '0'.repeat(64))).status, 404);
  assert.equal((await baixarArquivo(porta, '/video/../celular.json')).status, 404);
  await controle.definirAcesso({ usuario:'redacao', senha:'outra-senha-456' });
  assert.equal((await baixarArquivo(porta, endereco)).status, 404);
});

test('vídeo: cancela, avisa quando falta instalar e não aceita dois ao mesmo tempo', async t => {
  let falhar;
  const { porta } = await comVideo(t, () => ({ iniciar:() => new Promise((_, rejeitar) => { falhar = rejeitar; }),
    cancelar:() => { falhar(new Error('Processamento cancelado.')); return true; } }));
  const auth = { 'X-AutoXS':(await login(porta)).token };
  const api = (acao, corpo) => pedir(porta, '/api/' + acao, corpo, auth);
  const fim = () => conferirAte(async () => { const { video } = (await api('estado')).tarefas; return !video.ocupada && video; });
  await api('baixarVideo', { link:REEL });
  assert.match((await api('baixarVideo', { link:REEL })).mensagem, /em andamento/);
  assert.equal((await api('cancelarVideo')).ok, true);
  assert.equal((await fim()).resultado, 'Processamento cancelado.');
  assert.match((await api('cancelarVideo')).mensagem, /Nenhum vídeo/);
  await api('baixarVideo', { link:REEL });
  falhar(new Error('python.exe: No module named yt_dlp'));
  assert.match((await fim()).resultado, /INSTALAR DOWNLOAD E TRANSCRICAO/);
});

test('vídeo: a tela do celular mostra o texto, salva o arquivo e tenta a transcrição de novo', async t => {
  let vezes = 0;
  const { porta } = await comVideo(t, ({ pronto }) => ({ cancelar:() => false,
    iniciar:async () => ({ ...pronto, transcricao:'', erroTranscricao:'Modelo indisponível.' }),
    tentarTranscricao:async () => { if (!vezes++) throw new Error('Modelo indisponível.'); return { transcricao:'Olá, João.' }; } }));
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage({ viewport:{ width:360, height:740 }, acceptDownloads:true });
  await pagina.goto(`http://127.0.0.1:${porta}/`);
  await pagina.locator('#usuario').fill('redacao'); await pagina.locator('#senha').fill(SENHA); await pagina.keyboard.press('Enter');
  await pagina.locator('[data-ir=video]').click();
  await pagina.locator('#v-link').fill(REEL);
  await pagina.locator('#v-baixar').click();
  await pagina.locator('#v-repetir').click();
  await conferirAte(() => vezes === 1);
  await pagina.locator('#v-repetir').click();
  await pagina.locator('#v-transcricao').waitFor();
  assert.equal(await pagina.locator('#v-transcricao').inputValue(), 'Olá, João.');
  assert.equal(await pagina.locator('#v-repetir').isVisible(), false);
  // A consulta que se repete a cada 2 segundos não apaga a correção.
  await pagina.locator('#v-transcricao').fill('Texto corrigido.');
  await pagina.evaluate(() => acompanhar());
  assert.equal(await pagina.locator('#v-transcricao').inputValue(), 'Texto corrigido.');
  const salvar = async botao => { const espera = pagina.waitForEvent('download'); await pagina.locator(botao).click(); return espera; };
  const video = await salvar('#v-salvar');
  assert.equal(video.suggestedFilename(), 'Instagram_ABC_123.mp4');
  assert.equal((await fs.stat(await video.path())).size, 200000);
  assert.equal(await fs.readFile(await (await salvar('#v-txt')).path(), 'utf8'), 'Texto corrigido.');
  assert.ok(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll('nav button')].every(b => b.scrollWidth <= b.clientWidth + 1)), 'a tela cabe no celular');
  if (process.env.FOTO_TELA) await pagina.screenshot({ path:process.env.FOTO_TELA });
});

test('vídeo: a pasta do computador é trocada pelo celular e fica nas preferências', async t => {
  const casa = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-pastas-'));
  t.after(() => fs.rm(casa, { recursive:true, force:true }));
  const downloads = path.join(casa, 'Downloads');
  await fs.mkdir(path.join(downloads, 'Reels'), { recursive:true });
  await fs.mkdir(path.join(downloads, '.oculta'));
  await fs.writeFile(path.join(downloads, 'documento.txt'), 'x');
  const preferencias = criarPreferenciasAutoXS({ arquivo:path.join(casa, 'preferencias.json') });
  await preferencias.salvar({ tema:'claro', pastaFotos:casa });
  const { porta } = await ligado(t, { pastasVideos:criarPastasVideos({ preferencias, casa, downloads:async () => downloads }) });
  assert.equal((await pedir(porta, '/api/abrirPastas', {})).status, 401);
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage({ viewport:{ width:360, height:740 } });
  await pagina.goto(`http://127.0.0.1:${porta}/`);
  await pagina.locator('#usuario').fill('redacao'); await pagina.locator('#senha').fill(SENHA); await pagina.keyboard.press('Enter');
  await pagina.locator('[data-ir=video]').click();
  await pagina.waitForFunction(pasta => document.querySelector('#v-pasta').textContent === pasta, downloads);
  await pagina.locator('#v-trocar').click();
  await pagina.locator('#v-lista').getByText('Downloads').click();
  await pagina.waitForFunction(pasta => document.querySelector('#v-caminho').textContent === pasta, downloads);
  assert.deepEqual(await pagina.locator('#v-lista button').allTextContents(), ['📁 Reels']);
  if (process.env.FOTO_PASTAS) await pagina.screenshot({ path:process.env.FOTO_PASTAS });
  pagina.once('dialog', dialogo => dialogo.accept('Vídeos do site'));
  await pagina.locator('#v-nova').click();
  const nova = path.join(downloads, 'Vídeos do site');
  await pagina.waitForFunction(pasta => document.querySelector('#v-caminho').textContent === pasta, nova);
  await pagina.locator('#v-usar').click();
  await pagina.waitForFunction(pasta => document.querySelector('#v-pasta').textContent === pasta, nova);
  assert.deepEqual([(await preferencias.ler()).pastaVideos, (await preferencias.ler()).tema], [nova, 'claro']);
  assert.deepEqual(await fs.readdir(nova), []);
  const auth = { 'X-AutoXS':(await login(porta)).token };
  for (const caminho of ['relativa', path.join(casa, 'nao-existe')])
    assert.equal((await pedir(porta, '/api/salvarPastaVideos', { caminho }, auth)).ok, false);
  assert.match((await pedir(porta, '/api/criarPastaVideos', { dentro:downloads, nome:'../fora' }, auth)).mensagem, /nome de pasta/);
  assert.equal((await preferencias.ler()).pastaVideos, nova);
});

test('vídeo: endereço de rede não é aceito como pasta', async () => {
  const pastas = criarPastasVideos({ windows:true, preferencias:{} });
  await assert.rejects(pastas.listar('\\\\servidor\\pasta'), /pasta da lista/);
  await assert.rejects(pastas.listar('//servidor/pasta'), /pasta da lista/);
});

test('reiniciar: o celular espera o AutoXS voltar e recarrega a página sozinho, sem novo login', async t => {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-reinicio-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  let pedidos = 0;
  const criar = porta => criarControleCelular({ arquivo:path.join(pasta, 'celular.json'), porta, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    redes:redeFalsa, atualizar:async () => ({}), enviar:async () => ({}), compartilhamento:{}, reiniciar:() => { pedidos++; } });
  const antigo = criar(0);
  await antigo.definirAcesso({ usuario:'redacao', senha:SENHA });
  const porta = Number(new URL((await antigo.ligar()).enderecos[0].url).port);
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage({ viewport:{ width:360, height:740 } });
  pagina.on('dialog', d => d.accept());
  await pagina.goto(`http://127.0.0.1:${porta}/`);
  await pagina.locator('#usuario').fill('redacao'); await pagina.locator('#senha').fill(SENHA); await pagina.keyboard.press('Enter');
  await pagina.locator('#reiniciar').click();
  await pagina.locator('#reinicio').waitFor();
  await conferirAte(() => pedidos === 1);
  // O AutoXS antigo ainda responde: não recarrega antes da hora.
  await pagina.evaluate(() => { window.antiga = true; });
  await new Promise(r => setTimeout(r, 2600));
  assert.equal(await pagina.evaluate(() => window.antiga), true);
  await antigo.encerrar();
  await new Promise(r => setTimeout(r, 2200));
  assert.equal(await pagina.locator('#reinicio').isVisible(), true);
  const novo = criar(porta); t.after(() => novo.encerrar());
  await novo.retomar();
  await pagina.waitForFunction(() => !window.antiga && /reiniciado/.test(document.querySelector('#aviso').textContent));
  assert.equal(await pagina.locator('#app').isVisible(), true);
  assert.equal(await pagina.locator('#entrada').isVisible(), false);
});

test('conexão: o alto da tela mostra o computador, avisa quando cai e volta sozinho', async t => {
  const { porta } = await ligado(t);
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const pagina = await navegador.newPage({ viewport:{ width:360, height:740 } });
  await pagina.goto(`http://127.0.0.1:${porta}/`);
  assert.equal(await pagina.locator('#conexao').isVisible(), false, 'antes de entrar não há o que mostrar');
  await pagina.locator('#usuario').fill('redacao'); await pagina.locator('#senha').fill(SENHA); await pagina.keyboard.press('Enter');
  const status = pagina.locator('#conexao');
  await status.getByText('Conectado · ' + os.hostname()).waitFor();
  if (process.env.FOTO_CONEXAO) await pagina.screenshot({ path:process.env.FOTO_CONEXAO + '-sim.png' });
  await pagina.route('**/api/**', rota => rota.abort());
  await status.getByText('Sem conexão').waitFor();
  await pagina.getByText('Sem contato com o computador').waitFor();
  if (process.env.FOTO_CONEXAO) await pagina.screenshot({ path:process.env.FOTO_CONEXAO + '-nao.png' });
  await pagina.unroute('**/api/**');
  await status.getByText('Conectado · ').waitFor();
  assert.equal(await pagina.locator('#aviso').textContent(), '', 'o aviso antigo some quando a conexão volta');
  assert.equal(await pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});
