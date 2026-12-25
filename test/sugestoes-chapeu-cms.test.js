const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { sugerirChapeus } = require('../sugestoes-chapeu');
const { instalarSugestoesChapeuCMS } = require('../sugestoes-chapeu-cms');

test('sem tema no começo, procura no título, no resto do texto e na categoria', () => {
  const vazio = 'Os moradores foram ao bairro.\n\nEles gostaram do que viram.';
  assert.deepEqual(sugerirChapeus({ redacao:vazio }), []);
  assert.ok(sugerirChapeus({ titulo:'Hospital amplia vacinação', redacao:vazio }).includes('HOSPITAL'));
  assert.ok(sugerirChapeus({ titulo:'Moradores gostam', redacao:vazio + '\n\nDepois houve um jogo de futebol.' }).includes('FUTEBOL'));
  assert.deepEqual(sugerirChapeus({ redacao:vazio, categoria:'Cidades' }), ['CIDADES']);
  assert.deepEqual(sugerirChapeus({ redacao:vazio, categoria:'Geral' }), []);
});

test('chapéu vazio sempre mostra a caixa; preenchido, não', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  const casos = { 1:['', 'Hospital amplia vacinação'], 2:['', 'Moradores gostam'], 3:['SAÚDE', 'Hospital amplia vacinação'] };
  await contexto.route('https://redacao.tribunaweb.com.br/**', rota => {
    const [chapeu, titulo] = casos[new URL(rota.request().url()).pathname.split('/').pop()];
    return rota.fulfill({ contentType:'text/html; charset=utf-8', body:`<form><input id="inp_title" value="${titulo}"><input id="inp_hat" value="${chapeu}">
      <select id="inp_category_id"><option value="1" selected>Geral</option></select><div class="rx-editor">Eles foram.</div></form>` });
  });
  const caixa = async n => {
    const aba = await contexto.newPage(); await aba.goto('https://redacao.tribunaweb.com.br/news/edit/' + n);
    await instalarSugestoesChapeuCMS(aba);
    return { aba, painel:aba.locator('#autoxs-sugestoes-chapeu-cms') };
  };
  const [com, sem, cheia] = await Promise.all([caixa(1), caixa(2), caixa(3)]);
  await com.painel.getByRole('button', { name:'HOSPITAL' }).click();
  assert.equal(await com.aba.locator('#inp_hat').inputValue(), 'HOSPITAL');
  await sem.painel.getByText('FALTA CHAPÉU').waitFor();
  await cheia.aba.waitForTimeout(1500);
  assert.equal(await cheia.painel.count(), 0);
  await cheia.aba.locator('#inp_hat').fill('');
  await cheia.painel.waitFor();
});
