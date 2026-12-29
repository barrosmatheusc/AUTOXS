const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { criarPainelManual } = require('../painel-manual');
const { criarControleCelular } = require('../celular');
const { obterOuAbrirMateria } = require('../autoxs');
let browser;
before(async () => { browser = await chromium.launch({ channel: 'msedge', headless: true }); });
after(async () => { await browser?.close(); });

test('painel inicia parado, bloqueia rodadas simultâneas e permite atualizar novamente', async () => {
  const context = await browser.newContext({ viewport: { width: 1100, height: 820 } });
  let chamadas = 0;
  let liberar;
  const espera = new Promise(resolve => { liberar = resolve; });
  const painel = await criarPainelManual(context, async progresso => {
    chamadas++;
    await progresso('Chapéu conferido.');
    if (chamadas === 1) await espera;
    return { abertas: 5, enviadas: 2, pendentes: 3, erros: 0 };
  });
  try {
    assert.equal(chamadas, 0);
    assert.equal(await painel.locator('h1').textContent(), 'Vamos atualizar?');
    await painel.screenshot({ path: path.join(__dirname, '..', 'work', 'painel-inicial.png') });
    await painel.getByRole('button', { name: 'Atualizar', exact: true }).click();
    await painel.getByRole('button', { name: 'Página 1' }).click();
    await painel.getByRole('button', { name: 'Atualizando…' }).waitFor();
    assert.equal(await painel.locator('#atualizar').isDisabled(), true);
    const concorrente = await painel.evaluate(() => window.atualizarMaterias({ pagina:1, modo:'visivel' }));
    assert.equal(concorrente.ok, false);
    assert.equal(chamadas, 1);
    liberar();
    await painel.getByRole('button', { name: 'Atualizar', exact: true }).waitFor();
    assert.equal(await painel.locator('h1').textContent(), 'Vamos atualizar?');
    assert.equal(await painel.locator('#enviadas').textContent(), '2');
    assert.equal(await painel.locator('#pendentes').textContent(), '3');
    await painel.screenshot({ path: path.join(__dirname, '..', 'work', 'painel-concluido.png') });
    await painel.getByRole('button', { name: 'Atualizar', exact: true }).click();
    await painel.getByRole('button', { name: 'Página 1' }).click();
    await painel.getByRole('button', { name: 'Atualizar', exact: true }).waitFor();
    assert.equal(chamadas, 2);
  } finally { await context.close(); }
});

test('falha mostra aviso simples e libera uma nova tentativa', async () => {
  const context = await browser.newContext();
  const painel = await criarPainelManual(context, async () => { throw new Error('Detalhe técnico privado'); });
  try {
    await painel.getByRole('button', { name: 'Atualizar', exact: true }).click();
    await painel.getByRole('button', { name: 'Página 1' }).click();
    await painel.waitForFunction(() => document.querySelector('#etapa').textContent.includes('atenção'));
    assert.equal(await painel.locator('#atualizar').isEnabled(), true);
    assert.match(await painel.locator('#status').textContent(), /Detalhe técnico privado/);
  } finally { await context.close(); }
});

test('rodada seguinte reutiliza a aba e preserva preenchimento ainda não salvo', async () => {
  const context = await browser.newContext();
  await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<input name="hat">' }));
  const lista = await context.newPage();
  const cargas = new WeakMap();
  const materia = { url: 'http://manual.test/news/edit/1' };
  try {
    const primeira = await obterOuAbrirMateria(context, lista, materia, cargas);
    await cargas.get(primeira);
    await primeira.locator('input').fill('Preenchimento manual');
    const segunda = await obterOuAbrirMateria(context, lista, materia, cargas);
    assert.equal(primeira, segunda);
    assert.equal(context.pages().length, 2);
    assert.equal(await segunda.locator('input').inputValue(), 'Preenchimento manual');
  } finally { await context.close(); }
});

