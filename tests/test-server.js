// Testes do servidor (Code.gs) com serviços do Apps Script simulados. Execute: node tests/test-server.js
const assert = require('assert');
const { createEnv, fmtDate } = require('./gas-mock');
const SRC = require('path').join(__dirname, '..', 'src');
const env = createEnv({ srcDir: SRC, activeUser: 'owner@clinica.com' });
const R = env.run.bind(env);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓ ' + m); };

console.log('Instalação');
R('setup()');
const names = env.state.order;
ok(names.join() === 'Dashboard,Respostas,Especialidades,Configurações', 'abas criadas: ' + names.join(', '));
const resp = env.ss.getSheetByName('Respostas');
ok(resp.protections[0].warning === true, 'Respostas: aviso antes de editar manualmente');
ok(env.ss.getSheetByName('Dashboard').protections[0].editors.length === 1, 'Dashboard: só o proprietário edita');
ok(R('getSettings_().NOME_CLINICA') === 'Clínica Gastruns', 'nome padrão Clínica Gastruns');
ok(R('doGet().html').includes('Clínica Gastruns') && R('doGet().html').includes('id="btn-submit"'), 'formulário renderiza com botão Enviar');
ok(!R('doGet().html').includes('page=admin') && !/whatsapp/i.test(R('doGet().html')), 'sem painel administrativo nem WhatsApp');

const today = fmtDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
const add = (d) => { const p = today.split('-'); return new Date(Date.UTC(+p[0], +p[1]-1, +p[2]+d)).toISOString().slice(0,10); };
const base = { nome: 'Maria  Fernanda Souza', crm: 'crm 123456/sp', especialidade: 'Gastroenterologia', telefone: '11912345678', email: 'Maria@Exemplo.com',
  tipoAtendimento: 'Consulta', dataInicial: add(3), dataFinal: add(5), diaInteiro: false, horaInicial: '08:00', horaFinal: '12:00',
  previsaoRetorno: add(6), motivo: 'Férias', observacoes: '- remarcar pacientes' };
let seq = 0;
const submit = (data, sid) => { env.ctx.__p = { submissionId: sid || ('aaaaaaaa-bbbb-cccc-dddd-' + String(++seq).padStart(12, '0')), data, website: '' }; return R('submitResponse(__p)'); };

console.log('Validação no servidor');
let r = submit(Object.assign({}, base, { nome: '', email: 'x@' }));
ok(!r.ok && r.error.code === 'VALIDATION' && r.error.details.fields.nome && r.error.details.fields.email, 'obrigatórios e e-mail inválido');
ok(submit(Object.assign({}, base, { dataFinal: add(1) })).error.details.fields.dataFinal, 'data final antes da inicial');
ok(submit(Object.assign({}, base, { dataInicial: add(-1) })).error.details.fields.dataInicial, 'data no passado');
ok(submit(Object.assign({}, base, { horaFinal: '07:00' })).error.details.fields.horaFinal, 'horário final antes do inicial');
ok(submit(Object.assign({}, base, { motivo: 'Outro', observacoes: '' })).error.details.fields.observacoes, 'motivo "Outro" exige observações');
ok(submit(Object.assign({}, base, { especialidade: 'Inexistente' })).error.details.fields.especialidade, 'especialidade fora da lista');
env.ctx.__p = { submissionId: 'aaaaaaaa-bbbb-cccc-dddd-999999999999', data: base, website: 'spam' };
ok(!R('submitResponse(__p)').ok, 'armadilha anti-robô');
ok(env.ss.getSheetByName('Respostas').getLastRow() === 1, 'nada gravado com dados inválidos');

