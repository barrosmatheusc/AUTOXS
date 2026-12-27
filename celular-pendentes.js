// Matérias pendentes no celular: só o que falta (foto, depois chapéu), o resumo
// e o envio. Trabalha nas abas do site que já estão abertas no computador.
const { createHash } = require('node:crypto');
const { buscarFotos, escolherFoto, enviarFoto, lerTitulo, lerDadosFoto } = require('./celular-fotos');
const { ehIlustrativa, legendaDoTitulo } = require('./legenda-ilustrativa');
const { escolherComClaude, possiveisRepetidas } = require('./escolha-claude');
const { lerImageId, editarMetadadosLocais } = require('./foto-cms-adicao');
const { criarMiniaturas, urlDaImagem } = require('./celular-imagem');
const { sugerirChapeus } = require('./sugestoes-chapeu');
const { textoParaHtml } = require('./texto-para-html');
const { avisarNaAba } = require('./aviso-claude');

const ORIGENS = ['https://redacao.tribunaweb.com.br'];
const CAMPOS = { chapeu:'#inp_hat, input[name="hat"]', titulo:'#inp_title, input[name="title"]',
  bigode:'#inp_subtitle, input[name="subtitle"], textarea[name="subtitle"]', autor:'#inp_author, input[name="author"]' };
const CATEGORIA = '#inp_category_id, select[name="category_id"]';

// O registro técnico do navegador não ajuda quem está no celular.
function mensagemSimples(erro) {
  const texto = String(erro?.message || '');
  if (!/Call log:|Timeout \d+ms|locator\.|page\.|\u001b/i.test(texto)) return texto || 'Não foi possível concluir.';
  console.warn('[AUTOXS] Celular: ' + texto);
  return 'O site demorou a responder no computador. Tente de novo.';
}

const ROTULOS = { escolherFoto:'Colocando a foto', enviarFoto:'Enviando a foto', salvar:'Salvando', enviar:'Enviando ao site' };
const GUARDAR_AVISO = 5 * 60 * 1000;
const ESPERA_CONFERENCIA = 25_000;
const CONFERENCIAS_JUNTAS = 4;
// Matéria aberta há pouco no celular: o Claude não passa na frente da pessoa.
const EM_USO = 3 * 60 * 1000;
const noPrazo = (tarefa, ms, padrao) => {
  let relogio;
  return Promise.race([tarefa, new Promise(pronto => { relogio = setTimeout(pronto, ms, padrao); })]).finally(() => clearTimeout(relogio));
};

