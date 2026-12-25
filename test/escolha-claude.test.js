const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { chromium } = require('playwright');
const { localizarClaude, ambienteDaAssinatura, perguntarAoClaude, escolherComClaude } = require('../escolha-claude');
const { criarRegistroClaude } = require('../registro-claude');
const { criarControleCelular } = require('../celular');
const { criarPendentes } = require('../celular-pendentes');

function claudeFalso(eventos) {
  const visto = { morto:false };
  const iniciar = (executavel, argumentos, opcoes) => {
    const processo = new EventEmitter();
    Object.assign(processo, { stdout:new PassThrough(), stdin:new PassThrough(), kill:() => { visto.morto = true; } });
    Object.assign(visto, { executavel, argumentos, opcoes, entrada:'' });
    processo.stdin.on('data', d => { visto.entrada += d; });
    processo.stdin.on('end', () => {
      // Quebra no meio de uma linha, como acontece de verdade.
      const saida = eventos.map(e => JSON.stringify(e)).join('\n');
      processo.stdout.write(saida.slice(0, 25)); processo.stdout.end(saida.slice(25));
      processo.stdout.on('end', () => processo.emit('close', 0));
    });
    return processo;
  };
  return { visto, iniciar };
}
const pergunta = { instrucoes:'i', conteudo:[{ type:'text', text:'oi' }], esquema:{ type:'object' } };
const inicio = apiKeySource => ({ type:'system', subtype:'init', apiKeySource });

test('a consulta usa só a assinatura, sem chave de API e sem ferramentas', async () => {
  assert.deepEqual(ambienteDaAssinatura({ Path:'x', ANTHROPIC_API_KEY:'k', anthropic_base_url:'u', CLAUDE_CODE_USE_BEDROCK:'1', CLAUDE_CONFIG_DIR:'c' }),
    { Path:'x', CLAUDE_CONFIG_DIR:'c' });
  const { visto, iniciar } = claudeFalso([inicio('none'), { type:'result', is_error:false, structured_output:{ foto:2 } }]);
  assert.deepEqual(await perguntarAoClaude(pergunta, { executavel:'claude', iniciar }), { foto:2 });
  assert.equal(visto.argumentos[visto.argumentos.indexOf('--tools') + 1], '');
  assert.ok(!visto.argumentos.includes('--bare'), 'o modo bare exige chave de API');
  assert.equal(JSON.parse(visto.entrada).message.content[0].text, 'oi');
  const pago = claudeFalso([inicio('user'), { type:'result', is_error:false, structured_output:{} }]);
  await assert.rejects(perguntarAoClaude(pergunta, { executavel:'claude', iniciar:pago.iniciar }), /cobra por uso/);
  assert.equal(pago.visto.morto, true);
});

test('sem login, sem limite ou sem Claude a mensagem é simples e a fila para', async () => {
  const falha = async (eventos, padrao) => {
    const { iniciar } = claudeFalso(eventos);
    await assert.rejects(perguntarAoClaude(pergunta, { executavel:'claude', iniciar }), erro => padrao.test(erro.message) && erro.parar === true);
  };
  await falha([inicio('none'), { type:'assistant', error:'authentication_failed' }, { type:'result', is_error:true, result:'x' }], /sem login/);
  await falha([{ type:'assistant', error:'rate_limit' }, { type:'result', is_error:true, result:"You've hit your limit" }], /limite do seu plano/);
  await falha([], /não respondeu/);
  await assert.rejects(perguntarAoClaude(pergunta, { executavel:null }), /não está instalado/);
  assert.equal(localizarClaude({ USERPROFILE:'/nada', PATH:'' }, () => false), null);
});

