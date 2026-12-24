const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { criarPendentes } = require('../celular-pendentes');
const { instalarFotoEscolhida } = require('../foto-escolhida');

let navegador;
before(async () => { navegador = await chromium.launch({ channel:'msedge', headless:true }); });
after(async () => { await navegador?.close(); });

const TEXTO = 'A Anfavea informou nesta quarta que os emplacamentos de veículos passaram de três milhões de unidades no país durante o ano.';
const MATERIAS = { 1:['Emplacamentos passam de 3 milhões', TEXTO], 2:['Brasil supera marca em veículos novos', TEXTO + ' Veja os números.'],
  3:['Chuva alaga ruas de Maceió', 'Temporal deixou bairros da capital sem energia durante a madrugada.'] };
const pagina = ([titulo, texto]) => `<!doctype html><meta charset="utf-8">
  <form><input id="inp_title" value="${titulo}"><input id="inp_hat" value="ECONOMIA"><textarea id="inp_text">${texto}</textarea>
  <input name="image_id" value=""><div class="card"><button type="button" data-type="image">Editar</button></div></form>
  <button type="button" id="mais">+</button><button type="button">+</button>
  <div role="dialog" aria-label="Imagem de Destaque" hidden><div id="system_datatable_wrapper"><div class="dataTables_filter"><input></div></div>
    <article class="dt-card-item" data-id="7"><span class="card-title-item">foto7.jpg</span><img width="80" height="60"></article></div>
  <div id="inpModalImagemBox" hidden><button class="btn-close"></button><input id="inpModalImagemBoxLegenda"><input id="inpModalImagemBoxCreditos"><input id="inpModalImagemBoxUpdateGlobal" type="checkbox"><button class="btn-success">Salvar</button></div>
  <script>const banco=document.querySelector('[role=dialog]'),m=document.querySelector('#inpModalImagemBox');
  document.querySelector('#mais').onclick=()=>banco.hidden=false;
  document.querySelector('article img').onclick=()=>setTimeout(()=>{document.querySelector('[name=image_id]').value=7;banco.hidden=true;},300);
  document.querySelector('[data-type=image]').onclick=()=>m.hidden=false;m.querySelector('.btn-close').onclick=()=>m.hidden=true;
  m.querySelector('.btn-success').onclick=async()=>{await fetch('/images/save',{method:'POST'});m.hidden=true;};</script>`;
const ate = async condicao => { for (let i = 0; i < 400; i++) { if (await condicao()) return; await new Promise(r => setTimeout(r, 30)); } throw new Error('Tempo esgotado.'); };

async function montar(t, procurar) {
  const contexto = await navegador.newContext(); t.after(() => contexto.close());
  await contexto.route('http://localhost:9/**', rota => { const n = rota.request().url().split('/').pop();
    return MATERIAS[n] ? rota.fulfill({ contentType:'text/html', body:pagina(MATERIAS[n]) }) : rota.fulfill({ body:'{}' }); });
  const abas = [], comparadas = [], percebidas = []; let envios = 0;
  const pendentes = criarPendentes({ abas:() => abas, origens:['http://localhost:9'], enviarPagina:async () => { envios++; return true; },
    lerSituacao:async p => ({ temChapeu:true, temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }),
    escolher:async (materia, buscar, { usadas, soRepetida }) => {
      comparadas.push([materia.titulo, soRepetida]);
      return { foto:usadas[0].foto, ilustrativa:false, motivo:'Mesma foto.' };
    } });
  for (const n of [1, 2, 3]) {
    const aba = await contexto.newPage(); await aba.goto('http://localhost:9/news/edit/' + n); abas.push(aba);
    await instalarFotoEscolhida(aba, async (qual, foto) => { percebidas.push([abas.indexOf(qual), foto]); await pendentes.fotoNoComputador(qual, foto, { procurar }); });
  }
  await abas[0].locator('#mais').click();
  await abas[0].locator('article img').click();
  await ate(() => percebidas.length);
  return { abas, comparadas, percebidas, pendentes, envios:() => envios };
}
const fotos = abas => Promise.all(abas.map(a => a.locator('[name=image_id]').inputValue()));

test('foto escolhida no computador vai também para a mesma matéria do outro jornal', async t => {
  const { abas, comparadas, percebidas, pendentes, envios } = await montar(t, true);
  await ate(async () => (await fotos(abas))[1] === '7' && /Foto escolhida/.test(await abas[1].locator('#autoxs-aviso-claude').textContent().catch(() => '')));
  assert.deepEqual(percebidas[0], [0, { id:'7', nome:'foto7.jpg' }]);
  // Só a parecida é comparada; a de outro assunto nem passa pelo Claude.
  assert.deepEqual(comparadas, [[MATERIAS[2][0], true]]);
  assert.deepEqual(await fotos(abas), ['7', '7', '']);
  assert.equal(await abas[1].locator('#inpModalImagemBoxLegenda').inputValue(), MATERIAS[2][0], 'a legenda é o título da própria matéria');
  assert.equal(await pendentes.fotoDoClaude(abas[1]), true, 'espera a conferência antes do envio');
  // O clique da automação na segunda não recomeça a conta.
  await new Promise(r => setTimeout(r, 600));
  assert.equal(comparadas.length, 1);
  assert.equal(envios(), 0);
});

test('com o Claude desligado, a foto escolhida no computador fica só na própria matéria', async t => {
  const { abas, comparadas } = await montar(t, false);
  await new Promise(r => setTimeout(r, 600));
  assert.deepEqual(comparadas, []);
  assert.deepEqual(await fotos(abas), ['7', '', '']);
});
