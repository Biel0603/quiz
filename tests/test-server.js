// Testes do servidor (Code.gs) com serviços do Apps Script simulados. Execute: node tests/test-server.js
const assert = require('assert');
const { createEnv, fmtDate } = require('./gas-mock');
const SRC = require('path').join(__dirname, '..', 'src');
const env = createEnv({ srcDir: SRC, activeUser: 'owner@clinica.com' });
const R = env.run.bind(env);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓ ' + m); };

console.log('Instalação');
R('setup()');
ok(env.state.order.join() === 'Respostas,Especialidades,Configurações', 'abas criadas: ' + env.state.order.join(', '));
const visible = env.state.order.filter(n => !env.ss.getSheetByName(n).isHidden);
ok(visible.join() === 'Respostas', 'planilha mostra só a aba Respostas (ajustes ocultos)');
const headers = env.ss.getSheetByName('Respostas').getRange(1, 1, 1, 13).getDisplayValues()[0].filter(String);
ok(headers.join(' | ') === 'Data/Hora da Resposta | Profissional | Especialidade | Tipo de Atendimento | Data de Início | Data de Término | Dia Inteiro | Horário Inicial | Horário Final | Motivo | ID de Envio | Chave de Duplicidade',
  'colunas: ' + headers.slice(0, 10).join(' | '));
