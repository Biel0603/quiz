// Testes do servidor (Code.gs) com serviços do Apps Script simulados. Execute: node tests/test-server.js
const assert = require('assert');
const { createEnv, fmtDate } = require('./gas-mock');
const SRC = require('path').join(__dirname, '..', 'src');
const env = createEnv({ srcDir: SRC, activeUser: 'owner@clinica.com' });
const R = env.run.bind(env);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓ ' + m); };

console.log('Instalação');
R('setup()');
ok(env.state.order.join() === 'Dashboard,Respostas,Especialidades,Configurações', 'abas criadas: ' + env.state.order.join(', '));
const headers = env.ss.getSheetByName('Respostas').getRange(1, 1, 1, 13).getDisplayValues()[0].filter(String);
ok(headers.join(' | ') === 'Data/Hora da Resposta | Profissional | Especialidade | Tipo de Atendimento | Data de Início | Data de Término | Dia Inteiro | Horário Inicial | Horário Final | Motivo | Outro Motivo | ID de Envio | Chave de Duplicidade',
  'colunas iguais ao modelo oficial: ' + headers.slice(0, 11).join(' | '));
ok(env.ss.getSheetByName('Respostas').protections[0].warning === true, 'Respostas: aviso antes de editar manualmente');
ok(env.ss.getSheetByName('Dashboard').protections[0].editors.length === 1, 'Dashboard: só o proprietário edita');
const boot = JSON.parse(R('safeJson_(buildBootstrap_(getSettings_()))').replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&'));
ok(boot.clinic.logoUrl.startsWith('data:image/webp;base64,') && boot.clinic.name === 'Clínica Gastrus', 'logomarca da Gastrus embutida e nome Clínica Gastrus');
ok(boot.fields.find(f => f.id === 'motivo').options.map(o => o.value).join(' ; ') === 'Férias / Recesso ; Congresso / Curso / Evento Científico ; Compromisso Pessoal / Saúde ; Reunião Clínica / Administrativa ; Outro', 'motivos do modelo oficial');
ok(R('doGet().html').includes('Clínica Gastrus') && R('doGet().html').includes('desbloqueio de agenda'), 'formulário com nome da clínica e título oficial');

const today = fmtDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
const add = (d) => { const p = today.split('-'); return new Date(Date.UTC(+p[0], +p[1]-1, +p[2]+d)).toISOString().slice(0,10); };
const base = { nome: 'Dra.  Maria Souza', especialidade: 'Gastroenterologia', tipoAtendimento: 'Consulta',
  dataInicial: add(3), dataFinal: add(5), diaInteiro: true, horaInicial: '', horaFinal: '', motivo: 'Férias / Recesso', outroMotivo: '' };
let seq = 0;
const submit = (data, sid) => { env.ctx.__p = { submissionId: sid || ('aaaaaaaa-bbbb-cccc-dddd-' + String(++seq).padStart(12, '0')), data, website: '' }; return R('submitResponse(__p)'); };
const with_ = (o) => Object.assign({}, base, o);

console.log('Validação no servidor');
let r = submit(with_({ nome: '', tipoAtendimento: '', motivo: '' }));
ok(!r.ok && r.error.code === 'VALIDATION' && ['nome', 'tipoAtendimento', 'motivo'].every(k => r.error.details.fields[k]), 'nome, tipo e motivo obrigatórios');
ok(submit(with_({ dataFinal: add(1) })).error.details.fields.dataFinal, 'data de término antes do início');
ok(submit(with_({ dataInicial: add(-1) })).error.details.fields.dataInicial, 'data no passado');
ok(submit(with_({ diaInteiro: false })).error.details.fields.horaInicial, 'sem "dia inteiro" exige horários');
ok(submit(with_({ diaInteiro: false, horaInicial: '13:00', horaFinal: '11:00' })).error.details.fields.horaFinal, 'horário final antes do inicial');
ok(submit(with_({ motivo: 'Outro' })).error.details.fields.outroMotivo, '"Outro" exige escrever o motivo');
ok(submit(with_({ motivo: 'Inventado' })).error.details.fields.motivo, 'motivo fora da lista');
ok(submit(with_({ tipoAtendimento: 'Cirurgia' })).error.details.fields.tipoAtendimento, 'tipo fora de Consulta/Exame/Ambos');
env.ctx.__p = { submissionId: 'aaaaaaaa-bbbb-cccc-dddd-999999999999', data: base, website: 'spam' };
ok(!R('submitResponse(__p)').ok, 'armadilha anti-robô');
ok(env.ss.getSheetByName('Respostas').getLastRow() === 1, 'nada gravado com dados inválidos');

console.log('Resposta vai para a planilha');
r = submit(with_({ outroMotivo: 'ignorado' }), 'aaaaaaaa-bbbb-cccc-dddd-000000000100');
ok(r.ok && r.data.alreadyRegistered === false, 'resposta válida registrada');
let t = R('readTable_(getSheet_(SHEETS.RESPONSES))'), row = t.rows[0], m = t.map;
ok(t.rows.length === 1 && row[m['Data/Hora da Resposta']].startsWith(fmtDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy')), 'data da solicitação automática: ' + row[m['Data/Hora da Resposta']]);
ok(row[m['Profissional']] === 'Dra. Maria Souza' && row[m['Tipo de Atendimento']] === 'Consulta' && row[m['Dia Inteiro']] === 'Sim' && row[m['Motivo']] === 'Férias / Recesso', 'dados gravados');
ok(row[m['Outro Motivo']] === '' && row[m['Horário Inicial']] === '', 'campos ocultos não são gravados');
ok(submit(with_({ nome: 'Paulo Reis', tipoAtendimento: 'Exame', diaInteiro: false, horaInicial: '11:00', horaFinal: '13:00', motivo: 'Outro', outroMotivo: '- plantão extra' })).ok, 'resposta com horário e motivo "Outro"');
t = R('readTable_(getSheet_(SHEETS.RESPONSES))'); row = t.rows[1];
ok(row[m['Horário Inicial']] === '11:00' && row[m['Outro Motivo']] === '- plantão extra', 'horário e "outro motivo" gravados como texto');

console.log('Sem duplicidade');
ok(submit(base, 'aaaaaaaa-bbbb-cccc-dddd-000000000100').data.alreadyRegistered === true, 'mesmo envio repetido (duplo clique) não grava de novo');
r = submit(with_({ nome: 'dra maria souza' }));
ok(!r.ok && r.error.code === 'DUPLICATE', 'mesmos dados (nome com outra grafia) => aviso de duplicidade');
ok(R('readTable_(getSheet_(SHEETS.RESPONSES))').rows.length === 2, 'continua 2 linhas');

console.log('Dashboard');
ok(submit(with_({ dataInicial: add(40), dataFinal: add(41), tipoAtendimento: 'Ambos', motivo: 'Reunião Clínica / Administrativa' })).ok, 'terceira resposta');
const dsh = env.ss.getSheetByName('Dashboard');
const dv = (r, c) => dsh.getRange(r, c).getDisplayValues()[0][0];
ok(dsh.charts.length === 4, '4 gráficos: ' + dsh.charts.map(c => c.opts.title).join(' | '));
ok(dv(5, 2) === '3' && dv(5, 5) === '2' && dv(5, 8) === '2' && dv(5, 11) === '8', 'indicadores: 3 respostas, 2 médicos, 2 nos próximos 30 dias, 8 dias');
const reason = dsh.charts.find(c => c.opts.title === 'Motivos do desbloqueio');
ok(reason.ranges[0].getDisplayValues().length === 4, 'gráfico de motivos com 3 motivos');
ok(dv(42, 2) === 'Dra. Maria Souza' && dv(43, 2) === 'Paulo Reis' && dv(43, 10) === 'Outro: - plantão extra', 'próximos desbloqueios, com o "outro motivo" escrito');
ok(dv(61, 2) === 'Dra. Maria Souza' && dv(61, 8) === '2', 'médicos com mais respostas (mesmo médico agrupado)');
const ids = dsh.charts.map(c => c.id).join();
submit(with_({ nome: 'Ana Costa', especialidade: 'Hepatologia', dataInicial: add(7), dataFinal: add(7) }));
ok(dv(5, 2) === '4' && dsh.charts.map(c => c.id).join() === ids, 'nova resposta atualiza o dashboard sem duplicar gráficos');
ok(R('computeDashboard_([])').kpis.total === 0, 'dashboard vazio não quebra');

console.log('Segurança');
env.state.activeUser = '';
let threw = ''; try { R('setup()'); } catch (e) { threw = e.message; } ok(/permitida/.test(threw), 'visitante anônimo não executa setup()');
threw = ''; try { R('menuRefreshDashboard()'); } catch (e) { threw = e.message; } ok(/permitida/.test(threw), 'visitante anônimo não usa funções do menu');
for (let i = 0; i < 12; i++) submit(with_({ nome: 'Carlos Lima', dataInicial: add(100 + i), dataFinal: add(100 + i) }));
ok(submit(with_({ nome: 'Carlos Lima', dataInicial: add(200), dataFinal: add(200) })).error.code === 'RATE_LIMIT', 'limite de respostas por médico por hora');
ok(submit(with_({ nome: 'Rita Alves', motivo: 'Outro', outroMotivo: '=IMPORTXML("http://x")' })).ok &&
  R('readAllResponses_()')[0].values.outroMotivo === '=IMPORTXML("http://x")', 'texto com "=" gravado como texto, sem virar fórmula');

console.log(`\n${pass} verificações OK`);
