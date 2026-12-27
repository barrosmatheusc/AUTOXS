const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { criarControleCelular } = require('../celular');
const { criarEnvioAoSite } = require('../preencher-materia');

const ORIGEM = 'https://redacao.tribunaweb.com.br';
// Formulário como o do site: responde devagar e confirma o envio um instante depois.
const FORMULARIO = `<!doctype html><meta charset="utf-8"><form name="formSave" action="${ORIGEM}/news/save" method="post">
  <select id="inp_category_id" name="category_id"><option value="">Selecione...</option><option value="60">Cidades</option></select>
  <input id="inp_title" name="title"><input id="inp_hat" name="hat"><input id="inp_subtitle" name="subtitle"><input id="inp_author" name="author">
  <textarea id="inp_text" name="text" hidden></textarea><a href="#" data-command="source.toggle">HTML</a>
  <div class="rx-editor" contenteditable="true"></div><textarea class="rx-source" hidden></textarea><input id="inp_publish_date" name="publish_date">
  <label><input type="checkbox" name="domains[]" value="agreste">Tribuna do Agreste</label><label><input type="checkbox" name="domains[]" value="sertao">Tribuna do Sertão</label>
  <button type="submit">Enviar</button></form>
  <script>document.querySelector('a').onclick=ev=>{ev.preventDefault();const s=document.querySelector('.rx-source'),e=document.querySelector('.rx-editor');
  if(s.hidden){s.hidden=false;e.hidden=true;s.value=e.innerHTML;}else{e.innerHTML=s.value;document.querySelector('#inp_text').value=s.value;s.hidden=true;e.hidden=false;}};</script>`;

async function montar(t, { falhar = () => false, demora = 400 } = {}) {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  const salvas = [];
  await contexto.route(/^https?:/, async rota => {
    const url = new URL(rota.request().url());
    const html = body => rota.fulfill({ contentType:'text/html; charset=utf-8', body });
    if (url.pathname === '/news/save') {
      const enviados = new URLSearchParams(rota.request().postData());
      salvas.push([enviados.get('title'), enviados.get('text')]);
      return html('<script>setTimeout(()=>{const a=document.createElement("div");a.className="alert-success";a.textContent="Matéria salva com sucesso.";document.body.appendChild(a);},300)</script>');
    }
    if (url.pathname === '/news/add') { await new Promise(r => setTimeout(r, demora)); return html(FORMULARIO); }
    return html('<p>Painel</p>');
  });
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-fila-nova-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const enviar = criarEnvioAoSite(contexto, async () => true, async (aba, { campos }) => {
    if (falhar(campos.titulo)) throw Object.assign(new Error('sem foto'), {});
    return { estado:'foto-e-metadados-confirmados', avisos:[] };
  }, undefined, async () => {}, { pastaCaptura:path.join(pasta, 'captura') });
  const preenchidas = [];
  const espiao = Object.assign(async (entrada, log) => {
    if (falhar(entrada.campos.titulo)) throw new Error('O site caiu.');
    const resultado = await enviar(entrada, log); preenchidas.push(entrada.campos.titulo); return resultado;
  }, { listarCategorias:enviar.listarCategorias });
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => contexto.pages(), atualizar:async () => ({}), compartilhamento:{}, reiniciar:() => {}, enviar:espiao, claudeInstalado:() => false,
    enviarPagina:async aba => {
      await aba.getByRole('button', { name:'Enviar', exact:true }).click();
      await aba.locator('.alert-success').waitFor({ timeout:8000 });
      return true;
    },
    lerSituacao:async p => ({ temChapeu:Boolean(await p.locator('#inp_hat').inputValue()), temImagem:true }) });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const porta = new URL((await controle.ligar()).enderecos[0].url).port;
  const celular = await navegador.newPage({ viewport:{ width:390, height:800 } });
  celular.setDefaultTimeout(20000);
  celular.on('dialog', d => d.accept());
  await celular.goto(`http://127.0.0.1:${porta}/`);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.locator('[data-ir=materia]').click();
  const mandar = async titulo => {
    await celular.locator('#texto').fill(`CIDADES\n\n${titulo}\n\nTexto da matéria ${titulo}.`);
    await celular.locator('#identificar').click();
    await celular.locator('#revisao').waitFor();
    await celular.locator('#titulo').fill(titulo); await celular.locator('#chapeu').fill('CIDADES');
    await celular.locator('#redacao').fill(`Texto da matéria ${titulo}.`);
    await celular.locator('#preencher').click();
    // Aceita a matéria e já deixa a tela livre para a próxima.
    await celular.locator('#revisao').waitFor({ state:'hidden' });
    assert.equal(await celular.locator('#texto').inputValue(), '');
  };
  const linha = titulo => celular.locator('#m-pronta .pendente').filter({ hasText:titulo });
  const publicar = titulo => linha(titulo).getByRole('button', { name:'Enviar ao site' }).click();
  return { celular, contexto, salvas, preenchidas, mandar, linha, publicar };
}