test('prefere a foto direta, aceita ilustrativa e recusa número inexistente', async () => {
  const pedidos = [], termos = [];
  const montar = escolha => async pedido => { pedidos.push(pedido);
    return pedido.esquema.properties.diretas ? { diretas:['Ifal', 'Ifal'], ilustrativas:['sala de aula'] } : escolha; };
  const buscar = async termo => { termos.push(termo); return termo === 'Ifal'
    ? [{ id:'1', nome:'Campus do Ifal', imagem:'AA' }, { id:'9', nome:'sem prévia', imagem:'' }]
    : [{ id:'1', nome:'Campus do Ifal', imagem:'AA' }, { id:'2', nome:'Sala', imagem:'BB' }]; };
  const materia = { titulo:'Ifal abre vagas', redacao:'x'.repeat(9000) };
  const direta = await escolherComClaude(materia, buscar, { perguntar:montar({ foto:1, tipo:'direta', motivo:' ok ' }) });
  assert.deepEqual([direta.foto.id, direta.ilustrativa, direta.motivo], ['1', false, 'ok']);
  assert.deepEqual(termos, ['Ifal', 'sala de aula']);
  assert.equal(pedidos[1].conteudo.filter(c => c.type === 'image').length, 2, 'sem repetir foto e sem as que não têm prévia');
  assert.ok(pedidos[1].conteudo[0].text.length < 3200);
  const ilustrativa = await escolherComClaude(materia, buscar, { perguntar:montar({ foto:2, tipo:'ilustrativa', motivo:'' }) });
  assert.deepEqual([ilustrativa.foto.id, ilustrativa.ilustrativa], ['2', true]);
  for (const ruim of [{ foto:0, tipo:'nenhuma' }, { foto:7, tipo:'direta' }, { foto:1, tipo:'nenhuma' }])
    assert.equal((await escolherComClaude(materia, buscar, { perguntar:montar(ruim) })).foto, null);
  assert.equal((await escolherComClaude(materia, async () => [], { perguntar:montar({}) })).foto, null);
});

test('matéria repetida usa a foto da outra sem pesquisar de novo', async () => {
  const usadas = [{ titulo:'Grêmio aposta na base', foto:{ id:'3' }, ilustrativa:false },
    { titulo:'ANP aprova consulta pública sobre emissões de metano', foto:{ id:'5', nome:'Plataforma' }, ilustrativa:true }];
  const perguntas = [];
  const responder = repetida => async pedido => { perguntas.push(pedido);
    return pedido.esquema.properties.repetida ? { repetida } : pedido.esquema.properties.diretas ? { diretas:['ANP'], ilustrativas:[] } : { foto:1, tipo:'direta', motivo:'ok' }; };
  let buscas = 0; const buscar = async () => { buscas++; return [{ id:'8', nome:'Sede', imagem:'AA' }]; };
  const materia = { titulo:'ANP abre consulta sobre regras para reduzir emissões de metano' };
  const igual = await escolherComClaude(materia, buscar, { perguntar:responder(1), usadas });
  assert.deepEqual([igual.foto.id, igual.ilustrativa, buscas, perguntas.length], ['5', true, 0, 1]);
  assert.match(igual.motivo, /Mesma foto da matéria/);
  assert.doesNotMatch(perguntas[0].conteudo[1].text, /Grêmio/, 'só pergunta das parecidas');
  // Só parecida: segue a pesquisa normal.
  assert.equal((await escolherComClaude(materia, buscar, { perguntar:responder(0), usadas })).foto.id, '8');
  // Mesmo texto com título todo diferente, um para cada site.
  const redacao = 'Moradores receberam vacinas durante mutirão realizado pela prefeitura na praça central neste sábado.';
  const sites = [{ titulo:'Mutirão leva doses', redacao, foto:{ id:'6' }, ilustrativa:false }];
  assert.equal((await escolherComClaude({ titulo:'Praça recebe vacinação', redacao:redacao + ' Veja horários.' }, buscar, { perguntar:responder(1), usadas:sites })).foto.id, '6');
  perguntas.length = 0;
  assert.equal((await escolherComClaude({ titulo:'Chuva em Maceió' }, buscar, { perguntar:responder(1), usadas, soRepetida:true })).foto, null);
  assert.equal(perguntas.length, 0, 'sem palavra em comum não gasta o limite');
});

test('o registro guarda uma linha por escolha', async t => {
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-registro-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const arquivo = path.join(pasta, 'c.log');
  const registrar = criarRegistroClaude(arquivo);
  registrar('escolheu 7\n(Sala)'); registrar('erro: x');
  assert.match(await fs.readFile(arquivo, 'utf8'), /^\S+Z escolheu 7 \(Sala\)\n\S+Z erro: x\n$/);
});

