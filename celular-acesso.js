// Usuário, senha e sessões do controle pelo celular. A senha nunca é gravada:
// fica somente o resultado do scrypt; das sessões, somente o resumo da chave.
const { randomBytes, scrypt, createHash, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const derivar = promisify(scrypt);
const VALIDADE = 30 * 24 * 60 * 60 * 1000;
const MAXIMO_ERROS = 5;
const BLOQUEIO = 15 * 60 * 1000;
const MAXIMO_SESSOES = 10;
const resumo = chave => createHash('sha256').update(String(chave)).digest('hex');

async function criarCredencial(usuario, senha) {
  const nome = String(usuario || '').trim();
  if (nome.length < 3 || nome.length > 60) throw new Error('O usuário precisa ter de 3 a 60 caracteres.');
  if (typeof senha !== 'string' || senha.length < 10 || senha.length > 200)
    throw new Error('A senha precisa ter pelo menos 10 caracteres.');
  const sal = randomBytes(16).toString('hex');
  return { usuario:nome, sal, hash:(await derivar(senha, sal, 64)).toString('hex') };
}

function criarAcesso({ agora = Date.now } = {}) {
  const tentativas = new Map();

  async function entrar(dados, { usuario, senha }, origem) {
    const registro = tentativas.get(origem) || { erros:0, ate:0 };
    if (agora() < registro.ate) return { status:429, mensagem:'Muitas tentativas. Aguarde 15 minutos.' };
    // Conta a tentativa antes de calcular, para pedidos simultâneos não escaparem.
    if (++registro.erros >= MAXIMO_ERROS) { registro.erros = 0; registro.ate = agora() + BLOQUEIO; }
    tentativas.set(origem, registro);
    const credencial = dados.credencial;
    const calculado = await derivar(String(senha || '').slice(0, 200), credencial.sal, 64);
    const certa = timingSafeEqual(calculado, Buffer.from(credencial.hash, 'hex'));
    if (!certa || String(usuario || '').trim().toLowerCase() !== credencial.usuario.toLowerCase())
      return { status:401, mensagem:'Usuário ou senha incorretos.' };
    tentativas.delete(origem);
    const chave = randomBytes(32).toString('hex');
    dados.sessoes = [...(dados.sessoes || []).filter(s => s.ate > agora()), { id:resumo(chave), ate:agora() + VALIDADE }]
      .slice(-MAXIMO_SESSOES);
    return { status:200, token:chave };
  }

  const valida = (dados, chave) => Boolean(chave) &&
    (dados.sessoes || []).some(s => s.id === resumo(chave) && s.ate > agora());

  return { entrar, valida };
}

module.exports = { criarAcesso, criarCredencial };
