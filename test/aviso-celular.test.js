const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { criarCanal, notificar, montarAviso } = require('../aviso-celular');
const { criarControleCelular } = require('../celular');

const ate = async condicao => { for (let i = 0; i < 400; i++) { if (await condicao()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error('Tempo esgotado.'); };

test('o texto do aviso fala em quantidades e o canal é difícil de adivinhar', () => {
  assert.deepEqual(montarAviso({ enviadas:5, erros:0 }, { prontas:3, incompletas:1 }),
    { titulo:'Tá na sua hora de revisar', texto:'5 matérias enviadas. 3 prontas para você revisar. 1 ainda precisa de foto, chapéu ou conferência.' });
  assert.deepEqual(montarAviso({ enviadas:1, erros:0 }, { prontas:0, incompletas:0 }),
    { titulo:'Atualização terminada', texto:'1 matéria enviada. Nada para revisar.' });
  assert.equal(montarAviso(null, { prontas:0, incompletas:0 }).titulo, 'O Atualizar parou');
  assert.match(criarCanal(), /^autoxs-[a-f0-9]{32}$/);
  assert.notEqual(criarCanal(), criarCanal());
});

test('o envio tenta de novo quando a internet falha', async () => {
  const pedidos = [];
  await notificar({ canal:'autoxs-x', titulo:'Olá', texto:'Oi', link:'http://100.1.2.3:8765/#pendentes' }, { espera:1, buscar:async (url, opcoes) => {
    pedidos.push([url, JSON.parse(opcoes.body)]);
    if (pedidos.length === 1) throw new Error('sem rede');
    return { ok:pedidos.length === 3, status:500 };
  } });
  assert.equal(pedidos.length, 3);
  assert.deepEqual(pedidos[2], ['https://ntfy.sh/', { topic:'autoxs-x', title:'Olá', message:'Oi', priority:4, click:'http://100.1.2.3:8765/#pendentes' }]);
  await assert.rejects(notificar({}, { espera:1, buscar:async () => ({ ok:false, status:500 }) }), /Não consegui mandar/);
});

test('liga pelo celular e avisa só depois de o Claude terminar as fotos', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  await contexto.route('http://localhost:9/**', rota => { const n = rota.request().url().split('/').pop();
    return rota.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8"><form><input id="inp_title" value="Segredo ${n}"><input id="inp_hat" value="X"><textarea id="inp_text">Texto.</textarea><input name="image_id" value="${n === '1' ? 5 : ''}"></form>` }); });
  const abas = [];
  for (const n of [1, 2]) { const aba = await contexto.newPage(); await aba.goto('http://localhost:9/news/edit/' + n); abas.push(aba); }
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-avisar-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const avisos = []; let liberar;
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    redes:() => [{ ip:'127.0.0.1', tailscale:true }], abas:() => abas, origens:['http://localhost:9'], atualizar:async () => ({}), enviar:async () => ({}), compartilhamento:{}, reiniciar:() => {},
    lerSituacao:async p => ({ temChapeu:true, temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }), claudeInstalado:() => true,
    escolher:() => new Promise(pronto => { liberar = () => pronto({ foto:null, motivo:'nada' }); }), enviarAviso:async aviso => { avisos.push(aviso); } });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const origem = (await controle.ligar()).enderecos[0].url;
  await controle.avisarFimDoAtualizar({ enviadas:1 });
  assert.equal(avisos.length, 0, 'começa desligado');

  const celular = await navegador.newPage({ viewport:{ width:360, height:900 } });
  await celular.goto(origem);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  assert.equal(await celular.locator('#avisos-passos').isVisible(), false);
  await celular.locator('#avisos').check();
  await celular.locator('#avisos-testar').click();
  await celular.getByText('Aviso enviado.').waitFor();
  if (process.env.FOTO_AVISO) await celular.screenshot({ path:process.env.FOTO_AVISO, fullPage:true });
  assert.match(avisos[0].canal, /^autoxs-/);
  assert.equal(avisos[0].link, origem + '/#pendentes');

  // Como no autoxs.js: o Claude começa e o aviso espera por ele.
  controle.comecouAtualizar();
  await controle.fotosClaude.escolher([abas[1]]);
  const espera = controle.avisarFimDoAtualizar({ enviadas:2, erros:0 });
  await ate(() => liberar);
  await new Promise(r => setTimeout(r, 200));
  assert.equal(avisos.length, 1, 'o Claude ainda está trabalhando');
  liberar(); await espera;
  assert.equal(avisos[1].titulo, 'Tá na sua hora de revisar');
  assert.equal(avisos[1].texto, '2 matérias enviadas. 1 pronta para você revisar. 1 ainda precisa de foto, chapéu ou conferência.');
  assert.doesNotMatch(JSON.stringify(avisos), /Segredo|redacao/);

  // Outro Atualizar começou antes: o aviso antigo não sai.
  liberar = null;
  await controle.fotosClaude.escolher([abas[1]]);
  const velho = controle.avisarFimDoAtualizar({ enviadas:9 });
  await ate(() => liberar); controle.comecouAtualizar(); liberar(); await velho;
  assert.equal(avisos.length, 2);

  // Tocar na notificação abre Pendentes; desligar para tudo.
  await celular.goto('about:blank'); await celular.goto(avisos[1].link);
  await celular.locator('#p-lista').getByText('Segredo 1').waitFor();
  await celular.locator('[data-ir=atualizar]').click();
  await celular.waitForFunction(() => document.querySelector('#avisos').checked);
  await celular.locator('#avisos').uncheck();
  await celular.locator('#avisos-passos').waitFor({ state:'hidden' });
  await controle.avisarFimDoAtualizar({ enviadas:1 });
  assert.equal(avisos.length, 2);
});