test('a caixa do Claude liga e desliga no computador, sem depender do celular', async () => {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-claude-'));
  const arquivo = path.join(pasta, 'celular.json');
  let instalado = true;
  const montar = () => criarControleCelular({ arquivo, porta:0, endereco:'127.0.0.1', pastaFotos:pasta, claudeInstalado:() => instalado });
  const context = await browser.newContext({ viewport: { width: 1100, height: 820 } });
  try {
    const abrir = async controle => {
      const painel = await criarPainelManual(context, async () => ({ abertas:0, enviadas:0, pendentes:0 }),
        ...Array(9).fill(undefined), controle);
      await painel.getByRole('button', { name: 'Atualizar', exact: true }).click();
      await painel.locator('#opcoes-pagina summary').click();
      await painel.locator('#claude-fotos:enabled').waitFor();
      return painel;
    };
    let painel = await abrir(montar());
    assert.equal(await painel.locator('#claude-fotos').isChecked(), true);
    await painel.screenshot({ path: path.join(__dirname, '..', 'work', 'painel-claude.png') });
    // Envio sozinho: começa desligado, pergunta antes e fica guardado.
    const envia = painel.locator('#claude-envia');
    assert.equal(await envia.isChecked(), false);
    await envia.click();
    await painel.locator('#confirmar-cancelar').click();
    await painel.waitForFunction(() => !document.querySelector('#claude-envia').checked);
    await envia.click();
    await painel.locator('#confirmar-sim').click();
    await painel.getByText('vai para o site sem ninguém conferir').waitFor();
    if (process.env.TELAS) await painel.screenshot({ path:process.env.TELAS + '/envia.png' });
    await painel.close();
    painel = await abrir(montar());
    assert.equal(await painel.locator('#claude-envia').isChecked(), true);
    await painel.locator('#claude-fotos').uncheck();
    await painel.getByText('Desligado: as matérias sem foto ficam para você.').waitFor();
    assert.equal(await painel.locator('#claude-envia').isDisabled(), true);
    await painel.close();

    // Outro início do AutoXS, em computador que nunca criou senha do celular.
    instalado = false;
    const controle = montar();
    painel = await abrir(controle);
    assert.equal(await painel.locator('#claude-fotos').isChecked(), false);
    assert.match(await painel.locator('#claude-fotos-estado').textContent(), /LIGAR CLAUDE NAS FOTOS/);
    await painel.locator('#claude-fotos').check();
    await painel.locator('#claude-fotos:enabled').waitFor();
    assert.equal((await controle.claudeFotos()).ligado, true);
  } finally { await context.close(); await fs.rm(pasta, { recursive:true, force:true }); }
});

// O navegador do AutoXS descarta window.confirm: o botão parecia não fazer nada.
test('o botão de reiniciar pergunta na própria tela e só reinicia com o sim', async () => {
  const context = await browser.newContext({ viewport:{ width:1100, height:820 } });
  let pedidos = 0; const contar = () => { pedidos++; };
  try {
    const painel = await criarPainelManual(context, async () => ({}));
    const reiniciar = painel.locator('#reiniciar-autoxs');
    await reiniciar.click();
    await painel.locator('#confirmar-cancelar').click();
    assert.equal(await reiniciar.isEnabled(), true);
    // Sem ninguém para reiniciar, o motivo aparece na tela e o botão volta.
    await reiniciar.click();
    await painel.locator('#confirmar-sim').click();
    await painel.locator('#status').getByText('Reinicie o AutoXS manualmente').waitFor();
    assert.equal(await reiniciar.isEnabled(), true);
    process.on('autoxs:reiniciar', contar);
    await reiniciar.click();
    await painel.locator('#confirmar-sim').click();
    await painel.waitForFunction(() => document.querySelector('#reiniciar-autoxs').textContent === '…');
    for (let i = 0; i < 50 && !pedidos; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(pedidos, 1);
  } finally { process.off('autoxs:reiniciar', contar); await context.close(); }
});
