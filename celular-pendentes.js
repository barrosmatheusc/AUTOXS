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

function criarPendentes({ abas, lerSituacao, enviarPagina, origens = ORIGENS }) {
  const ids = new WeakMap();
  const ocupadas = new WeakSet();
  // Crédito informado no texto da matéria, aplicado quando a foto for escolhida.
  const creditos = new Map();
  const comFotoDoCelular = new WeakSet();
  let contador = 0;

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
    if (ocupadas.has(aba)) throw new Error('Aguarde a ação anterior terminar.');
    ocupadas.add(aba);
    try { return await tarefa(aba); } finally { ocupadas.delete(aba); }
  }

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
      aviso:[lida.conferenciaCategoria?.revisar ? lida.conferenciaCategoria.mensagem : '',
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

  return {
    lembrarCredito(titulo, credito) { if (titulo && credito) creditos.set(titulo.trim(), credito.trim()); },
    async pendentes() {
      const materias = [];
      for (const aba of abas().filter(permitida)) {
        const titulo = await lerTitulo(aba).catch(() => '');
        if (!titulo) continue;
        const estado = await situacao(aba).catch(erro => ({ faltaFoto:false, faltaChapeu:false, aviso:erro.message }));
        materias.push({ id:idDe(aba), titulo, ...estado });
      }
      return materias;
    },
    materia:({ id }) => usar(id, async aba => {
      const estado = await situacao(aba);
      const resumo = await lerResumo(aba, { comFoto:!estado.faltaFoto && !estado.faltaChapeu });
      const destaque = aba.locator('form .card:has(button[data-type="image"]) img').first();
      const [foto] = estado.faltaFoto ? [''] : await criarMiniaturas(aba, [await urlDaImagem(destaque)], 1000);
      return { ...estado, ...resumo, foto,
        sugestoes:sugerirChapeus(resumo) };
    }),
    fotos:({ id, termo, inicio }) => usar(id, aba => buscarFotos(aba, { termo, inicio })),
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
    enviar:({ id, versao }) => usar(id, async aba => {
      const estado = await situacao(aba);
      if (estado.faltaFoto || estado.faltaChapeu) throw new Error('Ainda falta foto ou chapéu nesta matéria.');
      if ((await lerResumo(aba, { comFoto:true })).versao !== versao)
        throw new Error('A matéria mudou no computador. Confira o resumo novamente antes de enviar.');
      let motivo = '';
      const confirmada = await enviarPagina(aba, texto => { motivo = texto; }).catch(erro => {
        // A aba só fecha sozinha depois de o site confirmar o salvamento.
        if (aba.isClosed()) return true;
        throw erro;
      });
      if (!confirmada && !aba.isClosed())
        throw new Error(motivo || 'O site não confirmou o envio. Confira a lista de matérias antes de tentar de novo.');
      return { enviada:true };
    })
  };
}

module.exports = { criarPendentes, ORIGENS };