function criarPendentes({ abas, lerSituacao, enviarPagina, origens = ORIGENS, escolher = escolherComClaude, registrarClaude = () => {},
  // Ligado pelo operador: completar a matéria pelo celular já a envia ao site.
  envioSozinho = () => false,
  // Ligado pelo operador: a matéria que o Claude completar com a foto já é enviada.
  claudeEnvia = () => false,
  // Recebe o andamento da escolha de fotos, para o painel do computador.
  aoMudarClaude = () => {} }) {
  const ids = new WeakMap();
  const ocupadas = new WeakSet();
  // Crédito informado no texto da matéria, aplicado quando a foto for escolhida.
  const creditos = new Map();
  const comFotoDoCelular = new WeakSet();
  // Nova matéria: enquanto o computador preenche, a aba não pode ser enviada.
  const preenchendo = new Map();
  const incompletas = new WeakSet(), completas = new WeakSet();
  // Título já enviado em cada aba: o formulário pode continuar aberto depois.
  const enviadas = new Map();
  let contador = 0;
  // Fila: o celular pede e segue; o computador faz um trabalho por vez.
  const trabalhos = new Map();
  let corrente = Promise.resolve();
  // Fotos escolhidas pelo Claude: fila própria, para não atrasar os pedidos do celular.
  const escolhas = new WeakMap();
  const abertasEm = new Map();
  // Fotos já postas nesta sessão, por matéria, e as matérias em que o Claude não
  // achou foto. Quando aparece foto nova, as repetidas dessas podem aproveitar.
  const usadas = new Map(), semSucesso = new Map();
  let esperaClaude = [], rodandoClaude = null, pausadoClaude = false, avisoClaude = '';
  const contagem = { total:0, feitas:0, achadas:0, enviadas:0, atual:'' };
  let enviadasClaude = 0;
  const contarClaude = mudanca => {
    Object.assign(contagem, mudanca);
    aoMudarClaude({ ...contagem, trabalhando:contagem.feitas < contagem.total, aviso:avisoClaude });
  };
  const naFila = id => trabalhos.get(id)?.faltam > 0;
  // Última conferência de cada matéria (falta foto, falta chapéu ou pronta).
  const conferidas = new Map();
  const conferindo = new Map();
  let revisao = 0, rodada = null;

  const permitida = aba => {
    try { return !aba.isClosed() && origens.includes(new URL(aba.url()).origin) &&
      /^\/news\/(add|edit\/[^/]+)\/?$/.test(new URL(aba.url()).pathname); }
    catch { return false; }
  };
  const idDe = aba => {
    if (!ids.has(aba)) ids.set(aba, ++contador);
    return ids.get(aba);
  };
  async function usar(id, tarefa) {
    const aba = abas().find(p => permitida(p) && idDe(p) === id);
    if (!aba) throw new Error('Essa matéria já foi enviada ou a aba foi fechada. Atualize a lista.');
    if (preenchendo.has(id)) throw new Error('O computador ainda está preenchendo esta matéria. Aguarde terminar.');
    if (ocupadas.has(aba)) throw new Error('Aguarde a ação anterior terminar.');
    ocupadas.add(aba);
    try {
      await conferindo.get(id); return await tarefa(aba); } finally { ocupadas.delete(aba); }
  }

  const usarLivre = (id, tarefa) => {
    if (naFila(id)) throw new Error('O computador ainda está trabalhando nesta matéria. Siga para outra enquanto isso.');
    return usar(id, tarefa);
  };

  async function lerCampo(aba, seletor) {
    const campo = aba.locator(seletor);
    return await campo.count() === 1 ? (await campo.inputValue()).trim() : '';
  }
  async function lerRedacao(aba) {
    const fonte = aba.locator('.rx-source'), editor = aba.locator('.rx-editor'), simples = aba.locator('#inp_text, textarea[name="text"]');
    if (await fonte.count() === 1 && await fonte.isVisible()) return (await fonte.inputValue()).trim();
    if (await editor.count() === 1) return (await editor.innerText()).trim();
    return await simples.count() === 1 ? (await simples.inputValue()).trim() : '';
  }
  // Com a foto, inclui legenda e crédito, que exigem abrir a janela da imagem.
  async function lerResumo(aba, { comFoto = false } = {}) {
    const resumo = {};
    for (const [nome, seletor] of Object.entries(CAMPOS)) resumo[nome] = await lerCampo(aba, seletor);
    const categoria = aba.locator(CATEGORIA);
    Object.assign(resumo, { categoria:'', categorias:[] });
    if (await categoria.count() === 1) Object.assign(resumo, await categoria.evaluate(s => ({
      categoria:s.value ? s.selectedOptions[0]?.textContent.trim() || '' : '',
      categorias:[...s.options].filter(o => o.value && !o.disabled).map(o => o.textContent.trim()) })));
    resumo.redacao = await lerRedacao(aba);
    resumo.dadosFoto = comFoto ? await lerDadosFoto(aba) : null;
    // Marca o que foi mostrado: o envio só parte se nada tiver mudado depois.
    resumo.versao = createHash('sha256').update(JSON.stringify([resumo.chapeu, resumo.titulo, resumo.bigode,
      resumo.autor, resumo.categoria, resumo.redacao, resumo.dadosFoto, await lerImageId(aba)])).digest('hex');
    return resumo;
  }
  async function situacao(aba) {
    const lida = await lerSituacao(aba);
    const arte = lida.conferenciaFoto?.revisar === true;
    const escolha = await escolhaAtual(aba);
    return { faltaFoto:lida.temImagem !== true || arte, faltaChapeu:!lida.temChapeu,
      ...(lida.temImagem == null ? { fotoIncerta:true } : {}),
      ...(escolha ? { claude:{ ilustrativa:escolha.ilustrativa, motivo:escolha.motivo, vista:escolha.vista } } : {}),
      aviso:[incompletas.has(aba) ? 'O preenchimento não terminou. Confira a matéria no computador.' : '',
        lida.conferenciaCategoria?.revisar ? lida.conferenciaCategoria.mensagem : '',
        arte ? 'A foto atual é a arte padrão. Escolha a foto da matéria.' : ''].filter(Boolean).join(' ') };
  }
  // Só vale enquanto a foto na matéria for a mesma que o Claude escolheu.
  async function escolhaAtual(aba) {
    const escolha = escolhas.get(aba);
    return escolha && await lerImageId(aba) === escolha.fotoId ? escolha : null;
  }
  async function preencher(aba, seletor, valor) {
    const campo = aba.locator(seletor);
    if (await campo.count() !== 1) throw new Error('O campo não foi encontrado no formulário do site.');
    await campo.fill(valor);
    await campo.blur();
  }
  async function escreverRedacao(aba, texto) {
    const fonte = aba.locator('.rx-source'), alternar = aba.locator('a[data-command="source.toggle"]');
    const simples = aba.locator('#inp_text, textarea[name="text"]');
    if (await alternar.count() === 1) {
      if (!await fonte.isVisible()) await alternar.click();
      await fonte.fill(textoParaHtml(texto));
      await alternar.click();
    } else if (await simples.count() === 1) await simples.fill(textoParaHtml(texto));
    else throw new Error('O editor da redação não foi encontrado.');
  }

  const lerTituloRapido = aba => noPrazo(lerTitulo(aba).catch(() => ''), 1500, '');
  function conferir(aba) {
    const id = idDe(aba);
    if (naFila(id) || preenchendo.has(id) || ocupadas.has(aba) || conferindo.has(id)) return conferindo.get(id);
    const leitura = noPrazo((async () => {
      const titulo = await lerTitulo(aba);
      const estado = await situacao(aba).catch(erro => ({ faltaFoto:false, faltaChapeu:false, aviso:mensagemSimples(erro) }));
      return titulo ? { titulo, estado } : null;
    })().catch(() => null), ESPERA_CONFERENCIA, null).then(nova => {
      conferindo.delete(id);
      if (!nova || naFila(id) || preenchendo.has(id)) return;
      if (JSON.stringify(nova) !== JSON.stringify(conferidas.get(id))) revisao++;
      conferidas.set(id, nova);
    });
    conferindo.set(id, leitura);
    return leitura;
  }
  function conferirTodas() {
    rodada ||= (async () => {
      const fila = abas().filter(permitida);
      // As que ainda não foram conferidas passam na frente.
      fila.sort((a, b) => conferidas.has(idDe(a)) - conferidas.has(idDe(b)));
      await Promise.all(Array.from({ length:CONFERENCIAS_JUNTAS }, async () => {
        while (fila.length) await conferir(fila.shift());
      }));
    })().finally(() => { rodada = null; });
    return rodada;
  }

  const acoes = {
    lembrarCredito(titulo, credito) { if (titulo && credito) creditos.set(titulo.trim(), credito.trim()); },
    // Responde na hora com o que já se sabe; a conferência de cada aba leva
    // segundos e segue por trás, avisando o celular quando algo muda.
    async pendentes() {
      const materias = [];
      const abertas = abas().filter(permitida);
      const titulos = await Promise.all(abertas.map(aba => naFila(idDe(aba)) ? '' : lerTituloRapido(aba)));
      for (const [i, aba] of abertas.entries()) {
        const id = idDe(aba), trabalho = trabalhos.get(id);
        const naEspera = esperaClaude.some(e => e.aba === aba);
        // Não mexe na aba em que o computador está trabalhando.
        if (naFila(id)) { materias.push({ id, titulo:trabalho.titulo, andamento:trabalho.rotulo, ...(trabalho.claude ? { claudeAgora:true } : {}) }); continue; }
        if (preenchendo.has(id)) { materias.push({ id, titulo:preenchendo.get(id), andamento:'Preenchendo' }); continue; }
        const titulo = titulos[i] || conferidas.get(id)?.titulo;
        if (!titulo || enviadas.get(id) === titulo) continue;
        materias.push({ id, titulo, ...(conferidas.get(id)?.estado || { conferindo:true }), falha:trabalho?.avisos.join(' ') || '', ...(naEspera ? { esperaClaude:true } : {}) });
      }
      // Aba fechada antes de o trabalho terminar: avisa em vez de sumir.
      for (const [id, trabalho] of trabalhos) {
        if (naFila(id) || !trabalho.avisos.length || materias.some(m => m.id === id)) continue;
        if (Date.now() - trabalho.fim > GUARDAR_AVISO) { trabalhos.delete(id); continue; }
        materias.push({ id:null, titulo:trabalho.titulo, falha:trabalho.avisos.join(' ') });
      }
      void conferirTodas();
      return materias;
    },
    materia:({ id }) => usarLivre(id, async aba => {
      // Aberta de novo: o aviso da fila já foi visto.
      trabalhos.delete(id);
      abertasEm.set(id, Date.now());
      const estado = await situacao(aba);
      conferidas.set(id, { titulo:await lerTitulo(aba), estado });
      const resumo = await lerResumo(aba, { comFoto:!estado.faltaFoto && !estado.faltaChapeu });
      const destaque = aba.locator('form .card:has(button[data-type="image"]) img').first();
      const [foto] = estado.faltaFoto ? [''] : await criarMiniaturas(aba, [await urlDaImagem(destaque)], 1000);
      return { ...estado, ...resumo, foto,
        sugestoes:sugerirChapeus(resumo) };
    }),
    // O celular confirma que a foto escolhida pelo Claude apareceu na tela.
    async fotoVista({ id }) {
      const aba = abas().find(p => permitida(p) && idDe(p) === id);
      const escolha = aba && await escolhaAtual(aba);
      if (!escolha || escolha.vista) return {};
      escolha.vista = true;
      const lida = conferidas.get(id)?.estado;
      if (lida?.claude) lida.claude.vista = true;
      revisao++;
      return {};
    },
    fotos:({ id, termo, inicio }) => usarLivre(id, aba => {
      abertasEm.set(id, Date.now());
      return buscarFotos(aba, { termo, inicio });
    }),
    escolherFoto:({ id, fotoId, nome, ilustrativa }) => usar(id, async aba => {
      const titulo = await lerTitulo(aba);
      const resultado = await escolherFoto(aba, { fotoId, nome, ilustrativa:ilustrativa === true, credito:creditos.get(titulo) });
      comFotoDoCelular.add(aba); escolhas.delete(aba);
      lembrarFoto(id, { titulo, redacao:await lerRedacao(aba) }, { id:String(fotoId), nome }, ilustrativa === true);
      return resultado;
    }),
    enviarFoto:({ id, caminho, ilustrativa }) => usar(id, async aba => {
      const resultado = await enviarFoto(aba, { caminho, ilustrativa:ilustrativa === true, credito:creditos.get(await lerTitulo(aba)) });
      comFotoDoCelular.add(aba); escolhas.delete(aba); usadas.delete(id);
      return resultado;
    }),
    salvar:({ id, campos = {} }) => usar(id, async aba => {
      const antes = await lerResumo(aba);
      conferidas.delete(id);
      for (const [nome, seletor] of Object.entries(CAMPOS)) {
        if (typeof campos[nome] !== 'string') continue;
        let valor = campos[nome].replace(/\s+/g, ' ').trim();
        if (nome === 'chapeu') valor = valor.toLocaleUpperCase('pt-BR');
        if (valor !== antes[nome]) await preencher(aba, seletor, valor);
      }
      if (typeof campos.categoria === 'string' && campos.categoria !== antes.categoria && campos.categoria)
        await aba.locator(CATEGORIA).selectOption({ label:campos.categoria });
      // Só reescreve a redação se ela foi alterada, para não perder a formatação.
      const redacao = typeof campos.redacao === 'string' ? campos.redacao.replace(/\r\n?/g, '\n').trim() : null;
      if (redacao && redacao !== antes.redacao) await escreverRedacao(aba, redacao);
      // A legenda escolhida pelo celular acompanha o título corrigido.
      const titulo = await lerCampo(aba, CAMPOS.titulo);
      const seguirTitulo = comFotoDoCelular.has(aba) && titulo && titulo !== antes.titulo;
      // Legenda e crédito só chegam aqui quando foram alterados na revisão.
      let legenda = campos.legenda?.trim() || null;
      let credito = campos.credito?.trim() || null;
      if (legenda || credito || seguirTitulo) {
        // Regrava os dois: a janela pode abrir ainda vazia e apagar o que não mudou.
        const atuais = legenda && credito ? null : await lerDadosFoto(aba);
        // A marca de imagem ilustrativa continua, venha do Claude ou da pessoa.
        if (!legenda && seguirTitulo) legenda = legendaDoTitulo(titulo, ehIlustrativa(atuais?.legenda) || (await escolhaAtual(aba))?.ilustrativa);
        legenda ||= atuais?.legenda || null;
        credito ||= atuais?.credito || null;
        const edicao = await editarMetadadosLocais(aba, { legenda, credito, atualizarGlobal:false });
        if (!edicao.ok) return { aviso:'Confira a legenda e o crédito da foto: ' + edicao.mensagem };
      }
      if (campos.legenda?.trim() === '' || campos.credito?.trim() === '')
        return { aviso:'Legenda e crédito não podem ser apagados por aqui; o que ficou em branco não mudou.' };
      return {};
    }),
    // direto: enviada da lista, sem abrir o resumo; confere só se é a mesma matéria.
    enviar:({ id, versao, direto, titulo }) => usar(id, aba => publicar(aba, { id, versao, direto, titulo }))
  };

  // semVer: o operador deixou a foto do Claude sair sem conferência.
  async function publicar(aba, { id, versao, direto, titulo }, { semVer = false } = {}) {
    const enviado = await lerTitulo(aba);
    if (enviadas.get(id) === enviado) throw new Error('Esta matéria já foi enviada ao site.');
    const estado = await situacao(aba);
    if (estado.faltaFoto || estado.faltaChapeu) throw new Error('Ainda falta foto ou chapéu nesta matéria.');
    if (direto === true) {
      if (enviado !== titulo) throw new Error('O título mudou no computador. Toque na matéria para conferir antes de enviar.');
      if (estado.aviso) throw new Error(estado.aviso);
      if (estado.claude && !estado.claude.vista && !semVer) throw new Error('Toque na matéria para conferir a foto que o Claude escolheu.');
    } else if ((await lerResumo(aba, { comFoto:true })).versao !== versao)
      throw new Error('A matéria mudou no computador. Confira o resumo novamente antes de enviar.');
    let motivo = '';
    const confirmada = await enviarPagina(aba, texto => { motivo = texto; }).catch(erro => {
      // A aba só fecha sozinha depois de o site confirmar o salvamento.
      if (aba.isClosed()) return true;
      throw erro;
    });
    if (!confirmada && !aba.isClosed())
      throw new Error(motivo || 'O site não confirmou o envio. Confira a lista de matérias antes de tentar de novo.');
    enviadas.set(id, enviado);
    return { enviada:true };
  }

  function lembrarFoto(id, { titulo, redacao }, foto, ilustrativa) {
    semSucesso.delete(id);
    usadas.set(id, { titulo, redacao, foto:{ id:foto.id, nome:foto.nome }, ilustrativa });
    // Sem o Claude ligado não há matérias esperando, e nada acontece aqui.
    for (const { aba, resumo } of semSucesso.values())
      if (possiveisRepetidas(resumo, [usadas.get(id)]).length && !esperaClaude.some(e => e.aba === aba))
        esperaClaude.push({ aba, trocar:false, soRepetida:true });
    andarClaude();
  }
  // Foto escolhida à mão no computador: as matérias abertas sem foto que podem
  // ser a mesma, do outro jornal, passam pela conferência do Claude.
  async function fotoNoComputador(aba, foto, { procurar }) {
    const id = idDe(aba);
    // A automação também clica na galeria; o que ela pôs já está anotado.
    if (!permitida(aba) || ocupadas.has(aba) || naFila(id) || usadas.get(id)?.foto.id === foto.id) return;
    escolhas.delete(aba); conferidas.delete(id); revisao++;
    const resumo = { titulo:await lerTitulo(aba), redacao:await lerRedacao(aba) };
    if (!resumo.titulo) return;
    if (procurar) for (const outra of abas()) {
      const outroId = permitida(outra) && idDe(outra);
      if (!outroId || outra === aba || semSucesso.has(outroId) || ocupadas.has(outra) || naFila(outroId) || preenchendo.has(outroId) || await lerImageId(outra)) continue;
      const lido = await lerResumo(outra).catch(() => null);
      if (lido?.titulo) semSucesso.set(outroId, { aba:outra, resumo:lido });
    }
    lembrarFoto(id, resumo, foto, false);
  }
  const falta = estado => estado.faltaFoto || estado.faltaChapeu;
  async function faltaAlgo(id) {
    const aba = abas().find(p => permitida(p) && idDe(p) === id);
    return Boolean(aba) && falta(await situacao(aba));
  }
  // Só a matéria que o celular acabou de completar, sem aviso nenhum. Foto do
  // Claude ainda não vista e assunto a conferir continuam esperando a pessoa.
  async function enviarCompletada(id, trabalho) {
    const aba = abas().find(p => permitida(p) && idDe(p) === id);
    if (!aba) return;
    const estado = await situacao(aba);
    if (falta(estado) || estado.aviso || (estado.claude && !estado.claude.vista)) return;
    trabalho.rotulo = ROTULOS.enviar;
    await acoes.enviar({ id, direto:true, titulo:trabalho.titulo });
  }
  // Foto do Claude com a caixa ligada: só sai completa e sem nenhum aviso.
  // Devolve o motivo quando a matéria fica para a pessoa.
  async function enviarDoClaude(id, trabalho) {
    const aba = abas().find(p => permitida(p) && idDe(p) === id);
    if (!aba) return 'A aba foi fechada.';
    let estado = await situacao(aba);
    // A foto acabou de entrar e pode ainda estar carregando na tela.
    for (let i = 0; i < 20 && estado.faltaFoto; i++) { await new Promise(pronto => setTimeout(pronto, 500)); estado = await situacao(aba); }
    if (estado.faltaFoto) return 'Não deu para confirmar a foto.';
    if (estado.faltaChapeu) return 'Falta o chapéu.';
    if (estado.aviso) return estado.aviso;
    if (!estado.claude) return 'A foto mudou.';
    Object.assign(trabalho, { rotulo:ROTULOS.enviar, claude:false }); revisao++;
    await avisarNaAba(aba, { estado:'trabalhando', titulo:'Enviando ao site…', texto:'Foto escolhida pelo Claude.' });
    await usar(id, () => publicar(aba, { id, direto:true, titulo:trabalho.titulo }, { semVer:true }));
    return '';
  }
  async function escolherUma({ aba, trocar, soRepetida = false }) {
    if (!permitida(aba)) return;
    const id = idDe(aba);
    // Pedido no meio de uma pesquisa de fotos: espera a pesquisa acabar.
    for (let i = 0; trocar && ocupadas.has(aba) && i < 120; i++) await new Promise(pronto => setTimeout(pronto, 500));
    const pular = naFila(id) || preenchendo.has(id) || ocupadas.has(aba) ? 'ocupada'
      : !trocar && Date.now() - (abertasEm.get(id) || 0) < EM_USO ? 'aberta agora no celular' : '';
    if (pular) { void avisarNaAba(aba, { estado:null }); registrarClaude(`pulou (${pular}): ${conferidas.get(id)?.titulo || id}`); return; }
    const avisosAntes = trabalhos.get(id)?.avisos || [];
    const trabalho = { titulo:conferidas.get(id)?.titulo || await lerTituloRapido(aba) || 'Matéria', faltam:1,
      rotulo:'Claude escolhendo a foto', avisos:[], fim:0, claude:true };
    trabalhos.set(id, trabalho);
    registrarClaude(`começou: ${trabalho.titulo}`);
    const avisar = (estado, titulo, texto) => avisarNaAba(aba, { estado, titulo, texto });
    if (!soRepetida) contarClaude({ atual:trabalho.titulo });
    let pronta = null;
    await avisar('trabalhando', 'O Claude está escolhendo a foto…', soRepetida ? 'Conferindo se é a mesma matéria do outro jornal' : 'Lendo a matéria');
    try {
      await usar(id, async () => {
        // Sem certeza de que falta foto, não troca nada.
        const temImagem = (await lerSituacao(aba)).temImagem;
        if (!trocar && temImagem !== false) { await avisar(null); semSucesso.delete(id); registrarClaude('pulou: já tem foto ou não deu para confirmar'); return; }
        const resumo = await lerResumo(aba), fotoAntes = await lerImageId(aba);
        // Quem pede outra foto não quer a mesma de novo.
        const outras = trocar && temImagem !== false ? [] : [...usadas].filter(([outra]) => outra !== id).map(([, usada]) => usada);
        const { foto, ilustrativa, motivo } = await escolher(resumo,
          async (termo, quantos) => {
            await avisar('trabalhando', 'O Claude está escolhendo a foto…', `Procurando “${termo}” no banco`);
            const { fotos } = await buscarFotos(aba, { termo, quantos });
            await avisar('trabalhando', 'O Claude está escolhendo a foto…', 'Olhando e comparando as fotos');
            return fotos;
          }, { usadas:outras, soRepetida });
        registrarClaude(foto ? `escolheu ${foto.id} (${foto.nome}), ${ilustrativa ? 'ilustrativa' : 'direta'}: ${motivo}` : soRepetida ? 'não é repetida de matéria com foto' : `sem foto: ${motivo}`);
        if (!foto) {
          if (soRepetida) await avisar('falta', 'Esta matéria ainda está sem foto', 'Não é a mesma do outro jornal. Escolha uma foto você.');
          else await avisar('falta', 'O Claude não achou foto que sirva', `${motivo || 'Nada no banco combinou.'} Escolha uma foto você.`);
          if (soRepetida) trabalho.avisos.push(...avisosAntes);
          else { trabalho.avisos.push(`O Claude não achou foto que sirva: ${motivo}`); if (temImagem === false) semSucesso.set(id, { aba, resumo }); }
          return;
        }
        // Enquanto o Claude pensava, a pessoa pode ter escolhido a foto desta.
        if (!trocar && await lerImageId(aba) !== fotoAntes) {
          await avisar(null); semSucesso.delete(id); registrarClaude('parou: a pessoa já escolheu a foto'); return;
        }
        await avisar('trabalhando', 'O Claude escolheu a foto', 'Colocando na matéria');
        const { aviso } = await escolherFoto(aba, { fotoId:foto.id, nome:foto.nome, ilustrativa, credito:creditos.get(await lerTitulo(aba)) });
        comFotoDoCelular.add(aba);
        escolhas.set(aba, { fotoId:String(foto.id), ilustrativa, motivo, vista:false });
        lembrarFoto(id, resumo, foto, ilustrativa);
        if (aviso) trabalho.avisos.push(aviso);
        if (!soRepetida) contagem.achadas++;
        pronta = async (extra = '') => avisar('pronta', `Foto escolhida pelo Claude${ilustrativa ? ' (ilustrativa)' : ''}`, `${motivo} Confira antes de enviar.${extra || aviso ? ' ' + (extra || aviso) : ''}`);
        await pronta();
      });
      // Pedido pelo botão é de quem está olhando a matéria: espera a pessoa.
      if (pronta && claudeEnvia() && !trocar && !trabalho.avisos.length) {
        let motivo;
        try { motivo = await enviarDoClaude(id, trabalho); }
        catch (erro) { motivo = mensagemSimples(erro); trabalho.avisos.push(motivo); }
        registrarClaude(motivo ? `não enviou: ${motivo}` : `enviou: ${trabalho.titulo}`);
        if (!motivo) { contagem.enviadas++; enviadasClaude++; }
        else if (permitida(aba)) await pronta('Não foi enviada: ' + motivo);
      }
    } catch (erro) {
      void avisar('falta', 'O Claude não escolheu a foto', mensagemSimples(erro));
      registrarClaude('erro: ' + erro.message);
      if (!erro.parar) trabalho.avisos.push(mensagemSimples(erro));
      else {
        avisoClaude = erro.message;
        for (const { aba:outra } of esperaClaude) void avisarNaAba(outra, { estado:null });
        esperaClaude = [];
      }
    } finally {
      trabalho.faltam = 0; trabalho.fim = Date.now();
      conferidas.delete(id); revisao++;
      if (permitida(aba)) void conferir(aba);
    }
  }
  function andarClaude() {
    rodandoClaude ||= (async () => {
      while (esperaClaude.length && !pausadoClaude) {
        const proxima = esperaClaude.shift();
        await escolherUma(proxima).catch(erro => registrarClaude('erro: ' + erro.message));
        // Sem mais nenhuma na espera, a contagem termina, mesmo que a fila tenha parado no meio.
        if (!proxima.soRepetida) contarClaude({ feitas:esperaClaude.some(e => !e.soRepetida) ? Math.min(contagem.feitas + 1, contagem.total) : contagem.total, atual:'' });
      }
    })().finally(() => { rodandoClaude = null; if (esperaClaude.length && !pausadoClaude) andarClaude(); });
  }

  return { ...acoes,
    escolherComClaude(lista, { trocar = false } = {}) {
      avisoClaude = '';
      if (contagem.feitas >= contagem.total) Object.assign(contagem, { total:0, feitas:0, achadas:0, enviadas:0, atual:'' });
      for (const aba of lista) {
        if (esperaClaude.some(e => e.aba === aba && !e.soRepetida)) continue;
        esperaClaude = esperaClaude.filter(e => e.aba !== aba);
        esperaClaude.push({ aba, trocar });
        contagem.total++;
        void avisarNaAba(aba, { estado:'espera', titulo:'O Claude vai escolher a foto', texto:'Esta matéria está na fila.' });
      }
      contarClaude({});
      for (const [id, { aba }] of semSucesso) if (!permitida(aba)) semSucesso.delete(id);
      revisao++;
      andarClaude();
    },
    // Botão do celular: vale também para trocar a foto que já está na matéria.
    async pedirClaude({ id }) {
      const aba = abas().find(p => permitida(p) && idDe(p) === id);
      if (!aba) throw new Error('Essa matéria já foi enviada ou a aba foi fechada. Atualize a lista.');
      if (naFila(id) || preenchendo.has(id)) throw new Error('O computador ainda está trabalhando nesta matéria. Aguarde terminar.');
      if (esperaClaude.some(e => e.aba === aba && !e.soRepetida)) contagem.total--;
      esperaClaude = esperaClaude.filter(e => e.aba !== aba);
      this.escolherComClaude([aba], { trocar:true });
      return {};
    },
    // O Atualizar usa as mesmas abas: espera a foto em andamento e segura as outras.
    async pausarClaude() { pausadoClaude = true; await rodandoClaude; },
    retomarClaude() { pausadoClaude = false; andarClaude(); },
    avisoClaude:() => avisoClaude,
    // Volta quando o Claude não tem mais nada a fazer.
    async esperarClaude() {
      while (rodandoClaude || (esperaClaude.length && !pausadoClaude)) { await rodandoClaude; await new Promise(pronto => setTimeout(pronto, 50)); }
    },
    async contarParaRevisar() {
      const conta = { prontas:0, incompletas:0 };
      for (const aba of abas().filter(permitida)) {
        const id = idDe(aba), titulo = await lerTituloRapido(aba);
        if (!titulo || enviadas.get(id) === titulo || preenchendo.has(id)) continue;
        const estado = await noPrazo(situacao(aba).catch(() => null), ESPERA_CONFERENCIA, null);
        if (!estado || falta(estado) || estado.aviso) conta.incompletas++; else conta.prontas++;
      }
      return conta;
    },
    // Motivo de o Claude nem começar, para não parecer que ele está trabalhando.
    avisarClaude(texto) { avisoClaude = texto; revisao++; contarClaude({ total:0, feitas:0, achadas:0, enviadas:0, atual:'' }); },
    zerarEnviadasClaude() { enviadasClaude = 0; },
    enviadasClaude:() => enviadasClaude,
    fotoNoComputador,
    fotoDoClaude:async aba => Boolean(await escolhaAtual(aba)),
    comecarPreenchimento(aba, titulo) {
      // A aba pode ser a de uma matéria já enviada: esta ganha número próprio.
      const antigo = ids.get(aba);
      preenchendo.delete(antigo); conferidas.delete(antigo); semSucesso.delete(antigo); trabalhos.delete(antigo);
      ids.set(aba, ++contador);
      const id = contador;
      preenchendo.set(id, titulo); incompletas.delete(aba); completas.delete(aba); escolhas.delete(aba); comFotoDoCelular.delete(aba);
      revisao++;
      return id;
    },
    terminarPreenchimento(aba, completo) {
      if (completo) completas.add(aba); else incompletas.add(aba);
      preenchendo.delete(idDe(aba)); revisao++;
    },
    foiEnviada:id => enviadas.has(id),
    // A aba serve para outra matéria nova? Não, se há trabalho nela, se a matéria
    // de lá ainda não foi enviada ou se alguém está editando outra no computador.
    podeReusar(aba) {
      const id = idDe(aba);
      if (ocupadas.has(aba) || naFila(id) || preenchendo.has(id)) return false;
      if (!permitida(aba)) return true;
      return /^\/news\/add/.test(new URL(aba.url()).pathname) && (!completas.has(aba) || enviadas.has(id));
    },
    // Ainda há formulário ou trabalho desta matéria no computador?
    aberta:id => naFila(id) || preenchendo.has(id) || abas().some(aba => permitida(aba) && idDe(aba) === id),
    ocupada:() => [...trabalhos].some(([id, t]) => naFila(id) && !t.claude),
    fila:() => [...trabalhos].map(([id, t]) => [id, t.faltam, t.rotulo, t.fim].join(':')).join('|') + '#' + revisao,
    async enfileirar(acao, pedido) {
      const { id } = pedido;
      let trabalho = trabalhos.get(id);
      if (!naFila(id)) {
        trabalho = { titulo:await usar(id, lerTitulo), faltam:0, rotulo:'Na fila', avisos:[], fim:0 };
        if (naFila(id)) throw new Error('Esta matéria já está na fila.');
        trabalhos.set(id, trabalho);
      }
      trabalho.faltam++;
      corrente = corrente.then(async () => {
        trabalho.rotulo = ROTULOS[acao];
        try {
          if (envioSozinho() && acao !== 'enviar') trabalho.faltava ||= await faltaAlgo(id);
          const { aviso } = await acoes[acao](pedido);
          if (aviso) trabalho.avisos.push(aviso);
          // Espera o último pedido desta matéria: pode haver outra foto ou chapéu a caminho.
          if (envioSozinho() && acao !== 'enviar' && trabalho.faltava && trabalho.faltam === 1 && !trabalho.avisos.length)
            await enviarCompletada(id, trabalho);
        } catch (erro) { trabalho.avisos.push(mensagemSimples(erro)); }
        trabalho.faltam--;
        trabalho.rotulo = 'Na fila';
        trabalho.fim = Date.now();
        if (trabalho.faltam) return;
        conferidas.delete(id);
        const aba = abas().find(p => permitida(p) && idDe(p) === id);
        if (aba) void conferir(aba);
      });
      return {};
    }
  };
}

module.exports = { criarPendentes, mensagemSimples, ORIGENS };