const pagina = (titulo, texto = 'Texto da matéria.') => `<!doctype html><meta charset="utf-8">
  <form><input id="inp_title" value="${titulo}"><input id="inp_hat" value="EDUCAÇÃO"><textarea id="inp_text">${texto}</textarea>
  <input name="image_id" value=""><div class="card"><img id="destaque" width="80" height="60"><button type="button" data-type="image">Editar</button></div></form>
  <button type="button" id="mais">+</button><button type="button">+</button>
  <div role="dialog" aria-label="Imagem de Destaque" hidden><div id="system_datatable_wrapper"><div class="dataTables_filter"><input></div></div>
    <article class="dt-card-item" data-id="7"><span class="card-title-item">Sala de aula</span><img width="80" height="60" src="/foto.png"></article></div>
  <div id="inpModalImagemBox" hidden><button class="btn-close"></button><input id="inpModalImagemBoxLegenda"><input id="inpModalImagemBoxCreditos"><input id="inpModalImagemBoxUpdateGlobal" type="checkbox"><button class="btn-success">Salvar</button></div>
  <script>const banco=document.querySelector('[role=dialog]'),m=document.querySelector('#inpModalImagemBox');
  document.querySelector('#mais').onclick=()=>banco.hidden=false;
  document.querySelector('article img').onclick=()=>{document.querySelector('[name=image_id]').value=7;document.querySelector('#destaque').src='/foto.png';banco.hidden=true;};
  document.querySelector('[data-type=image]').onclick=()=>m.hidden=false;m.querySelector('.btn-close').onclick=()=>m.hidden=true;
  m.querySelector('.btn-success').onclick=async()=>{await fetch('/images/save',{method:'POST'});m.hidden=true;};</script>`;