test('várias matérias seguidas entram na fila, e nenhuma some nem ocupa o lugar de outra', async t => {
  const { celular, contexto, salvas, preenchidas, mandar, linha, publicar } = await montar(t);
  const titulos = ['Alfa abre vagas', 'Beta fecha ponte', 'Gama inaugura praça', 'Delta vence jogo', 'Épsilon muda trânsito'];
  await mandar(titulos[0]);
  await linha(titulos[0]).getByRole('button', { name:'Enviar ao site' }).waitFor();
  for (const titulo of titulos.slice(1)) await mandar(titulo);
  // Todas à vista ao mesmo tempo, e a primeira sai enquanto as outras são preenchidas.
  for (const titulo of titulos) assert.equal(await linha(titulo).count(), 1, titulo);
  await publicar(titulos[0]);
  await linha(titulos[0]).getByText('Enviada ao site.').waitFor();
  for (const titulo of titulos.slice(1)) await linha(titulo).getByRole('button', { name:'Enviar ao site' }).waitFor();
  assert.deepEqual(preenchidas, titulos, 'na ordem em que foram mandadas');
  // Quatro prontas e não enviadas: cada uma na própria aba do computador.
  const abertos = await Promise.all(contexto.pages().filter(p => p.url().endsWith('/news/add')).map(p => p.locator('#inp_title').inputValue()));
  for (const titulo of titulos.slice(1)) assert.ok(abertos.includes(titulo), `${titulo} continua aberta`);
  for (const titulo of titulos.slice(1)) await publicar(titulo);
  for (const titulo of titulos.slice(1)) await linha(titulo).getByText('Enviada ao site.').waitFor();
  assert.deepEqual(salvas.map(([titulo]) => titulo).sort(), [...titulos].sort());
  for (const [titulo, texto] of salvas) assert.ok(texto.includes(titulo), 'o texto é o da própria matéria');
  // Depois de enviadas, as abas livres são aproveitadas.
  const quantas = contexto.pages().length;
  await mandar('Zeta reabre escola');
  await linha('Zeta reabre escola').getByRole('button', { name:'Enviar ao site' }).waitFor();
  assert.equal(contexto.pages().length, quantas);
  assert.equal(await celular.locator('#m-pronta').getByRole('button', { name:'Enviar ao site' }).count(), 1);
});

test('a que falha não trava a fila, pode ser tentada de novo, e a que espera pode ser retirada', async t => {
  let caiu = true;
  const { celular, preenchidas, mandar, linha } = await montar(t, { falhar:titulo => caiu && titulo.startsWith('Beta'), demora:1500 });
  for (const titulo of ['Alfa', 'Beta', 'Gama', 'Delta']) await mandar(titulo + ' notícia');
  await linha('Delta').getByRole('button', { name:'Tirar da fila' }).click();
  await linha('Delta').waitFor({ state:'detached' });
  await linha('Beta').getByText('O site caiu.').waitFor();
  await linha('Gama').getByRole('button', { name:'Enviar ao site' }).waitFor();
  assert.deepEqual(preenchidas, ['Alfa notícia', 'Gama notícia']);
  // Em outra tela, o aviso do que falhou continua à vista.
  await celular.locator('[data-ir=links]').click();
  await celular.locator('#tarefas').getByText('1 com erro').waitFor();
  await celular.locator('[data-ir=materia]').click();
  caiu = false;
  await linha('Beta').getByRole('button', { name:'Tentar de novo' }).click();
  await linha('Beta').getByRole('button', { name:'Enviar ao site' }).waitFor();
  assert.deepEqual(preenchidas, ['Alfa notícia', 'Gama notícia', 'Beta notícia']);
  assert.equal(await linha('Alfa').getByRole('button', { name:'Enviar ao site' }).count(), 1);
});
