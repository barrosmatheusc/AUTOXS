const test = require('node:test');
const assert = require('node:assert/strict');
const { horariosVencidos, aplicarDisparo, TAREFAS } = require('../lembretes-painel');

test('dispara só os horários que chegaram desde a última checagem', () => {
  const v = horariosVencidos(new Date(2026, 11, 2, 10, 29, 50), new Date(2026, 11, 2, 10, 30, 5));
  assert.deepEqual(v.map(x => x.horario), ['10:30']);
  assert.equal(horariosVencidos(new Date(2026, 11, 2, 10, 30, 5), new Date(2026, 11, 2, 10, 30, 20)).length, 0);
});

test('não dispara horários anteriores à abertura do AutoXS', () => {
  assert.equal(horariosVencidos(new Date(2026, 11, 2, 12, 0), new Date(2026, 11, 2, 12, 1)).length, 0);
});

test('os quatro horários do dia existem', () => {
  const v = horariosVencidos(new Date(2026, 11, 2, 0, 0), new Date(2026, 11, 2, 23, 59));
  assert.deepEqual(v.map(x => x.horario), ['10:30', '14:30', '17:30', '20:30']);
});

test('cria as duas tarefas e não repete o mesmo horário', () => {
  const v = { chave:'2026-12-02|10:30', horario:'10:30' };
  const a = aplicarDisparo({}, v);
  assert.deepEqual(Object.keys(a.pendentes), TAREFAS.map(t => t.id));
  assert.equal(aplicarDisparo(a, v), a);
});

test('tarefa ainda pendente mantém o "desde" do primeiro horário', () => {
  const a = aplicarDisparo({}, { chave:'2026-12-02|10:30', horario:'10:30' });
  const b = aplicarDisparo(a, { chave:'2026-12-02|14:30', horario:'14:30' });
  assert.equal(b.pendentes.cardapio.desde, '10:30');
});

test('cardápio dispara 10 minutos antes de compartilhar destaques', () => {
  const { disparosVencidos } = require('../lembretes-painel');
  const d = disparosVencidos(new Date(2026, 11, 2, 0, 0), new Date(2026, 11, 2, 23, 59));
  const por = id => d.filter(x => x.tarefa.id === id).map(x => x.horario);
  assert.deepEqual(por('cardapio'), ['10:20', '14:20', '17:20', '20:20']);
  assert.deepEqual(por('destaques'), ['10:30', '14:30', '17:30', '20:30']);
  let estado = aplicarDisparo({}, d[0]);
  assert.deepEqual(Object.keys(estado.pendentes), ['cardapio']);
});