test('a foto do Claude espera a conferência no celular antes do envio', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await contexto.route('http://manual.test/**', rota => {
    const caminho = new URL(rota.request().url()).pathname;
    if (caminho === '/images/save') return rota.fulfill({ body:'{}' });
    if (caminho === '/foto.png') return rota.fulfill({ contentType:'image/png', body:png });
    return rota.fulfill({ contentType:'text/html', body:pagina('Matéria ' + caminho.split('/').pop()) });
  });
  const abas = [];
  for (const n of [1, 2, 3]) { const aba = await contexto.newPage(); await aba.goto('http://manual.test/news/edit/' + n); abas.push(aba); }
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'autoxs-claude-')); t.after(() => fs.rm(pasta, { recursive:true, force:true }));
  const vistas = []; let liberar; let envios = 0;
  const controle = criarControleCelular({ arquivo:path.join(pasta, 'c.json'), porta:0, endereco:'127.0.0.1', pastaFotos:pasta, soTailscale:false,
    abas:() => abas, origens:['http://manual.test'], atualizar:async () => ({}), enviar:async () => ({}), compartilhamento:{}, reiniciar:() => {},
    enviarPagina:async aba => { envios++; await aba.close(); return true; }, claudeInstalado:() => true,
    lerSituacao:async p => ({ temChapeu:true, temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }),
    escolher:async (materia, buscar) => {
      vistas.push(materia.titulo);
      if (materia.titulo.endsWith('2')) return { foto:null, motivo:'nada do tema' };
      if (materia.titulo.endsWith('3')) throw Object.assign(new Error('O limite do seu plano acabou.'), { parar:true });
      const [foto] = await buscar('sala de aula', 6);
      assert.ok(foto.imagem, 'o Claude recebe a imagem');
      await new Promise(pronto => { liberar = pronto; });
      return { foto, ilustrativa:true, motivo:'Sala de aula genérica.' };
    } });
  t.after(() => controle.encerrar());
  await controle.definirAcesso({ usuario:'redacao', senha:'senha-de-teste-123' });
  const porta = new URL((await controle.ligar()).enderecos[0].url).port;
  const celular = await navegador.newPage({ viewport:{ width:390, height:800 } });
  const erros = []; celular.on('pageerror', e => erros.push(e.message)); celular.on('dialog', d => d.accept());
  await celular.goto(`http://127.0.0.1:${porta}/`);
  await celular.locator('#usuario').fill('redacao'); await celular.locator('#senha').fill('senha-de-teste-123'); await celular.keyboard.press('Enter');
  await celular.getByText('Você confere cada foto antes de enviar.').waitFor();

  // Desligado no celular, o Atualizar não chama o Claude.
  await celular.locator('#claude-fotos').uncheck();
  await celular.waitForFunction(() => !document.querySelector('#claude-fotos').disabled);
  assert.equal(await controle.fotosClaude.escolher(abas), 0);
  await celular.locator('#claude-fotos').check();
  await celular.waitForFunction(() => !document.querySelector('#claude-fotos').disabled);

  // Envio sozinho: liga e desliga também pelo celular.
  await celular.locator('#claude-envia').check();
  await celular.getByText('vai para o site sem ninguém conferir').waitFor();
  assert.equal(controle.fotosClaude.enviaSozinho(), true);
  await celular.locator('#claude-envia:enabled').uncheck();
  await celular.getByText('Você confere cada foto antes de enviar.').waitFor();
  assert.equal(controle.fotosClaude.enviaSozinho(), false);

  // Durante o Atualizar a fila fica parada; depois anda sozinha.
  await controle.fotosClaude.pausar();
  assert.equal(await controle.fotosClaude.escolher(abas), 3);
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(vistas, []);
  controle.fotosClaude.retomar();
  await celular.locator('[data-ir=pendentes]').click();
  const item = n => celular.locator('#p-lista .pendente').filter({ hasText:'Matéria ' + n });
  await item(1).getByText('O Claude está escolhendo a foto').waitFor();
  await item(2).getByText('O Claude vai escolher a foto').waitFor();
  if (process.env.TELAS) await celular.screenshot({ path:process.env.TELAS + '/fila.png' });
  while (!liberar) await new Promise(r => setTimeout(r, 20));
  liberar();
  await item(1).getByText('Foto escolhida pelo Claude. Toque para conferir').waitFor({ timeout:15000 });
  await item(2).getByText('O Claude não achou foto que sirva: nada do tema').waitFor({ timeout:15000 });
  await celular.getByText('O limite do seu plano acabou.').waitFor({ timeout:15000 });
  assert.deepEqual(vistas, ['Matéria 1', 'Matéria 2', 'Matéria 3']);
  assert.equal(await abas[0].locator('#inpModalImagemBoxLegenda').inputValue(), 'Matéria 1 (imagem ilustrativa)');
  assert.equal(await abas[1].locator('[name=image_id]').inputValue(), '');
  assert.equal(await controle.fotosClaude.porConferir(abas[0]), true, 'o lote não envia sozinho');
  assert.equal(await controle.fotosClaude.porConferir(abas[1]), false);
  assert.equal(await item(1).getByRole('button', { name:'Enviar ao site' }).count(), 0);
  if (process.env.TELAS) await celular.screenshot({ path:process.env.TELAS + '/lista.png' });

  await item(1).locator('button').first().click();
  await celular.getByText('Foto escolhida pelo Claude (ilustrativa): Sala de aula genérica.').waitFor();
  if (process.env.TELAS) await celular.screenshot({ path:process.env.TELAS + '/resumo.png' });
  await celular.locator('#p-voltar').click();
  await item(1).getByRole('button', { name:'Enviar ao site' }).click();
  await item(1).waitFor({ state:'detached', timeout:15000 });
  assert.equal(envios, 1);

  // Pelo botão, uma matéria de cada vez.
  await item(3).locator('button').first().click();
  await celular.locator('#fotos-claude').waitFor();
  if (process.env.TELAS) await celular.screenshot({ path:process.env.TELAS + '/foto.png' });
  await celular.locator('#fotos-claude').click();
  while (vistas.length < 4) await new Promise(r => setTimeout(r, 50));
  assert.equal(vistas[3], 'Matéria 3', 'o botão pede só esta matéria');
  assert.deepEqual(erros, []);
});

