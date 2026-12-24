const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { criarControleCelular } = require('../celular');
const { criarPainelManual } = require('../painel-manual');

let navegador;
before(async () => { navegador = await chromium.launch({ channel:'msedge', headless:true }); });
after(async () => { await navegador?.close(); });

const pagina = titulo => `<!doctype html><meta charset="utf-8"><title>Edição</title><body style="font-family:Arial"><h1>${titulo}</h1>
  <form><input id="inp_title" value="${titulo}"><input id="inp_hat" value="ECONOMIA"><textarea id="inp_text">Texto.</textarea><input name="image_id" value=""></form>`;
const ate = async condicao => { for (let i = 0; i < 300; i++) { if (await condicao()) return; await new Promise(r => setTimeout(r, 30)); } throw new Error('Tempo esgotado.'); };

async function montar(t, extras) {
  const contexto = await navegador.newContext({ viewport:{ width:1100, height:820 } }); t.after(() => contexto.close());
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-aviso-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  await contexto.route('http://localhost:9/**', rota => rota.fulfill({ contentType:'text/html', body:pagina('Matéria ' + rota.request().url().split('/').pop()) }));
  const abas = [];
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => abas, origens:['http://localhost:9'], atualizar:async () => ({}), enviar:async () => ({}), compartilhamento:{}, reiniciar:() => {},
    lerSituacao:async () => ({ temChapeu:true, temImagem:false }), claudeInstalado:() => true, ...extras });
  t.after(() => controle.encerrar());
  const painel = await criarPainelManual(contexto, async () => ({}), ...Array(9).fill(undefined), controle);
  for (const n of [1, 2]) { const aba = await contexto.newPage(); await aba.goto('http://localhost:9/news/edit/' + n); abas.push(aba); }
  return { controle, painel, abas };
}

test('a aba, o painel e o celular mostram que o Claude está escolhendo a foto', async t => {
  const passos = [];
  const { controle, painel, abas } = await montar(t, { escolher:materia => new Promise((pronto, falhar) => passos.push({ materia, pronto, falhar })) });
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const porta = new URL((await controle.ligar()).enderecos[0]?.url || 'http://127.0.0.1').port;
  assert.equal(await controle.fotosClaude.escolher(abas), 2);
  await ate(() => passos.length === 1);
  const aviso = n => abas[n].locator('#autoxs-aviso-claude');
  assert.match(await aviso(0).textContent(), /está escolhendo a foto/);
  assert.ok(await aviso(0).evaluate(caixa => caixa.getAnimations({ subtree:true }).length >= 4), 'o aviso se mexe');
  assert.match(await aviso(1).textContent(), /na fila/);
  // O nome da aba e a moldura mostram onde o Claude está, sem cobrir cliques.
  const nome = await abas[0].title();
  assert.match(nome, /^[●○]{3} Claude · Edição$/);
  await ate(async () => await abas[0].title() !== nome);
  assert.equal(await abas[1].title(), '⏳ Claude · Edição');
  assert.equal(await abas[0].locator('[data-moldura]').count(), 1);
  assert.equal(await abas[0].evaluate(() => document.elementFromPoint(2, 300).closest('#autoxs-aviso-claude')), null);
  assert.equal(await aviso(0).evaluate(caixa => Boolean(caixa.closest('form'))), false);
  await painel.locator('#claude-andamento-titulo').getByText('1 de 2').waitFor();
  assert.equal(await painel.locator('#claude-andamento-texto').textContent(), 'Matéria 1');
  if (process.env.FOTO_ABA) { await abas[0].screenshot({ path:process.env.FOTO_ABA }); await painel.screenshot({ path:process.env.FOTO_PAINEL }); }
  const celular = await navegador.newPage({ viewport:{ width:360, height:740 } }); t.after(() => celular.close());
  await celular.goto(`http://127.0.0.1:${porta}/`);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.locator('[data-ir=pendentes]').click();
  await celular.locator('.claude-agora .claude-pontos').waitFor();
  if (process.env.FOTO_CEL) await celular.screenshot({ path:process.env.FOTO_CEL });
  passos[0].pronto({ foto:null, motivo:'Só havia fotos de outra cidade.' });
  await ate(() => passos.length === 2);
  assert.match(await aviso(0).textContent(), /não achou foto que sirva.*outra cidade/);
  assert.equal(await abas[0].title(), '⚠ Foto · Edição');
  assert.equal(await abas[0].locator('[data-moldura]').count(), 0);
  await painel.locator('#claude-andamento-titulo').getByText('2 de 2').waitFor();
  // Erro que vale para todas: some a animação e fica o motivo.
  passos[1].falhar(Object.assign(new Error('O Claude está sem login neste computador.'), { parar:true }));
  await painel.locator('#claude-andamento[data-estado=falta]').getByText('sem login').waitFor();
  await ate(async () => /sem login/.test(await aviso(1).textContent()));
  await aviso(1).getByRole('button').click();
  assert.equal(await aviso(1).count(), 0);
  assert.equal(await abas[1].title(), 'Edição');
});

test('Claude não instalado: o painel explica em vez de ficar em silêncio', async t => {
  const { controle, painel, abas } = await montar(t, { claudeInstalado:() => false });
  assert.equal(await controle.fotosClaude.escolher(abas), 0);
  await painel.locator('#claude-andamento[data-estado=falta]').getByText('LIGAR CLAUDE NAS FOTOS').waitFor();
  assert.equal(await abas[0].locator('#autoxs-aviso-claude').count(), 0);
});
