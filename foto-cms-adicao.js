const { ehIlustrativa, legendaDoTitulo } = require('./legenda-ilustrativa');
const fs = require('node:fs/promises');
const path = require('node:path');
const { buscarFotoLocal } = require('./foto-local');

const ORIGEM = 'https://redacao.tribunaweb.com.br';
const URL_ADICIONAR = `${ORIGEM}/news/add`;
const URL_UPLOAD = 'https://redacao.tribunaweb.com.br/images/save';
const ESPERA = 20_000;
const ESPERA_UPLOAD = 180_000;
const ESPERA_INICIO_UPLOAD = 8_000;
const SEL = Object.freeze({
  campoArquivo:'#datatableMultipleUploadImages', cartao:'.dt-card-item', idDaMidia:'input[name="image_id"]',
  filtro:'#system_datatable_wrapper .dataTables_filter input', informacao:'#system_datatable_wrapper .dataTables_info',
  tituloCartao:'.card-title-item',
  modalImagem:'#inpModalImagemBox', legenda:'#inpModalImagemBoxLegenda', credito:'#inpModalImagemBoxCreditos',
  padrao:'#inpModalImagemBoxUpdateGlobal', lapis:'form .card button[data-type="image"]', salvar:'button.btn-success'
});

const falha = (etapa, mensagem, extra = {}) => ({ ok:false, etapa, mensagem, publicada:false, ...extra });
const normalizar = valor => String(valor || '').normalize('NFC').replace(/\s+/g, ' ').trim();

