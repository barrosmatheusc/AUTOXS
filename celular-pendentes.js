// Matérias pendentes no celular: só o que falta (foto, depois chapéu), o resumo
// e o envio. Trabalha nas abas do site que já estão abertas no computador.
const { createHash } = require('node:crypto');
const { buscarFotos, escolherFoto, enviarFoto, lerTitulo, lerDadosFoto } = require('./celular-fotos');
const { lerImageId, editarMetadadosLocais } = require('./foto-cms-adicao');
const { criarMiniaturas, urlDaImagem } = require('./celular-imagem');
const { sugerirChapeus } = require('./sugestoes-chapeu');
const { textoParaHtml } = require('./texto-para-html');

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
const noPrazo = (tarefa, ms, padrao) => {
  let relogio;
  return Promise.race([tarefa, new Promise(pronto => { relogio = setTimeout(pronto, ms, padrao); })]).finally(() => clearTimeout(relogio));
};

function criarPendentes({ abas, lerSituacao, enviarPagina, origens = ORIGENS }) {
  const ids = new WeakMap();
  const ocupadas = new WeakSet();
  // Crédito informado no texto da matéria, aplicado quando a foto for escolhida.
  const creditos = new Map();
  const comFotoDoCelular = new WeakSet();
  // Nova matéria: enquanto o computador preenche, a aba não pode ser enviada.
  const preenchendo = new Map();
  const incompletas = new WeakSet();
  // Título já enviado em cada aba: o formulário pode continuar aberto depois.
  const enviadas = new Map();
  let contador = 0;
  // Fila: o celular pede e segue; o computador faz um trabalho por vez.
  const trabalhos = new Map();
  let corrente = Promise.resolve();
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
    return { faltaFoto:lida.temImagem !== true || arte, faltaChapeu:!lida.temChapeu,
      aviso:[incompletas.has(aba) ? 'O preenchimento não terminou. Confira a matéria no computador.' : '',
        lida.conferenciaCategoria?.revisar ? lida.conferenciaCategoria.mensagem : '',
        arte ? 'A foto atual é a arte padrão. Escolha a foto da matéria.' : ''].filter(Boolean).join(' ') };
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
        // Não mexe na aba em que o computador está trabalhando.
        if (naFila(id)) { materias.push({ id, titulo:trabalho.titulo, andamento:trabalho.rotulo }); continue; }
        if (preenchendo.has(id)) { materias.push({ id, titulo:preenchendo.get(id), andamento:'Preenchendo' }); continue; }
        const titulo = titulos[i] || conferidas.get(id)?.titulo;
        if (!titulo || enviadas.get(id) === titulo) continue;
        materias.push({ id, titulo, ...(conferidas.get(id)?.estado || { conferindo:true }), falha:trabalho?.avisos.join(' ') || '' });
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
      const estado = await situacao(aba);
      conferidas.set(id, { titulo:await lerTitulo(aba), estado });
      const resumo = await lerResumo(aba, { comFoto:!estado.faltaFoto && !estado.faltaChapeu });
      const destaque = aba.locator('form .card:has(button[data-type="image"]) img').first();
      const [foto] = estado.faltaFoto ? [''] : await criarMiniaturas(aba, [await urlDaImagem(destaque)], 1000);
      return { ...estado, ...resumo, foto,
        sugestoes:sugerirChapeus(resumo) };
    }),
    fotos:({ id, termo, inicio }) => usarLivre(id, aba => buscarFotos(aba, { termo, inicio })),
    escolherFoto:({ id, fotoId, nome }) => usar(id, async aba => {
      const resultado = await escolherFoto(aba, { fotoId, nome, credito:creditos.get(await lerTitulo(aba)) });
      comFotoDoCelular.add(aba);
      return resultado;
    }),
    enviarFoto:({ id, caminho }) => usar(id, async aba => {
      const resultado = await enviarFoto(aba, { caminho, credito:creditos.get(await lerTitulo(aba)) });
      comFotoDoCelular.add(aba);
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
      let legenda = campos.legenda?.trim() || (seguirTitulo ? titulo : null);
      let credito = campos.credito?.trim() || null;
      if (legenda || credito) {
        // Regrava os dois: a janela pode abrir ainda vazia e apagar o que não mudou.
        const atuais = legenda && credito ? null : await lerDadosFoto(aba);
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
    enviar:({ id, versao, direto, titulo }) => usar(id, async aba => {
      const enviado = await lerTitulo(aba);
      if (enviadas.get(id) === enviado) throw new Error('Esta matéria já foi enviada ao site.');
      const estado = await situacao(aba);
      if (estado.faltaFoto || estado.faltaChapeu) throw new Error('Ainda falta foto ou chapéu nesta matéria.');
      if (direto === true) {
        if (enviado !== titulo) throw new Error('O título mudou no computador. Toque na matéria para conferir antes de enviar.');
        if (estado.aviso) throw new Error(estado.aviso);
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
    })
  };

  return { ...acoes,
    comecarPreenchimento(aba, titulo) {
      const id = idDe(aba);
      preenchendo.set(id, titulo); incompletas.delete(aba); enviadas.delete(id); trabalhos.delete(id); conferidas.delete(id);
      revisao++;
      return id;
    },
    terminarPreenchimento(aba, completo) {
      if (!completo) incompletas.add(aba);
      preenchendo.delete(idDe(aba)); revisao++;
    },
    foiEnviada:id => enviadas.has(id),
    ocupada:() => [...trabalhos.keys()].some(naFila),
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
          const { aviso } = await acoes[acao](pedido);
          if (aviso) trabalho.avisos.push(aviso);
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
