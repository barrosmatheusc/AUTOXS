const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { criarEnvioAoSite, preencherCampos, formatarData } = require('../preencher-materia');
const { criarPainelManual } = require('../painel-manual');
const { textoParaHtml } = require('../texto-para-html');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
let browser;
before(async()=>{browser=await chromium.launch({channel:'msedge',headless:true});});
after(async()=>{await browser?.close();});
const origem='https://redacao.tribunaweb.com.br';
const publica='https://www.tribunadosertao.com.br/cidades/2026/09/09/4321-rio-largo-tem-possibilidade-de-chuva';
async function esperarPor(condicao,motivo){
 for(let i=0;i<100&&!condicao();i++)await new Promise(r=>setTimeout(r,50));
 assert.ok(condicao(),motivo);
}
const campos={categoria:'Cidades',data:'2026-09-09T16:32:47',titulo:'Rio Largo tem possibilidade de chuva',chapeu:'RADAR CLIMA',bigode:'Mínima de 22°C e máxima de 28°C',autor:'',imagem:'',redacao:'**Rio Largo** — Primeiro parágrafo.\n\nSegundo parágrafo.\n\n| 6h9h | |\n| --- | --- |\n| 22°C | 23°C |\n\n[INMET](https://previsao.inmet.gov.br/)'};
const formulario='<form name="formSave" action="https://redacao.tribunaweb.com.br/news/save" method="post"><select id="inp_category_id" name="category_id"><option value="">Selecione...</option><option value="60">Cidades</option><option value="4">Política</option></select><input id="inp_title" name="title"><input id="inp_hat" name="hat"><input id="inp_subtitle" name="subtitle"><input id="inp_author" name="author"><textarea id="inp_text" name="text" hidden></textarea><a href="#" data-command="source.toggle" onclick="event.preventDefault();const s=document.querySelector(\'.rx-source\'),e=document.querySelector(\'.rx-editor\');if(s.hidden){s.hidden=false;e.hidden=true;s.value=e.innerHTML;}else{e.innerHTML=s.value;document.querySelector(\'#inp_text\').value=s.value;s.hidden=true;e.hidden=false;}">HTML</a><div class="rx-editor" contenteditable="true"></div><textarea class="rx-source" hidden></textarea><input id="inp_publish_date" name="publish_date" onfocus="window.focouData=true"><input name="extra" value="preservar"><button type="submit">Enviar</button></form>';
async function contextoMock(){
 const c=await browser.newContext();let salvamentos=0;const caminhos=[];
 await c.route(/^https?:/, async r=>{
  const u=new URL(r.request().url());caminhos.push(u.pathname);
  // O CMS responde com o aviso de sucesso só depois de um instante, como no site:
  // a confirmação precisa esperar por ele em vez de ler a página na hora do envio.
  if(u.pathname==='/news/save'){salvamentos++;return r.fulfill({contentType:'text/html; charset=utf-8',
   headers:{location:publica},
   body:'<p>Registro salvo</p><script>setTimeout(()=>{const a=document.createElement("div");a.className="alert-success";a.textContent="Matéria salva com sucesso.";document.body.appendChild(a);},300)</script>'});}
  if(u.pathname==='/news/add')return r.fulfill({contentType:'text/html; charset=utf-8',body:formulario.replace('</form>', '<label><input type="checkbox" name="domains[]" value="agreste">Tribuna do Agreste</label><label><input type="checkbox" name="domains[]" value="sertao">Tribuna do Sertão</label></form>')});
  return r.fulfill({contentType:'text/html; charset=utf-8',body:'<a href="#" onclick="event.preventDefault();document.querySelector(\'#posts\').hidden=false">Notícias</a><div id="posts" hidden><a href="#" onclick="event.preventDefault();document.querySelector(\'#add\').hidden=false">Posts</a><a id="add" hidden href="'+origem+'/news/add">Adicionar</a></div>'});
 });
 return {c,salvamentos:()=>salvamentos,caminhos};
}
test('data preserva segundos, rejeita valores inválidos e HTML não executa marcação recebida',()=>{
 assert.equal(formatarData(campos.data),'09/09/2026 16:32:47');
 assert.equal(formatarData('2026-09-09T16:32'),'09/09/2026 16:32:00');
 assert.equal(formatarData(''),'');
 for(const d of ['2026-02-30T16:00','2026-09-09T24:00','2026-09-09T16:99','texto'])assert.throws(()=>formatarData(d));
 const html=textoParaHtml('<script>alert(1)</script>\n\n[clique](javascript:alert(1))\n\n**Rio**');
 assert.doesNotMatch(html,/<script|href="javascript/);assert.match(html,/<strong>Rio<\/strong>/);
 assert.match(textoParaHtml(campos.redacao),/<th>6h<\/th><th>9h<\/th>/);
});
test('preenche na mesma aba, marca os portais e salva apenas com clique manual',async()=>{
 const m=await contextoMock();
 try{
  const preencher=criarEnvioAoSite(m.c,async()=>true);
  const resultado=await preencher({id:'teste-1',campos});
  assert.equal(resultado.envioManual,true);assert.equal(m.salvamentos(),0);
  const p=m.c.pages()[0];
  assert.equal(p.url(),origem+'/news/add');assert.ok(!m.caminhos.includes('/news'));
  const recebido=await p.locator('form').evaluate(f=>Object.fromEntries(new FormData(f)));
  assert.equal(recebido.category_id,'60');assert.equal(recebido.title,campos.titulo);assert.equal(recebido.hat,campos.chapeu);assert.equal(recebido.subtitle,campos.bigode);assert.equal(recebido.author,'');assert.equal(recebido.publish_date,'09/09/2026 16:32:47');assert.equal(recebido.extra,'preservar');assert.equal(recebido.text,textoParaHtml(campos.redacao));
  assert.equal(await p.evaluate(()=>Boolean(window.focouData)),false);
  assert.equal(await p.getByLabel('Tribuna do Agreste').isChecked(),true);
  assert.equal(await p.getByLabel('Tribuna do Sertão').isChecked(),true);
  assert.equal((await preencher({id:'teste-1',campos})).reutilizada,true);assert.equal(m.c.pages().length,1);
  await p.locator('#inp_title').fill('Ajuste feito no site');
  await preencher({id:'teste-1',campos:{...campos,titulo:'Outra revisão'}});
  assert.equal(m.c.pages().length,1);assert.equal(await p.locator('#inp_title').inputValue(),'Outra revisão');
  assert.equal(m.salvamentos(),0);
  await p.getByRole('button',{name:'Enviar',exact:true}).click();
  await p.waitForURL(origem+'/news/save');
  assert.equal(m.salvamentos(),1);
  await preencher({id:'teste-2',campos:{...campos,titulo:'Nova matéria'}});
  assert.equal(m.c.pages().length,1);assert.equal(await p.locator('#inp_title').inputValue(),'Nova matéria');
  assert.equal(m.salvamentos(),1);
 }finally{await m.c.close();}
});
test('categoria sem correspondência não preenche outra por aproximação',async()=>{
 const m=await contextoMock();
 try{const p=await m.c.newPage();await p.goto(origem+'/news/add');await assert.rejects(preencherCampos(p,{...campos,categoria:'Clima e Tempo'}),/não existe/);assert.equal(await p.locator('#inp_category_id').inputValue(),'');assert.equal(await p.locator('#inp_title').inputValue(),'');}finally{await m.c.close();}
});
test('botão envia a revisão atual, impede operação concorrente e orienta o envio manual',async t=>{
 const m=await contextoMock();
 try{
  const pastaCaptura=await fs.mkdtemp(path.join(os.tmpdir(),'autoxs-preencher-fila-'));
  t.after(()=>fs.rm(pastaCaptura,{recursive:true,force:true}));
  let liberar; const espera=new Promise(r=>{liberar=r;});let chamadas=0;
  const acao=criarEnvioAoSite(m.c,async()=>true,undefined,undefined,null,{pastaCaptura});
  const painel=await criarPainelManual(m.c,async()=>{throw Error('Não deve atualizar');},async(dados,log)=>{chamadas++;await espera;return acao(dados,log);});
  const janelaAdicao=m.c.waitForEvent('page');
  await painel.getByRole('button',{name:'Adicionar matérias',exact:true}).click();
  const adicao=await janelaAdicao;
  await adicao.waitForURL('**/adicionar-painel.html');
  assert.ok(adicao,'Adicionar matérias deve abrir a janela própria');
  await adicao.getByLabel('Texto recebido',{exact:true}).fill('Categoria: Cidades\nTítulo: Teste da revisão\nRedação: Corpo da matéria.');
  await adicao.getByRole('button',{name:'Identificar campos',exact:true}).click();
  await adicao.getByRole('button',{name:'Alterar Título',exact:true}).click();
  await adicao.getByRole('textbox',{name:'Título',exact:true}).fill('Título ajustado');
  await adicao.getByRole('button',{name:'Enviar matéria ao site',exact:true}).click();
  // O quadro é liberado na hora; o preenchimento segue em segundo plano.
  await adicao.waitForFunction(()=>document.querySelector('[data-ref=mensagem-identificacao]').textContent.includes('Este quadro já está livre'));
  assert.equal(await adicao.getByLabel('Texto recebido',{exact:true}).inputValue(),'');
  assert.equal((await painel.evaluate(()=>window.atualizarMaterias())).ok,false);
  assert.equal((await adicao.evaluate(()=>window.enviarMateriaAoSite({}))).ok,false);
  liberar();
  await adicao.waitForFunction(()=>document.querySelector('#recado-adicao').textContent.includes('foi preenchida no site'));
  assert.equal(chamadas,1);assert.equal(m.salvamentos(),0);assert.equal(m.c.pages().length,3);
  const formulario=m.c.pages().find(pagina=>pagina.url()===origem+'/news/add');
  assert.ok(formulario,'A matéria deve abrir no formulário do site simulado');
  assert.equal(await formulario.locator('#inp_title').inputValue(),'Título ajustado');
  assert.equal(await adicao.locator('[data-ref=enviar-ao-site]').isEnabled(),true);
 }finally{await m.c.close();}
});

test('permite todos os campos em branco sem escolher categoria nem publicar',async()=>{
 const m=await contextoMock();
 try{
  const p=await m.c.newPage();await p.goto(origem+'/news/add');
  await preencherCampos(p,campos);
  await preencherCampos(p,Object.fromEntries(Object.keys(campos).map(k=>[k,''])));
  for(const id of ['inp_category_id','inp_title','inp_hat','inp_subtitle','inp_author','inp_publish_date']) {
   assert.equal(await p.locator('#'+id).inputValue(),'');
  }
  assert.equal((await p.locator('.rx-editor').innerText()).trim(),'');
  assert.equal(await p.getByLabel('Tribuna do Agreste').isChecked(),true);
  assert.equal(await p.getByLabel('Tribuna do Sertão').isChecked(),true);
  assert.equal(m.salvamentos(),0);
 }finally{await m.c.close();}
});

test('postagem feita durante o preparo da foto não fica fora dos Links',async t=>{
 const m=await contextoMock();
 try{
  const pastaCaptura=await fs.mkdtemp(path.join(os.tmpdir(),'autoxs-postagem-foto-'));
  t.after(()=>fs.rm(pastaCaptura,{recursive:true,force:true}));
  const eventos=[];
  // A escolha da foto no CMS pode demorar: aqui o operador posta a matéria
  // enquanto ela acontece, antes de o preenchimento terminar.
  const prepararFotos=async aba=>{
   await aba.getByRole('button',{name:'Enviar',exact:true}).click();
   await aba.waitForURL(origem+'/news/save');
   return {};
  };
  const preencher=criarEnvioAoSite(m.c,async()=>true,prepararFotos,undefined,async evento=>{eventos.push(evento);},{pastaCaptura});
  await preencher({id:'postada-durante-a-foto',campos});
  await esperarPor(()=>eventos.some(evento=>evento.tipo==='concluido'),'A postagem feita durante o preparo da foto precisa ser registrada.');
  const concluido=eventos.find(evento=>evento.tipo==='concluido');
  assert.equal(m.salvamentos(),1);
  assert.equal(concluido.id,'postada-durante-a-foto');
  assert.equal(concluido.urlOriginal,publica);
  assert.equal(concluido.campos.titulo,campos.titulo);
 }finally{await m.c.close();}
});

test('matéria à espera de postagem mantém a aba e é registrada depois',async t=>{
 const m=await contextoMock();
 try{
  const pastaCaptura=await fs.mkdtemp(path.join(os.tmpdir(),'autoxs-espera-postagem-'));
  t.after(()=>fs.rm(pastaCaptura,{recursive:true,force:true}));
  const eventos=[];
  const preencher=criarEnvioAoSite(m.c,async()=>true,undefined,undefined,async evento=>{eventos.push(evento);},{pastaCaptura});
  await preencher({id:'primeira',campos});
  const primeira=m.c.pages().find(pagina=>pagina.url()===origem+'/news/add');
  await preencher({id:'segunda',campos:{...campos,titulo:'Segunda matéria do mesmo painel'}});
  // A primeira não foi postada: continua aberta e preenchida em sua própria aba.
  assert.equal(m.c.pages().filter(pagina=>pagina.url()===origem+'/news/add').length,2);
  assert.equal(await primeira.locator('#inp_title').inputValue(),campos.titulo);
  await primeira.getByRole('button',{name:'Enviar',exact:true}).click();
  await primeira.waitForURL(origem+'/news/save');
  await esperarPor(()=>eventos.some(evento=>evento.tipo==='concluido'),'Postar a matéria que ficou esperando precisa ser registrado.');
  const concluido=eventos.find(evento=>evento.tipo==='concluido');
  assert.equal(concluido.id,'primeira');
  assert.equal(concluido.urlOriginal,publica);
  assert.equal(m.salvamentos(),1);
 }finally{await m.c.close();}
});

test('título enviado ao site não leva o prefixo ATUALIZAÇÃO', () => {
  const { removerPrefixoAtualizacao } = require('../preencher-materia');
  assert.equal(removerPrefixoAtualizacao('ATUALIZAÇÃO — CRB contrata Ítalo Rodrigues como executivo de futebol'),
    'CRB contrata Ítalo Rodrigues como executivo de futebol');
  assert.equal(removerPrefixoAtualizacao('Atualização - Polícia relata'), 'Polícia relata');
  assert.equal(removerPrefixoAtualizacao('Atualização de cadastro termina hoje'), 'Atualização de cadastro termina hoje');
});