function caminhoRealDaImagem(valor) {
  const texto = String(valor || '');
  const real = /(https?:\/\/[^/]+\/images\/[^"'\s]+)$/i.exec(texto);
  return real ? real[1] : texto;
}

function miniaturaSegura(valor) {
  try {
    const url = new URL(String(valor || ''));
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function extrairIdentidade(resposta) {
  const achados={id:null,caminho:null};
  const visitar=valor=>{
    if (valor == null) return;
    if (Array.isArray(valor)) return valor.forEach(visitar);
    if (typeof valor === 'object') return Object.entries(valor).forEach(([chave,item])=>{
      if (/^(?:id|image_id|imageId)$/i.test(chave) && /^\d+$/.test(String(item))) achados.id ||= String(item);
      visitar(item);
    });
    const texto=String(valor);
    const caminho=texto.match(/(?:https?:\/\/[^\s"']+)?(\/images\/[^\s"']+)/i);
    if (caminho) achados.caminho ||= caminho[1];
  };
  visitar(resposta); return achados;
}

async function abrirAcervo(aba) {
  const dialog=aba.getByRole('dialog',{name:/Imagem de Destaque/i});
  if (!await dialog.isVisible().catch(()=>false)) {
    const mais=aba.getByRole('button',{name:'+',exact:true});
    if (await mais.count()<2) return falha('abrir-acervo','Não encontrei os botões de Imagem de Destaque.');
    await mais.first().click();
    if (!await dialog.waitFor({state:'visible',timeout:ESPERA}).then(()=>true,()=>false)) return falha('abrir-acervo','O banco de imagens não abriu.');
  }
  return {ok:true,dialog};
}

async function lerImageId(aba) {
  const campo=aba.locator(SEL.idDaMidia);
  if (await campo.count()<1) return null;
  const id=await campo.first().inputValue().catch(()=>'');
  return id && id!=='0' ? id : null;
}

async function lerCartoes(dialog) {
  const locator=dialog.locator(SEL.cartao);
  if (typeof locator.evaluateAll !== 'function') return [];
  return locator.evaluateAll((cartoes, seletorTitulo) => cartoes
    .filter(cartao => Boolean(cartao.getClientRects().length))
    .map(cartao => {
      const imagem=cartao.querySelector('img');
      return { id:String(cartao.getAttribute('data-id') || ''),
        nome:String(cartao.querySelector(seletorTitulo)?.textContent || '').replace(/\s+/g,' ').trim(),
        url:String(imagem?.currentSrc || imagem?.src || '') };
    }).filter(item=>/^\d+$/.test(item.id)), SEL.tituloCartao);
}

// Acompanha as consultas da galeria (/images/datatable) feitas depois de um filtro.
function acompanharConsultas(pagina) {
  const abertas=new Set(); let iniciou=false;
  const daGaleria=r=>/\/datatable\/?$/.test(new URL(r.url()).pathname);
  const aoPedir=r=>{ if (daGaleria(r)) { iniciou=true; abertas.add(r); } };
  const aoTerminar=r=>abertas.delete(r);
  pagina.on('request',aoPedir); pagina.on('requestfinished',aoTerminar); pagina.on('requestfailed',aoTerminar);
  return {
    async concluir(limite) {
      // Repetir o mesmo termo não gera consulta; por isso a espera curta.
      const inicio=Date.now()+1200;
      while(!iniciou && Date.now()<inicio) await pagina.waitForTimeout(100);
      while(abertas.size && Date.now()<limite) await pagina.waitForTimeout(100);
    },
    parar() { pagina.off('request',aoPedir); pagina.off('requestfinished',aoTerminar); pagina.off('requestfailed',aoTerminar); }
  };
}

async function filtrarAcervo(dialog, termo) {
  const filtro=dialog.locator(SEL.filtro);
  if (typeof filtro.count !== 'function') return;
  if (await filtro.count().catch(()=>0)!==1) return;
  const limite=Date.now()+ESPERA;
  const consulta=acompanharConsultas(dialog.page());
  try {
    await filtro.fill(String(termo || ''));
    await filtro.press('Enter');
    // A busca é feita no servidor: sem esperar a resposta, a lista antiga
    // parada na tela seria tomada como o resultado novo.
    await consulta.concluir(limite);
  } finally { consulta.parar(); }
  let marca=''; let iguais=0;
  while(Date.now()<limite) {
    const atual=JSON.stringify(await lerCartoes(dialog));
    if (atual===marca) iguais++; else { marca=atual; iguais=0; }
    if (iguais>=2) return;
    await dialog.page().waitForTimeout(350);
  }
}

async function listarFotosAcervo(aba, termo='') {
  const acervo=await abrirAcervo(aba); if(!acervo.ok) return acervo;
  await filtrarAcervo(acervo.dialog,normalizar(termo));
  const itens=(await lerCartoes(acervo.dialog)).slice(0,100)
    .map(item=>({...item,url:miniaturaSegura(item.url)}));
  return {ok:true,itens,termo:normalizar(termo),publicada:false};
}

async function localizarCartaoPorId(dialog,id,nome='') {
  let cartao=dialog.locator(`${SEL.cartao}[data-id="${String(id).replace(/"/g,'')}"]`);
  const primeiro=typeof cartao.first==='function'?cartao.first():cartao;
  if (await cartao.count()===1 && await primeiro.isVisible?.().catch(()=>true)!==false) return primeiro;
  await filtrarAcervo(dialog,nome || id);
  cartao=dialog.locator(`${SEL.cartao}[data-id="${String(id).replace(/"/g,'')}"]`);
  return await cartao.count()===1 ? (typeof cartao.first==='function'?cartao.first():cartao) : null;
}

// O painel "Sugestões de busca" flutua sobre a galeria e pode cobrir a foto.
async function clicarSobAjuda(dialog, alvo) {
  const ajuda=dialog.locator('#manual-ajuda-fotos');
  const deixarPassar=valor=>typeof ajuda.evaluateAll==='function'
    ? ajuda.evaluateAll((paineis,v)=>paineis.forEach(p=>{p.style.pointerEvents=v;}),valor).catch(()=>{}) : null;
  await deixarPassar('none');
  try { await alvo.click({timeout:ESPERA}); }
  finally { await deixarPassar(''); }
}

async function selecionarPorId(aba, dialog, id, {nome=''}={}) {
  if (!/^\d+$/.test(String(id||''))) return falha('localizar-imagem','O ID da fotografia não é válido.');
  const cartao=await localizarCartaoPorId(dialog,id,nome);
  if (!cartao) return falha('localizar-imagem',`A mídia ${id} não ficou única no banco de imagens.`);
  const anterior=await lerImageId(aba);
  await clicarSobAjuda(dialog,cartao.locator('img').first());
  await dialog.waitFor({state:'hidden',timeout:ESPERA}).catch(()=>{});
  const final=await lerImageId(aba);
  if (!final || final!==String(id)) return falha('confirmar-imagem',`O formulário não confirmou o image_id ${id}.`,{imageId:final,anterior});
  return {ok:true,estado:'selecionada',imageId:final,publicada:false,reutilizada:anterior===final};
}

const mesmoNome=(a,b)=>normalizar(a).localeCompare(normalizar(b),'pt-BR',{sensitivity:'base'})===0;

// Procura a imagem recém-enviada pelo nome até ela aparecer na galeria. Outras
// buscas (do próprio site ou da ajuda de fotos) podem trocar o filtro no meio.
async function procurarPeloNome(dialog,nome) {
  const filtro=dialog.locator(SEL.filtro);
  const limite=Date.now()+ESPERA;
  await filtrarAcervo(dialog,nome);
  for(;;) {
    const itens=await lerCartoes(dialog);
    const exatos=itens.filter(item=>mesmoNome(item.nome,nome));
    if (exatos.length || Date.now()>=limite) return {itens,exatos};
    await dialog.page().waitForTimeout(400);
    if (await filtro.count()===1 && await filtro.inputValue()!==nome) await filtrarAcervo(dialog,nome);
  }
}

async function encontrarEnviada(dialog,identidade,nomeArquivo,{legenda='',anteriores=new Set()}={}) {
  if (identidade.id) {
    const direto=dialog.locator(`${SEL.cartao}[data-id="${identidade.id}"]`);
    if (typeof direto.count==='function' && await direto.count()===1)
      return {id:identidade.id,nome:nomeArquivo||'',url:''};
  }
  let itens=await lerCartoes(dialog);
  if (identidade.id) {
    let exatos=itens.filter(item=>item.id===identidade.id);
    if (exatos.length!==1) {
      await filtrarAcervo(dialog,nomeArquivo || identidade.id);
      itens=await lerCartoes(dialog); exatos=itens.filter(item=>item.id===identidade.id);
    }
    if (exatos.length===1) return exatos[0];
  }
  if (identidade.caminho) {
    const alvo=caminhoRealDaImagem(identidade.caminho);
    const porCaminho=itens.filter(item=> {
      const atual=caminhoRealDaImagem(item.url);
      return atual.endsWith(alvo) || alvo.endsWith(atual);
    });
    if (porCaminho.length===1) return porCaminho[0];
    if (porCaminho.length>1) return null;
  }
  if (nomeArquivo) {
    // Quando o site já tem a mesma foto, ele não cria outra: devolve a legenda da existente.
    const nome=legenda || nomeArquivo;
    const {itens:achados,exatos}=await procurarPeloNome(dialog,nome);
    if (exatos.length) return exatos.length===1 ? exatos[0] : null;
    // Sem nome igual, só aceita uma imagem única que não estava na lista antes do envio.
    if (achados.length===1 && !anteriores.has(achados[0].id)) return achados[0];
  }
  return null;
}

// O banco abre antes de terminar de carregar, e só depois o site passa a
// escutar o campo de arquivo. Foto entregue cedo demais se perde em silêncio.
async function esperarAcervoCarregar(aba, dialog) {
  const limite=Date.now()+ESPERA;
  while(Date.now()<limite) {
    if ((await lerCartoes(dialog)).length) return;
    // Uma busca sem resultado também conta como carregada.
    const info=dialog.locator(SEL.informacao);
    if (typeof info.count !== 'function') return;
    if (await info.count() && /\d/.test(await info.first().textContent().catch(()=>''))) return;
    await aba.waitForTimeout(200);
  }
}

// Entrega o arquivo e confere se o site começou a enviá-lo. Só repete quando
// nenhum envio partiu; assim a mesma foto nunca vai duas vezes.
async function entregarArquivo(aba, campo, caminhoLocal) {
  for (let tentativa=0;tentativa<3;tentativa++) {
    if (tentativa) await campo.setInputFiles([]);
    const partiu=aba.waitForRequest(r=>r.method()==='POST'&&r.url().startsWith(URL_UPLOAD),{timeout:ESPERA_INICIO_UPLOAD})
      .then(()=>true,()=>false);
    await campo.setInputFiles(caminhoLocal);
    if (await partiu) return true;
  }
  return false;
}

async function enviarESelecionar(aba, caminhoLocal) {
  if (!path.isAbsolute(caminhoLocal)) return falha('upload','O caminho da fotografia não é absoluto.');
  if (!(await fs.stat(caminhoLocal).catch(()=>null))?.isFile())
    return falha('upload','A fotografia não está mais disponível na pasta configurada.');
  const acervo=await abrirAcervo(aba); if(!acervo.ok) return acervo;
  await esperarAcervoCarregar(aba,acervo.dialog);
  const campo=aba.locator(SEL.campoArquivo);
  if (await campo.count()!==1) return falha('upload',`O campo ${SEL.campoArquivo} não foi encontrado.`);
  const anteriores=new Set((await lerCartoes(acervo.dialog)).map(item=>item.id));
  let retorno=null;
  const resposta=aba.waitForResponse(r=>r.request().method()==='POST'&&r.url().startsWith(URL_UPLOAD),{timeout:ESPERA_UPLOAD})
    .then(async r=>{let corpo;try{corpo=await r.json();}catch{corpo=await r.text().catch(()=>'');}retorno={status:r.status(),corpo};},()=>{});
  if (!await entregarArquivo(aba,campo,caminhoLocal))
    return falha('upload','O site não começou a receber a fotografia.');
  await resposta;
  if (!retorno) return falha('upload','O CMS não confirmou o upload da fotografia.');
  if (retorno.status>=400) return falha('upload',`O CMS recusou o upload (HTTP ${retorno.status}).`);
  const identidade=extrairIdentidade(retorno.corpo);
  const encontrada=await encontrarEnviada(acervo.dialog,identidade,path.basename(caminhoLocal),
    {legenda:normalizar(retorno.corpo?.caption),anteriores});
  if (!encontrada) return falha('identificar-upload','O upload foi recebido, mas a imagem criada não ficou identificada de forma única. Selecione-a manualmente.',{respostaStatus:retorno.status});
  const selecao=await selecionarPorId(aba,acervo.dialog,encontrada.id,{nome:encontrada.nome});
  return selecao.ok?{...selecao,arquivo:path.basename(caminhoLocal),
    identificadaPor:identidade.id?'id-da-resposta':identidade.caminho?'caminho-da-resposta':'nome-exato'}:selecao;
}

function metadadosPlanejados(campos) {
  const clima=campos.tipoRadar==='clima';
  return { legenda:clima ? legendaDoTitulo(String(campos.titulo||'').trim(),ehIlustrativa(campos.legendaImagem)) : String(campos.legendaImagem||campos.titulo||'').trim(),
    credito:String(campos.creditoImagem||'').trim() || null, preservarCredito:!String(campos.creditoImagem||'').trim(), atualizarGlobal:false };
}

function metadadosInformados(campos) {
  const legenda=String(campos?.legendaImagem||'').trim() || null;
  const credito=String(campos?.creditoImagem||'').trim() || null;
  return {legenda,credito,preservarLegenda:!legenda,preservarCredito:!credito,atualizarGlobal:true};
}

async function aguardarSelecaoManual(aba, dialog, imageIdAnterior=null) {
  const resultado=await dialog.evaluate((modal,{seletorId,anterior})=>new Promise(resolve=>{
    let concluido=false;
    // Removido do DOM também conta como fechado (alguns modais são destruídos ao confirmar).
    const estaVisivel=()=>modal.isConnected && !modal.hidden && modal.getAttribute('aria-hidden')!=='true' &&
      getComputedStyle(modal).display!=='none' && getComputedStyle(modal).visibility!=='hidden';
    const finalizar=()=>{
      if(concluido || estaVisivel()) return;
      concluido=true; observador.disconnect(); clearInterval(verificacao);
      modal.removeEventListener('close',finalizar);
      modal.removeEventListener('hidden.bs.modal',finalizar);
      const campo=document.querySelector(seletorId);
      const imageId=String(campo?.value||'').trim() || null;
      resolve({imageId,selecionada:Boolean(imageId && imageId!==anterior)});
    };
    const observador=new MutationObserver(finalizar);
    // Rede de segurança: confere a cada meio segundo se o modal sumiu.
    const verificacao=setInterval(finalizar,500);
    observador.observe(modal,{attributes:true,attributeFilter:['hidden','class','style','aria-hidden']});
    modal.addEventListener('close',finalizar,{once:true});
    modal.addEventListener('hidden.bs.modal',finalizar,{once:true});
    finalizar();
  }),{seletorId:SEL.idDaMidia,anterior:imageIdAnterior});
  if(!resultado.selecionada) return falha('selecao-manual','A seleção manual da fotografia foi cancelada ou não foi confirmada pelo CMS.',
    {imageId:resultado.imageId,anterior:imageIdAnterior});
  return {ok:true,estado:'selecionada-manualmente',imageId:resultado.imageId,publicada:false,reutilizada:false};
}

// Lê a legenda e o crédito na janela "Atualizar Dados da Imagem" e fecha sem
// salvar. Devolve null quando não dá para ler; nada é alterado no site.
async function lerDadosFoto(aba, { espera = 0 } = {}) {
  const modal = aba.locator('#inpModalImagemBox');
  const lapis = aba.locator('form .card button[data-type="image"]');
  // Janela já aberta: alguém está mexendo nela no computador.
  if (await lapis.count() !== 1 || await modal.isVisible()) return null;
  const abriu = await lapis.click({ timeout:5000 }).then(() => modal.waitFor({ state:'visible', timeout:10000 })).then(() => true, () => false);
  if (!abriu) return null;
  try {
    const ler = async () => ({ legenda:(await modal.locator('#inpModalImagemBoxLegenda').inputValue({ timeout:2000 })).trim(),
      credito:(await modal.locator('#inpModalImagemBoxCreditos').inputValue({ timeout:2000 })).trim() });
    // Na conferência, o texto recém-digitado pode ainda estar no campo.
    if (espera) await aba.waitForTimeout(espera);
    let lido = await ler();
    // O site pode preencher os campos um instante depois de abrir a janela.
    for (let i = 0; i < 4 && !(lido.legenda && lido.credito); i++) { await aba.waitForTimeout(250); lido = await ler(); }
    return lido;
  } catch { return null; }
  finally { await fecharSemSalvar(modal); }
}

async function fecharSemSalvar(modal) {
  const fechar = modal.locator('button.btn-close, [data-bs-dismiss="modal"], [data-dismiss="modal"], button')
    .filter({ hasNotText:/salvar/i }).and(modal.locator('.btn-close, [data-bs-dismiss="modal"], [data-dismiss="modal"], :text-matches("^\\s*(cancelar|fechar|close)\\s*$", "i")'));
  // Durante a animação de abertura o site ignora o clique; por isso repete.
  for (let i = 0; i < 5; i++) {
    await fechar.first().click({ timeout:1500 }).catch(() => {});
    if (await modal.waitFor({ state:'hidden', timeout:1000 }).then(() => true, () => false)) return;
  }
  throw new Error('A janela de legenda da foto ficou aberta no computador. Feche-a sem salvar e tente de novo.');
}

async function editarMetadadosLocais(aba, metadados, { permitir = true } = {}) {
  if (!permitir) return falha('metadados-bloqueados','Legenda e crédito não foram alterados porque a edição local está desativada.',{planejados:metadados});
  const legendaPretendida=normalizar(metadados?.legenda);
  const creditoPretendido=normalizar(metadados?.credito);
  if (!legendaPretendida && !creditoPretendido) return falha('metadados','Não há legenda nem crédito informado para aplicar à fotografia.');
  const imageIdAntes=await lerImageId(aba);
  if (!imageIdAntes) return falha('metadados','O formulário não confirmou uma imagem de destaque antes da legenda.');
  const lapis=aba.locator(SEL.lapis);
  if (await lapis.count()!==1) return falha('metadados','O botão de edição da imagem não ficou único.');
  await lapis.waitFor({state:'visible',timeout:ESPERA});
  await lapis.click({timeout:ESPERA});
  const modal=aba.locator(SEL.modalImagem);
  if (!await modal.waitFor({state:'visible',timeout:ESPERA}).then(()=>true,()=>false)) return falha('metadados','O modal da imagem não abriu.');
  const legenda=modal.locator(SEL.legenda), credito=modal.locator(SEL.credito), global=modal.locator(SEL.padrao);
  if (legendaPretendida && await legenda.count()!==1) return falha('metadados','O campo de legenda não foi encontrado.');
  const anteriores={legenda:await legenda.count()===1?await legenda.inputValue():null,
    credito:await credito.count()===1?await credito.inputValue():null};
  let legendaFinal=anteriores.legenda;
  if (legendaPretendida) { await legenda.fill(legendaPretendida); legendaFinal=legendaPretendida; }
  let creditoFinal=anteriores.credito;
  if (creditoPretendido) {
    if (await credito.count()!==1) return falha('metadados','Foi informado um crédito, mas o campo de créditos não foi encontrado.');
    await credito.fill(creditoPretendido); creditoFinal=creditoPretendido;
  }
  // O site pode preencher a janela um instante depois e apagar o que foi escrito.
  for (let i=0;i<2;i++) {
    await aba.waitForTimeout(250);
    if (legendaPretendida && await legenda.inputValue()!==legendaPretendida) await legenda.fill(legendaPretendida);
    if (creditoPretendido && await credito.inputValue()!==creditoPretendido) await credito.fill(creditoPretendido);
  }
  // A seleção manual autoriza tornar os dados informados o padrão da mídia.
  // Uploads e escolhas automáticas continuam locais e passam atualizarGlobal=false.
  if (metadados.atualizarGlobal) {
    if (await global.count()!==1) return falha('metadados','A opção de definir legenda e créditos como padrão não foi encontrada.');
    if (!await global.isChecked()) await global.check();
    if (!await global.isChecked()) return falha('metadados','O CMS não confirmou a marcação dos metadados como padrão.');
  } else if (await global.count()===1 && await global.isChecked()) await global.uncheck();
  const salvar=modal.locator(SEL.salvar).filter({hasText:/^\s*Salvar\s*$/});
  if (await salvar.count()!==1) return falha('metadados','O botão Salvar da imagem não foi encontrado.');
  let status=null;
  const resposta=aba.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/images/save',{timeout:ESPERA})
    .then(r=>{status=r.status();},()=>{});
  await salvar.click();
  const fechou=await modal.waitFor({state:'hidden',timeout:ESPERA}).then(()=>true,()=>false);
  // Só a mudança do padrão da foto sempre passa pelo servidor. A desta matéria
  // pode ficar guardada na própria página até o envio, sem resposta nenhuma.
  if (metadados.atualizarGlobal) await resposta;
  else await Promise.race([resposta,aba.waitForTimeout(1500)]);
  if (!fechou) await fecharSemSalvar(modal).catch(()=>{});
  const imageIdDepois=await lerImageId(aba);
  let confirmado=fechou && status!==null && status<400;
  if (fechou && status===null && !metadados.atualizarGlobal) {
    // Sem resposta para conferir, reabre a janela e lê o que ficou.
    const ficou=await lerDadosFoto(aba,{espera:1000});
    confirmado=Boolean(ficou) && (!legendaPretendida || normalizar(ficou.legenda)===legendaPretendida) &&
      (!creditoPretendido || normalizar(ficou.credito)===creditoPretendido);
  }
  if (!confirmado) return falha('metadados','O site não confirmou a legenda e o crédito da foto'+(status>=400?` (erro ${status})`:'')+'.',{status,fechou});
  if (imageIdDepois!==imageIdAntes) return falha('metadados','A imagem de destaque mudou durante a edição dos metadados.',{imageIdAntes,imageIdDepois});
  const globalConfirmado=metadados.atualizarGlobal ? await global.isChecked() : false;
  if (metadados.atualizarGlobal && !globalConfirmado)
    return falha('metadados','O CMS salvou os dados, mas a opção de padrão não permaneceu marcada.',{imageId:imageIdDepois});
  return {ok:true,estado:'metadados-confirmados',legenda:legendaFinal,credito:creditoFinal,
    anterior:anteriores,atualizarGlobal:Boolean(metadados.atualizarGlobal),globalConfirmado,imageId:imageIdDepois,publicada:false};
}

function localizarFotoClima(preferencias, campos) {
  if (campos.tipoRadar!=='clima') return null;
  const cidade=String(campos.cidade||'').trim();
  if (!cidade) return null;
  const entrada=Object.entries(preferencias.fotosClima||{}).find(([nome])=>nome.localeCompare(cidade,'pt-BR',{sensitivity:'base'})===0);
  return entrada ? {cidade:entrada[0],...entrada[1]} : null;
}

function criarPreparadorFotos(preferenciasLocais, { permitirMetadados = true } = {}) {
  return async (aba, entrada, log=async()=>{}) => {
    const campos=entrada.campos||{};
    const preferencias=await preferenciasLocais.ler();
    // A foto anexada pelo operador vale mais que a foto padrão da cidade.
    const padrao=entrada.fotoEscolhida ? null : localizarFotoClima(preferencias,campos);
    let selecao;
    if (entrada.fotoBanco) {
      await log('Selecionando a fotografia escolhida no banco de imagens…');
      const acervo=await abrirAcervo(aba); if(!acervo.ok) return {estado:'foto-pendente',avisos:[acervo.mensagem]};
      selecao=await selecionarPorId(aba,acervo.dialog,entrada.fotoBanco.id,{nome:entrada.fotoBanco.nome});
    } else if (padrao) {
      await log(`Selecionando fotografia padrão de ${padrao.cidade}…`);
      const acervo=await abrirAcervo(aba); if(!acervo.ok) return {estado:'foto-pendente',avisos:[acervo.mensagem]};
      selecao=await selecionarPorId(aba,acervo.dialog,padrao.id,{nome:padrao.nome});
    } else {
      let caminho=entrada.fotoCaminho||null;
      let buscaPendente=null;
      if (!caminho && campos.imagemNome && preferencias.buscarFotosAutomaticamente!==false) {
        await log('Procurando a fotografia na pasta configurada…');
        const busca=await buscarFotoLocal({pasta:preferencias.pastaFotos,nomeEsperado:campos.imagemNome,ativa:true});
        if (busca.estado==='encontrada') caminho=busca.escolhida.caminho;
        else buscaPendente=busca;
      }
      if (!caminho && entrada.semEsperaDeFoto)
        return {estado:'sem-foto-automatica',avisos:['Escolha a foto na tela Pendentes do celular.']};
      if (!caminho) {
        const informados=metadadosInformados(campos);
        if (!informados.legenda && !informados.credito)
          return {estado:buscaPendente?'foto-pendente':'sem-foto-automatica',
            avisos:buscaPendente?[buscaPendente.motivo||'FOTO PENDENTE.']:(campos.imagemNome?['FOTO PENDENTE — escolha a imagem manualmente.']:[]),
            ...(buscaPendente?{busca:buscaPendente}:{})};
        await log('Escolha a fotografia no banco de imagens; a legenda e os créditos informados serão aplicados após a confirmação…');
        const anterior=await lerImageId(aba);
        const acervo=await abrirAcervo(aba);
        if(!acervo.ok) return {estado:'foto-pendente',avisos:[acervo.mensagem],diagnostico:acervo};
        await aba.bringToFront();
        selecao=await aguardarSelecaoManual(aba,acervo.dialog,anterior);
        if(!selecao.ok) return {estado:'foto-pendente',avisos:[selecao.mensagem],diagnostico:selecao};
        const edicao=await editarMetadadosLocais(aba,informados,{permitir:permitirMetadados});
        const avisos=[]; if(!edicao.ok) avisos.push(edicao.mensagem);
        return {estado:edicao.ok?'foto-e-metadados-confirmados':'foto-confirmada-metadados-pendentes',
          imageId:selecao.imageId,metadados:edicao.ok?edicao:null,avisos,publicada:false,selecaoManual:true};
      }
      await log('Enviando e confirmando a fotografia…'); selecao=await enviarESelecionar(aba,caminho);
    }
    if (!selecao.ok) return {estado:'foto-pendente',avisos:[selecao.mensagem],diagnostico:selecao};
    const metadados=metadadosPlanejados(campos);
    const edicao=await editarMetadadosLocais(aba,metadados,{permitir:permitirMetadados});
    const avisos=[];
    if (!edicao.ok) avisos.push(edicao.mensagem);
    return {estado:edicao.ok?'foto-e-metadados-confirmados':'foto-confirmada-metadados-pendentes',imageId:selecao.imageId,
      metadados:edicao.ok?edicao:null,avisos,publicada:false};
  };
}

function criarSeletorFotosCms({criarAba,garantirLogin}) {
  let aba=null, fila=Promise.resolve();
  async function obterAba() {
    if (!aba || aba.isClosed()) aba=await criarAba();
    if (!aba.url().startsWith(URL_ADICIONAR)) {
      await aba.goto(ORIGEM,{waitUntil:'domcontentloaded'});
      if (!await garantirLogin(aba)) throw new Error('Faça login no CMS para consultar o banco de imagens.');
      await aba.goto(URL_ADICIONAR,{waitUntil:'domcontentloaded'});
      await aba.locator('#inp_title').waitFor({state:'visible',timeout:ESPERA});
    }
    return aba;
  }
  return {
    // Uma consulta por vez: todas usam a mesma aba.
    usar(tarefa) {
      const consulta=fila.then(async()=>tarefa(await obterAba()));
      fila=consulta.catch(()=>{});
      return consulta;
    },
    async buscar(termo) { return listarFotosAcervo(await obterAba(),termo); },
    async encerrar() { if (aba && !aba.isClosed()) await aba.close().catch(()=>{}); aba=null; }
  };
}

module.exports={criarPreparadorFotos,criarSeletorFotosCms,enviarESelecionar,selecionarPorId,extrairIdentidade,
  metadadosPlanejados,metadadosInformados,editarMetadadosLocais,lerDadosFoto,aguardarSelecaoManual,
  localizarFotoClima,listarFotosAcervo,abrirAcervo,lerImageId,SEL};
