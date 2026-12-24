const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { criarPainelSite } = require('../painel-site');
const { criarPainelManual } = require('../painel-manual');

const URL_SITE = 'https://cms.test/';
let browser;
before(async () => { browser = await chromium.launch({ channel:'msedge', headless:true }); });
after(async () => { await browser?.close(); });

async function site({ logado = true, falha = false, entrar = true } = {}) {
  const context = await browser.newContext();
  const estado = { logado, visitas:0, logins:0 };
  await context.route('https://cms.test/**', async rota => {
    if (falha) return rota.abort();
    const caminho = new URL(rota.request().url()).pathname;
    if (caminho === '/') {
      estado.visitas++;
      if (!estado.logado) return rota.fulfill({ status:200, contentType:'text/html', body:'<script>location.replace("/login")</script>' });
    }
    await rota.fulfill({ status:200, contentType:'text/html', body:`<title>${caminho}</title><input id="campo">` });
  });
  const garantirLogin = async pagina => {
    if (!pagina.url().includes('/login')) return true;
    estado.logins++;
    if (!entrar) return false;
    estado.logado = true;
    await pagina.goto('https://cms.test/news');
    return true;
  };
  const abrir = criarPainelSite({ criarAba:() => context.newPage(), garantirLogin, url:URL_SITE, espera:300 });
  return { context, estado, abrir };
}

test('botão do painel abre a página inicial e o segundo clique preserva a edição', async () => {
  const s = await site();
  try {
    const painel = await criarPainelManual(s.context, async () => { throw new Error('Não deve atualizar.'); },
      ...Array(10).fill(undefined), s.abrir);
    const botao = painel.getByRole('button', { name:'Abrir painel do site' });
    await botao.click();
    await painel.waitForFunction(() => !document.querySelector('#abrir-site').disabled);
    const aba = s.context.pages().find(p => p.url() === URL_SITE);
    assert.ok(aba, await painel.locator('#status').innerText());
    await aba.fill('#campo', 'cardápio novo');
    await botao.click();
    await painel.waitForFunction(() => !document.querySelector('#abrir-site').disabled);
    assert.equal(await aba.inputValue('#campo'), 'cardápio novo');
    assert.equal(s.estado.visitas, 1);
    await aba.close();
    await botao.click();
    await painel.waitForFunction(() => !document.querySelector('#abrir-site').disabled);
    assert.equal(s.estado.visitas, 2);
  } finally { await s.context.close(); }
});

test('sem login entra e volta para a página inicial', async () => {
  const s = await site({ logado:false });
  try {
    await s.abrir();
    assert.equal(s.estado.logins, 1);
    assert.equal(s.context.pages()[0].url(), URL_SITE);
  } finally { await s.context.close(); }
});

test('login recusado deixa a aba aberta e site fora do ar não deixa aba perdida', async () => {
  const recusado = await site({ logado:false, entrar:false });
  const fora = await site({ falha:true });
  try {
    await assert.rejects(recusado.abrir(), /login não foi concluído/);
    assert.equal(recusado.context.pages().length, 1);
    await assert.rejects(fora.abrir(), /Confira a internet/);
    assert.equal(fora.context.pages().length, 0);
  } finally { await recusado.context.close(); await fora.context.close(); }
});

test('pergunta de confirmação do site espera a resposta da pessoa', async () => {
  const s = await site();
  try {
    await s.abrir();
    const aba = s.context.pages()[0];
    const pergunta = aba.waitForEvent('dialog');
    const resposta = aba.evaluate(() => confirm('Deseja excluir?'));
    const janela = await pergunta;
    await new Promise(r => setTimeout(r, 300));
    await janela.accept();
    assert.equal(await resposta, true);
  } finally { await s.context.close(); }
});