ok(env.ss.getSheetByName('Respostas').protections[0].warning === true, 'Respostas: aviso antes de editar manualmente');
const senha = R('getSettings_().SENHA_DASHBOARD');
ok(/^[a-z2-9]{8}$/.test(senha), 'senha do dashboard criada automaticamente: ' + senha);
const boot = JSON.parse(R('safeJson_(buildBootstrap_(getSettings_()))').replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&'));
ok(boot.clinic.logoUrl.startsWith('data:image/webp;base64,') && boot.clinic.name === 'Clínica Gastrus', 'logomarca da Gastrus embutida e nome Clínica Gastrus');
ok(boot.fields.find(f => f.id === 'especialidade').options.map(o => o.value).join(', ') === 'Proctologista, Gastroenterologia, Otorrinolaringologista, Nutricionista, Mastologista, Ultrassonografia, Anestesista', 'especialidades da Gastrus');
ok(boot.fields.find(f => f.id === 'motivo').type === 'textarea' && !boot.fields.find(f => f.id === 'outroMotivo'), 'motivo é texto livre (sem lista)');
ok(R('doGet().html').includes('Clínica Gastrus') && R('doGet().html').includes('desbloqueio de agenda'), 'formulário com nome da clínica e título oficial');
ok(R("doGet({ parameter: { d: '' }, queryString: 'd' }).html").includes('"page":"dashboard"') && R("doGet({ parameter: {}, queryString: 'd' }).html").includes('"page":"dashboard"'), 'link curto ?d abre o dashboard');
ok(R("doGet({ parameter: {}, queryString: '' }).html").includes('"page":"form"') && R('doGet().html').includes('"appUrl":"http://localhost:8787/exec"'), 'link sem nada abre o formulário (com botão Área do setor)');
ok(R("doGet({ parameter: { page: 'dashboard' } }).html").includes('"page":"dashboard"') && !R("doGet({ parameter: { page: 'dashboard' } }).html").includes(senha), 'página do dashboard não expõe a senha');

const today = fmtDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
const add = (d) => { const p = today.split('-'); return new Date(Date.UTC(+p[0], +p[1]-1, +p[2]+d)).toISOString().slice(0,10); };
const base = { nome: 'Dra.  Maria Souza', especialidade: 'Gastroenterologia', tipoAtendimento: 'Consulta',
  dataInicial: add(3), dataFinal: add(5), diaInteiro: true, horaInicial: '', horaFinal: '', motivo: 'Férias' };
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
ok(submit(with_({ motivo: 'ab' })).error.details.fields.motivo, 'motivo muito curto é recusado');
ok(submit(with_({ especialidade: 'Cardiologia' })).error.details.fields.especialidade, 'especialidade fora da lista é recusada');
ok(submit(with_({ tipoAtendimento: 'Cirurgia' })).error.details.fields.tipoAtendimento, 'tipo fora de Consulta/Exame/Ambos');
env.ctx.__p = { submissionId: 'aaaaaaaa-bbbb-cccc-dddd-999999999999', data: base, website: 'spam' };
ok(!R('submitResponse(__p)').ok, 'armadilha anti-robô');
ok(env.ss.getSheetByName('Respostas').getLastRow() === 1, 'nada gravado com dados inválidos');

console.log('Resposta vai para a planilha');
r = submit(base, 'aaaaaaaa-bbbb-cccc-dddd-000000000100');
ok(r.ok && r.data.alreadyRegistered === false, 'resposta válida registrada');
let t = R('readTable_(getSheet_(SHEETS.RESPONSES))'), row = t.rows[0], m = t.map;
ok(t.rows.length === 1 && row[m['Data/Hora da Resposta']].startsWith(fmtDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy')), 'data da solicitação automática: ' + row[m['Data/Hora da Resposta']]);
ok(row[m['Profissional']] === 'Dra. Maria Souza' && row[m['Tipo de Atendimento']] === 'Consulta' && row[m['Dia Inteiro']] === 'Sim' && row[m['Motivo']] === 'Férias', 'dados gravados');
ok(row[m['Horário Inicial']] === '', 'horários ocultos (dia inteiro) não são gravados');
ok(submit(with_({ nome: 'Paulo Reis', tipoAtendimento: 'Exame', diaInteiro: false, horaInicial: '11:00', horaFinal: '13:00', motivo: '- plantão extra\nem outra unidade' })).ok, 'resposta com horário e motivo escrito');
t = R('readTable_(getSheet_(SHEETS.RESPONSES))'); row = t.rows[1];
ok(row[m['Horário Inicial']] === '11:00' && row[m['Motivo']] === '- plantão extra\nem outra unidade', 'horário e motivo escrito gravados como texto');

console.log('Sem duplicidade');
ok(submit(base, 'aaaaaaaa-bbbb-cccc-dddd-000000000100').data.alreadyRegistered === true, 'mesmo envio repetido (duplo clique) não grava de novo');
r = submit(with_({ nome: 'dra maria souza' }));
ok(!r.ok && r.error.code === 'DUPLICATE', 'mesmos dados (nome com outra grafia) => aviso de duplicidade');
ok(R('readTable_(getSheet_(SHEETS.RESPONSES))').rows.length === 2, 'continua 2 linhas');

console.log('Dashboard no site');
ok(submit(with_({ dataInicial: add(40), dataFinal: add(41), tipoAtendimento: 'Ambos', motivo: '  férias ' })).ok, 'terceira resposta');
ok(R("getDashboard('errada')").error.code === 'AUTH', 'senha errada não mostra nada');
ok(R("getDashboard('')").error.code === 'AUTH', 'sem senha não mostra nada');
const dres = R('getDashboard(getSettings_().SENHA_DASHBOARD)');
ok(dres.ok, 'senha certa abre o dashboard');
const dd = dres.data;
ok(dd.kpis.total === 3 && dd.kpis.doctors === 2 && dd.kpis.upcoming30 === 2 && dd.kpis.blockedDays === 8, 'indicadores: 3 respostas, 2 médicos, 2 nos próximos 30 dias, 8 dias');
ok(dd.byMonth.length === 12 && dd.byMonth[11].value === 3, 'respostas por mês (12 meses)');
ok(dd.byReason.length === 2 && dd.byReason[0].label === 'Férias' && dd.byReason[0].value === 2 && dd.byType.map(x => x.label).join() === 'Consulta,Exame,Ambos', 'motivos escritos iguais são agrupados ("Férias" = " férias ")');
ok(dd.upcoming[0].name === 'Dra. Maria Souza' && dd.upcoming[1].reason === '- plantão extra em outra unidade', 'próximos desbloqueios, com o motivo escrito');
ok(dd.topDoctors[0].name === 'Dra. Maria Souza' && dd.topDoctors[0].total === 2, 'médicos com mais respostas (mesmo médico agrupado)');
ok(!env.ss.getSheetByName('Dashboard'), 'não existe aba Dashboard na planilha');
R('menuOpenDashboard()');
ok(env.state.dialog && env.state.dialog.html.includes('"page":"dashboard-sheet"') && env.state.dialog.w === 1180, 'menu "Abrir dashboard" abre a janela dentro da planilha');
const ed = R('getDashboardEditor()');
ok(ed.ok && ed.data.kpis.total === 3, 'dashboard dentro da planilha não pede senha para o dono');
ok(R('computeDashboard_([])').kpis.total === 0, 'dashboard vazio não quebra');
for (let k = 0; k < 20; k++) R(`getDashboard('x${k}')`);
ok(R('getDashboard(getSettings_().SENHA_DASHBOARD)').error.code === 'LOCKED', 'bloqueio após 20 senhas erradas');
env.state.cache = {};

console.log('Segurança');
env.state.activeUser = '';
let threw = ''; try { R('setup()'); } catch (e) { threw = e.message; } ok(/permitida/.test(threw), 'visitante anônimo não executa setup()');
ok(R('getDashboardEditor()').error.code === 'FORBIDDEN', 'visitante anônimo não abre o dashboard sem senha');
threw = ''; try { R('menuOpenSettings()'); } catch (e) { threw = e.message; } ok(/permitida/.test(threw), 'visitante anônimo não usa funções do menu');
for (let i = 0; i < 12; i++) submit(with_({ nome: 'Carlos Lima', dataInicial: add(100 + i), dataFinal: add(100 + i) }));
ok(submit(with_({ nome: 'Carlos Lima', dataInicial: add(200), dataFinal: add(200) })).error.code === 'RATE_LIMIT', 'limite de respostas por médico por hora');
ok(submit(with_({ nome: 'Rita Alves', motivo: '=IMPORTXML("http://x")' })).ok &&
  R('readAllResponses_()')[0].values.motivo === '=IMPORTXML("http://x")', 'texto com "=" gravado como texto, sem virar fórmula');

console.log(`\n${pass} verificações OK`);