test('a repetida que ficou sem foto aproveita a que aparece depois', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  const titulos = { 1:'Emplacamentos passam de 3 milhões', 2:'Brasil supera 3 milhões de emplacamentos', 3:'Chuva em Maceió' };
  await contexto.route('http://manual.test/**', rota => {
    const caminho = new URL(rota.request().url()).pathname;
    return caminho.startsWith('/news') ? rota.fulfill({ contentType:'text/html', body:pagina(titulos[caminho.split('/').pop()], titulos[caminho.split('/').pop()] + '.') }) : rota.fulfill({ body:'{}' });
  });
  const abas = [];
  for (const n of [1, 2, 3]) { const aba = await contexto.newPage(); await aba.goto('http://manual.test/news/edit/' + n); abas.push(aba); }
  const chamadas = [];
  const pendentes = criarPendentes({ abas:() => abas, origens:['http://manual.test'], enviarPagina:async () => true,
    lerSituacao:async p => ({ temChapeu:true, temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }),
    escolher:async (materia, buscar, { usadas, soRepetida }) => {
      chamadas.push([materia.titulo, usadas.length, soRepetida]);
      if (usadas.length) return { foto:usadas[0].foto, ilustrativa:usadas[0].ilustrativa, motivo:'Mesma foto.' };
      return { foto:null, motivo:'nada' };
    } });
  const parado = async quantas => { while (chamadas.length < quantas || (await pendentes.pendentes()).some(m => m.andamento || m.esperaClaude || m.conferindo)) await new Promise(r => setTimeout(r, 50)); };
  pendentes.escolherComClaude([abas[0], abas[2]]);
  await parado(2);
  const lista = await pendentes.pendentes();
  // A pessoa escolhe a foto de uma; a repetida acompanha e a outra não muda.
  await pendentes.escolherFoto({ id:lista[1].id, fotoId:'7', nome:'Sala de aula' });
  await parado(3);
  assert.deepEqual(chamadas, [[titulos[1], 0, false], [titulos[3], 0, false], [titulos[1], 1, true]]);
  assert.deepEqual(await Promise.all(abas.map(a => a.locator('[name=image_id]').inputValue())), ['7', '7', '']);
  assert.equal(await abas[0].locator('#inpModalImagemBoxLegenda').inputValue(), titulos[1], 'cada uma com o próprio título');
  assert.equal(await pendentes.fotoDoClaude(abas[0]), true, 'a repetida também espera conferência');
});

test('com a caixa ligada, a matéria que o Claude completa vai sozinha para o site', async t => {
  const navegador = await chromium.launch({ channel:'msedge', headless:true }); t.after(() => navegador.close());
  const contexto = await navegador.newContext();
  await contexto.route('http://manual.test/**', rota => {
    const caminho = new URL(rota.request().url()).pathname, n = caminho.split('/').pop();
    if (!caminho.startsWith('/news')) return rota.fulfill({ body:'{}' });
    return rota.fulfill({ contentType:'text/html', body:n === '2' ? pagina('Matéria 2').replace('value="EDUCAÇÃO"', 'value=""') : pagina('Matéria ' + n) });
  });
  const abas = [];
  for (const n of [1, 2, 3, 4, 5]) { const aba = await contexto.newPage(); await aba.goto('http://manual.test/news/edit/' + n); abas.push(aba); }
  let ligado = true, info = {}; const enviadas = [], registro = [];
  const pendentes = criarPendentes({ abas:() => abas, origens:['http://manual.test'], claudeEnvia:() => ligado, registrarClaude:texto => registro.push(texto),
    aoMudarClaude:novo => { info = novo; },
    enviarPagina:async (aba, informar) => {
      const titulo = await aba.locator('#inp_title').inputValue();
      if (titulo.endsWith('3')) { informar('Categoria a conferir.'); return false; }
      enviadas.push(titulo); await aba.close(); return true;
    },
    lerSituacao:async p => ({ temChapeu:Boolean(await p.locator('#inp_hat').inputValue()), temImagem:Boolean(await p.locator('[name=image_id]').inputValue()) }),
    escolher:async () => ({ foto:{ id:'7', nome:'Sala de aula' }, ilustrativa:true, motivo:'Sala genérica.' }) });
  pendentes.escolherComClaude(abas.slice(0, 3));
  await pendentes.esperarClaude();
  assert.deepEqual(enviadas, ['Matéria 1'], 'só a completa, mesmo com foto ilustrativa');
  assert.deepEqual([info.achadas, info.enviadas, pendentes.enviadasClaude()], [3, 1, 1]);
  await abas[1].getByText('Não foi enviada: Falta o chapéu.').waitFor();
  await abas[2].getByText('Não foi enviada: Categoria a conferir.').waitFor();
  assert.ok(registro.includes('enviou: Matéria 1'));
  assert.equal(await pendentes.fotoDoClaude(abas[1]), true, 'a que ficou espera a conferência');
  // Pedido pelo botão, a pessoa está olhando: não envia.
  const quarta = (await pendentes.pendentes()).find(m => m.titulo === 'Matéria 4');
  await pendentes.pedirClaude({ id:quarta.id });
  await pendentes.esperarClaude();
  // Desligada, tudo volta a esperar.
  ligado = false;
  pendentes.escolherComClaude([abas[4]]);
  await pendentes.esperarClaude();
  assert.deepEqual(enviadas, ['Matéria 1']);
  assert.equal(await abas[4].locator('[name=image_id]').inputValue(), '7');
});