console.log('Resposta vai para a planilha');
r = submit(base, 'aaaaaaaa-bbbb-cccc-dddd-000000000100');
ok(r.ok && r.data.alreadyRegistered === false, 'resposta válida registrada');
const t = R('readTable_(getSheet_(SHEETS.RESPONSES))'); const row = t.rows[0], m = t.map;
ok(t.rows.length === 1, '1 linha na aba Respostas');
ok(row[m['Data/Hora da Resposta']].startsWith(fmtDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy')), 'data/hora preenchida automaticamente: ' + row[m['Data/Hora da Resposta']]);
ok(row[m['CRM']] === '123456-SP' && row[m['Telefone']] === '(11) 91234-5678' && row[m['E-mail']] === 'maria@exemplo.com' && row[m['Nome do Médico']] === 'Maria Fernanda Souza', 'dados normalizados');
ok(row[m['Observações']] === '- remarcar pacientes' && row[m['Horário Inicial']] === '08:00' && row[m['Data Inicial']].length === 10, 'textos, horários e datas legíveis');

console.log('Sem duplicidade');
r = submit(base, 'aaaaaaaa-bbbb-cccc-dddd-000000000100');
ok(r.ok && r.data.alreadyRegistered === true, 'mesmo envio repetido (duplo clique) não grava de novo');
r = submit(base);
ok(!r.ok && r.error.code === 'DUPLICATE' && /já enviou/.test(r.error.message), 'mesmos dados em novo envio => aviso de duplicidade');
ok(R('readTable_(getSheet_(SHEETS.RESPONSES))').rows.length === 1, 'continua 1 linha');

console.log('Dashboard');
ok(submit(Object.assign({}, base, { crm: '777777-SP', nome: 'Paulo Lima Reis', especialidade: 'Endoscopia Digestiva', tipoAtendimento: 'Exame', diaInteiro: true, motivo: 'Congresso ou evento científico', observacoes: '' })).ok, 'segunda resposta (dia inteiro) registrada');
ok(submit(Object.assign({}, base, { dataInicial: add(40), dataFinal: add(41), previsaoRetorno: '', tipoAtendimento: 'Ambos' })).ok, 'terceira resposta registrada');
const dsh = env.ss.getSheetByName('Dashboard');
const dv = (r, c) => dsh.getRange(r, c).getDisplayValues()[0][0];
ok(dsh.charts.length === 4, '4 gráficos: ' + dsh.charts.map(c => c.opts.title).join(' | '));
ok(dv(5, 2) === '3' && dv(5, 5) === '2' && dv(5, 8) === '2' && dv(5, 11) === '8', 'indicadores: 3 respostas, 2 médicos, 2 nos próximos 30 dias, 8 dias bloqueados');
const spec = dsh.charts.find(c => c.opts.title === 'Respostas por especialidade');
ok(spec.ranges[0].getDisplayValues().map(r => r.join('=')).join(' ; ') === 'Especialidade=Respostas ; Gastroenterologia=2 ; Endoscopia Digestiva=1', 'dados do gráfico por especialidade');
ok(dv(42, 2) === 'Maria Fernanda Souza' && dv(43, 2) === 'Paulo Lima Reis' && dv(43, 9) === 'Exame' && dv(44, 6).startsWith(new Date(Date.UTC(+add(40).slice(0,4), +add(40).slice(5,7)-1, +add(40).slice(8))).toISOString().slice(8,10)), 'próximos bloqueios em ordem de data');
ok(dv(61, 2) === 'Maria Fernanda Souza' && dv(61, 9) === '2', 'médicos com mais respostas');
const ids = dsh.charts.map(c => c.id).join();
submit(Object.assign({}, base, { crm: '555555-RJ', nome: 'Ana Costa Dias', especialidade: 'Hepatologia', dataInicial: add(7), dataFinal: add(7), previsaoRetorno: '' }));
ok(dv(5, 2) === '4', 'nova resposta atualiza o dashboard sozinha (total 4)');
ok(dsh.charts.length === 4 && dsh.charts.map(c => c.id).join() === ids, 'gráficos reaproveitados, sem duplicar');
ok(R('computeDashboard_([])').kpis.total === 0, 'dashboard vazio não quebra');

console.log('Segurança');
env.state.activeUser = '';
let threw = ''; try { R('setup()'); } catch (e) { threw = e.message; } ok(/permitida/.test(threw), 'visitante anônimo não executa setup()');
threw = ''; try { R('menuRefreshDashboard()'); } catch (e) { threw = e.message; } ok(/permitida/.test(threw), 'visitante anônimo não usa funções do menu');
ok(/não permitido/.test((() => { try { R("include('Code')"); } catch (e) { return e.message; } })()), 'include só entrega CSS/JavaScript');
for (let i = 0; i < 12; i++) submit(Object.assign({}, base, { crm: '888888-SP', dataInicial: add(100 + i), dataFinal: add(100 + i), previsaoRetorno: '' }));
ok(submit(Object.assign({}, base, { crm: '888888-SP', dataInicial: add(200), dataFinal: add(200), previsaoRetorno: '' })).error.code === 'RATE_LIMIT', 'limite de respostas por CRM por hora');
env.ctx.__p = { submissionId: 'aaaaaaaa-bbbb-cccc-dddd-000000000555', website: '', data: Object.assign({}, base, { crm: '444444-SP', observacoes: '=IMPORTXML("http://x")' }) };
ok(R('submitResponse(__p)').ok && R('readAllResponses_()')[0].values.observacoes === '=IMPORTXML("http://x")', 'texto com "=" gravado como texto, sem virar fórmula');

console.log(`\n${pass} verificações OK`);
