// Notificação no celular pelo ntfy (aplicativo gratuito, sem conta). O nome do
// canal é sorteado e funciona como senha. O aviso só leva quantidades: nunca
// título, texto, usuário ou senha.
const { randomBytes } = require('node:crypto');

const SERVIDOR = 'https://ntfy.sh/';
const criarCanal = () => 'autoxs-' + randomBytes(16).toString('hex');

async function notificar({ canal, titulo, texto, link }, { buscar = fetch, tentativas = 3, espera = 20_000 } = {}) {
  for (let vez = 1; ; vez++) {
    try {
      const resposta = await buscar(SERVIDOR, { method:'POST', headers:{ 'Content-Type':'application/json' }, signal:AbortSignal.timeout(15_000),
        body:JSON.stringify({ topic:canal, title:titulo, message:texto, priority:4, ...(link ? { click:link } : {}) }) });
      if (!resposta.ok) throw new Error('O serviço de avisos respondeu ' + resposta.status + '.');
      return;
    } catch (erro) {
      if (vez >= tentativas) throw new Error('Não consegui mandar o aviso. Confira a internet do computador.', { cause:erro });
      await new Promise(pronto => setTimeout(pronto, espera));
    }
  }
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
// resumo é null quando o Atualizar falhou.
function montarAviso(resumo, { prontas, incompletas }, claudeParou = false) {
  const partes = resumo ? [plural(resumo.enviadas || 0, 'matéria enviada', 'matérias enviadas') + '.'] : ['O Atualizar parou antes de terminar.'];
  if (prontas) partes.push(plural(prontas, 'pronta para você revisar', 'prontas para você revisar') + '.');
  if (incompletas) partes.push(plural(incompletas, 'ainda precisa', 'ainda precisam') + ' de foto, chapéu ou conferência.');
  if (resumo?.erros) partes.push(plural(resumo.erros, 'deu erro', 'deram erro') + '; confira no computador.');
  if (claudeParou) partes.push('O Claude não conseguiu escolher todas as fotos.');
  const revisar = prontas + incompletas > 0;
  if (!revisar && resumo) partes.push('Nada para revisar.');
  return { titulo:!resumo ? 'O Atualizar parou' : revisar ? 'Tá na sua hora de revisar' : 'Atualização terminada', texto:partes.join(' ') };
}

module.exports = { criarCanal, notificar, montarAviso };
