// Testes do servidor (Code.gs) com serviços do Apps Script simulados. Execute: node tests/test-server.js
const assert = require('assert');
const { createEnv, fmtDate } = require('./gas-mock');
const SRC = require('path').join(__dirname, '..', 'src');
const env = createEnv({ srcDir: SRC, activeUser: 'owner@clinica.com' });
const R = env.run.bind(env);
const call = (expr) => R(expr);
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ✓ ' + m); };

console.log('setup()');
R('setup()');
const names = env.state.order;
ok(['Solicitações','Médicos','Especialidades','Configurações','Histórico de alterações','Dashboard'].every(n => names.includes(n)), 'cria as abas: ' + names.join(', '));
ok(names[0] === 'Dashboard', 'Dashboard é a primeira aba');
ok(!names.includes('Página1'), 'remove aba padrão vazia');
const req = env.ss.getSheetByName('Solicitações');
ok(req.protections[0].editors.length === 1, 'protege Solicitações (apenas proprietário)');
ok(env.ss.getSheetByName('Configurações').protections[0].warning === true, 'Configurações com aviso (editável)');

// configura canais
const set = env.ss.getSheetByName('Configurações');
const rows = set.getRange(2,1,set.getLastRow()-1,2).getValues();
rows.forEach((r,i)=>{ if(r[0]==='WHATSAPP_SETOR') set.getRange(i+2,2).setValue('5511912345678'); if(r[0]==='EMAIL_SETOR') set.getRange(i+2,2).setValue('agenda@clinica.com'); if(r[0]==='NOME_CLINICA') set.getRange(i+2,2).setValue('Clínica Teste'); });
R('SETTINGS_MEMO_ = null');

const today = fmtDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
const addDays = (iso, d) => { const p = iso.split('-'); return new Date(Date.UTC(+p[0], +p[1]-1, +p[2]+d)).toISOString().slice(0,10); };
const base = { nome: 'Maria  Fernanda Souza', crm: 'crm 123456/sp', especialidade: 'Cardiologia', telefone: '11912345678', email: 'Maria@Exemplo.com',
  tipoAtendimento: 'Consulta', dataInicial: addDays(today, 3), dataFinal: addDays(today, 5), diaInteiro: false, horaInicial: '08:00', horaFinal: '12:00',
  previsaoRetorno: addDays(today, 6), motivo: 'Férias', observacoes: '- remarcar pacientes' };
env.ctx.__p = null;
const submit = (data, channel, sid) => { env.ctx.__p = { submissionId: sid, channel, data, website: '' }; return R('submitRequest(__p)'); };

console.log('Validação');
let r = submit(Object.assign({}, base, { nome: '', dataFinal: addDays(today, 1), email: 'x@' }), 'email', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(!r.ok && r.error.code === 'VALIDATION' && r.error.details.fields.nome && r.error.details.fields.email, 'campos obrigatórios/inválidos rejeitados no servidor');
r = submit(Object.assign({}, base, { dataFinal: addDays(today, 1) }), 'email', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(!r.ok && r.error.details.fields.dataFinal, 'data final anterior à inicial rejeitada');
r = submit(Object.assign({}, base, { dataInicial: addDays(today, -1) }), 'email', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(!r.ok && r.error.details.fields.dataInicial, 'data no passado rejeitada');
r = submit(Object.assign({}, base, { horaFinal: '07:00' }), 'email', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(!r.ok && r.error.details.fields.horaFinal, 'horário final <= inicial rejeitado');
r = submit(Object.assign({}, base, { motivo: 'Outro', observacoes: '' }), 'email', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(!r.ok && r.error.details.fields.observacoes, 'observações obrigatórias quando motivo = Outro');
r = submit(Object.assign({}, base, { especialidade: 'Inexistente' }), 'email', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(!r.ok && r.error.details.fields.especialidade, 'opção fora da lista rejeitada');
r = submit(base, 'sms', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(!r.ok && r.error.code === 'BAD_REQUEST', 'canal inválido rejeitado');
r = submit(base, 'toString', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(!r.ok && r.error.code === 'BAD_REQUEST', 'canal "toString" rejeitado (hasOwnProperty)');
env.ctx.__p = { submissionId: 'aaaaaaaa-bbbb-cccc-dddd-000000000009', channel: 'email', data: base, website: 'spam' };
ok(!R('submitRequest(__p)').ok, 'honeypot bloqueia robôs');

console.log('Registro por e-mail');
r = submit(base, 'email', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(r.ok, 'solicitação válida registrada');
const year = today.slice(0,4);
ok(r.data.protocol === `BLQ-${year}-00001`, 'protocolo ' + r.data.protocol);
ok(r.data.status === 'Pendente', 'status inicial Pendente (sem aprovação automática)');
ok(r.data.email.sent && r.data.email.receiptSent, 'e-mail ao setor + comprovante ao médico');
ok(env.state.sent[0].to === 'agenda@clinica.com' && env.state.sent[0].replyTo === 'maria@exemplo.com', 'e-mail ao setor com replyTo do médico');
ok(env.state.sent[1].to === 'maria@exemplo.com' && !JSON.stringify(env.state.sent[1]).includes('agenda@clinica.com'), 'comprovante não expõe e-mail do setor');
const flat = JSON.stringify(r.data);
ok(!flat.includes('5511912345678') && !flat.includes('agenda@clinica.com'), 'resposta e-mail não expõe contatos do setor');
const tbl = R('readTable_(getSheet_(SHEETS.REQUESTS))');
const row = tbl.rows[0], m = tbl.map;
ok(row[m['CRM']] === '123456-SP' && row[m['Telefone']] === '(11) 91234-5678' && row[m['E-mail']] === 'maria@exemplo.com' && row[m['Nome do Médico']] === 'Maria Fernanda Souza', 'normalização CRM/telefone/e-mail/nome');
ok(row[m['Observações']] === '- remarcar pacientes', 'texto iniciado por "-" preservado sem virar fórmula');
ok(row[m['E-mail ao Setor Enviado em']] !== '', 'data de envio do e-mail registrada');
ok(row[m['Horário Inicial']] === '08:00' && row[m['Data Inicial']].length === 10, 'datas/horários legíveis na planilha');

console.log('Duplicidade e idempotência');
let before = env.state.sent.length;
r = submit(base, 'email', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(r.ok && !r.data.isNew && r.data.protocol.endsWith('00001') && r.data.email.alreadySent && env.state.sent.length === before, 'mesmo envio repetido não duplica registro nem e-mail');
r = submit(base, 'whatsapp', 'aaaaaaaa-bbbb-cccc-dddd-000000000001');
ok(r.ok && !r.data.isNew && r.data.whatsapp.url.startsWith('https://wa.me/5511912345678?text='), 'mesmo envio por WhatsApp reaproveita protocolo');
ok(R('readTable_(getSheet_(SHEETS.REQUESTS))').rows.length === 1, 'continua 1 linha na planilha');
ok(R('readTable_(getSheet_(SHEETS.REQUESTS))').rows[0][m['Canal de Envio']] === 'E-mail, WhatsApp', 'canal atualizado para "E-mail, WhatsApp"');
r = submit(base, 'whatsapp', 'aaaaaaaa-bbbb-cccc-dddd-000000000002');
ok(!r.ok && r.error.code === 'DUPLICATE' && r.error.details.protocol.endsWith('00001'), 'mesmo conteúdo com novo envio => DUPLICATE');

console.log('Registro por WhatsApp');
r = submit(Object.assign({}, base, { diaInteiro: true, horaInicial: '09:00', tipoAtendimento: 'Ambos' }), 'whatsapp', 'aaaaaaaa-bbbb-cccc-dddd-000000000003');
ok(r.ok && r.data.protocol.endsWith('00002'), 'protocolo sequencial ' + r.data.protocol);
const msg = decodeURIComponent(r.data.whatsapp.url.split('text=')[1]);
ok(msg.includes('*Protocolo:* ' + r.data.protocol) && msg.includes('Bloquear o dia inteiro:* Sim') && !msg.includes('Horário inicial'), 'mensagem WhatsApp organizada (oculta horários no dia inteiro)');
console.log('\n--- Mensagem WhatsApp gerada ---\n' + msg + '\n--------------------------------');

console.log('Médicos');
const doc = env.ss.getSheetByName('Médicos').getRange(2,1,1,8).getDisplayValues()[0];
ok(doc[0] === '123456-SP' && doc[7] === '2', 'aba Médicos atualizada (total 2)');

console.log('Consulta pública');
r = R(`checkRequestStatus('BLQ-${year}-00001', '123456-SP')`);
ok(r.ok && r.data.status === 'Pendente', 'consulta com protocolo + CRM');
r = R(`checkRequestStatus('BLQ-${year}-00001', '999999-SP')`);
ok(!r.ok && r.error.code === 'NOT_FOUND', 'CRM divergente não revela dados');

console.log('Administração');
r = R(`adminLogin('admin@clinica.com', 'Senha1234')`);
ok(!r.ok && r.error.code === 'AUTH', 'login sem admin cadastrado falha');
env.ctx.__a = { name: 'Ana Gestora', email: 'Admin@Clinica.com', password: 'Senha1234' };
ok(R('adminManagerSave(__a)').ok, 'operador (editor) cadastra administrador');
ok(!Object.values(env.state.props).some(v => v.includes('Senha1234')), 'senha não armazenada em texto puro');
env.state.activeUser = '';
ok(R('adminManagerSave(__a)').error.code === 'FORBIDDEN', 'anônimo via web NÃO consegue cadastrar admin');
ok(R('adminManagerList()').error.code === 'FORBIDDEN', 'anônimo via web NÃO lista admins');
let threw = false; try { R('setup()'); } catch (e) { threw = /permitida/.test(e.message); } ok(threw, 'anônimo via web NÃO executa setup()');
env.state.activeUser = 'owner@clinica.com';
r = R(`adminLogin('admin@clinica.com', 'errada123')`);
ok(!r.ok && r.error.code === 'AUTH', 'senha errada rejeitada');
r = R(`adminLogin('admin@clinica.com', 'Senha1234')`);
ok(r.ok && /^[a-f0-9]{64}$/.test(r.data.token), 'login válido gera token');
const token = r.data.token; env.ctx.__t = token;
ok(R(`adminListRequests('deadbeef')`).error.code === 'AUTH', 'API admin sem token válido => AUTH');
r = R('adminListRequests(__t)');
ok(r.ok && r.data.records.length === 2 && r.data.stats.total === 2 && r.data.stats['Pendente'] === 2, 'lista e estatísticas');
ok(!JSON.stringify(r.data).includes('aaaaaaaa-bbbb'), 'IDs internos não vão ao navegador');
r = R(`adminGetRequest(__t, 'BLQ-${year}-00001')`);
ok(r.ok && r.data.integrityOk === true && r.data.history.length >= 2, 'detalhe com integridade OK e histórico');
const upd = r.data.record.updatedAt;
env.ctx.__c = { protocol: `BLQ-${year}-00001`, status: 'Concluída', adminNotes: '', expectedUpdatedAt: upd };
ok(R('adminUpdateRequest(__t, __c)').error.code === 'VALIDATION', 'transição Pendente -> Concluída bloqueada');
env.ctx.__c = { protocol: `BLQ-${year}-00001`, status: 'Recusada', adminNotes: '', expectedUpdatedAt: upd };
ok(/justificativa/.test(R('adminUpdateRequest(__t, __c)').error.message), 'recusa exige justificativa');
env.ctx.__c = { protocol: `BLQ-${year}-00001`, status: 'Aprovada', adminNotes: '=HYPERLINK("x")', expectedUpdatedAt: upd, notifyDoctor: true, doctorMessage: 'Ok, bloqueado.' };
before = env.state.sent.length;
r = R('adminUpdateRequest(__t, __c)');
ok(r.ok && r.data.record.status === 'Aprovada' && r.data.record.updatedBy === 'admin@clinica.com', 'aprovação registrada com autor');
ok(r.data.record.adminNotes === '=HYPERLINK("x")', 'observação com "=" gravada como texto (sem fórmula)');
ok(r.data.notification.sent && env.state.sent.length === before + 1 && env.state.sent[before].to === 'maria@exemplo.com', 'médico notificado por e-mail');
env.ctx.__c = { protocol: `BLQ-${year}-00001`, status: 'Concluída', adminNotes: 'x', expectedUpdatedAt: upd };
ok(R('adminUpdateRequest(__t, __c)').error.code === 'CONFLICT', 'edição concorrente detectada (CONFLICT)');
const hist = R('adminGetHistory(__t, {})').data.entries;
ok(hist.some(h => h.action === 'ALTERAÇÃO DE STATUS' && h.from === 'Pendente' && h.to === 'Aprovada' && h.user === 'admin@clinica.com'), 'histórico registra alteração de status');
ok(hist.some(h => h.action === 'LOGIN'), 'histórico registra login');

console.log('Integridade');
const sh = env.ss.getSheetByName('Solicitações');
sh.getRange(2, m['Nome do Médico'] + 1).setValue('Nome Adulterado');
ok(R(`adminGetRequest(__t, 'BLQ-${year}-00001')`).data.integrityOk === false, 'edição manual na planilha detectada');

console.log('Exportação');
r = R(`adminCreateExportLink(__t, { status: 'Aprovada' })`);
ok(r.ok, 'link de exportação criado');
const id = r.data.url.split('id=')[1];
const out = R(`doGet({ parameter: { action: 'export', id: '${id}' } })`);
ok(out.text.startsWith('﻿"Protocolo"') && out.text.split('\r\n').length === 2 && out.text.includes("\"'=HYPERLINK"), 'CSV filtrado (1 registro) com proteção contra fórmulas');
ok(R(`doGet({ parameter: { action: 'export', id: '${id}' } })`).html.includes('expirado'), 'link de exportação é de uso único');

console.log('Dashboard');
const dsh = env.ss.getSheetByName('Dashboard');
const dv = (r, c) => dsh.getRange(r, c).getDisplayValues()[0][0];
ok(dsh.charts.length === 6, '6 gráficos na aba Dashboard: ' + dsh.charts.map(c => c.opts.title).join(' | '));
ok(dv(5, 2) === '2' && dv(5, 5) === '1' && dv(5, 8) === '1', 'indicadores: total 2, pendentes 1, aprovadas 1 (após aprovação)');
ok(dv(8, 11) === '100%' || dv(8, 11) === '1', 'taxa de aprovação calculada: ' + dv(8, 11));
const chartIds = dsh.charts.map(c => c.id).join();
const spec = dsh.charts.find(c => c.opts.title === 'Solicitações por especialidade');
ok(spec.ranges[0].getDisplayValues().map(r => r.join('=')).join(' ; ') === 'Especialidade=Solicitações ; Cardiologia=2', 'dados do gráfico por especialidade');
ok(dv(62, 2).startsWith('BLQ-') && ['Nome Adulterado', 'Maria Fernanda Souza'].includes(dv(81, 2)) && dv(81, 9) === '2', 'tabelas de próximos bloqueios e médicos');
const dl = R('adminListRequests(__t)').data.dashboard;
ok(dl.kpis.total === 2 && dl.byMonth.length === 12 && dl.byMonth[11].value === 2 && dl.byType.map(x => x.label).join() === 'Consulta,Ambos', 'dados do dashboard enviados ao painel');
const before2 = dsh.charts.length;
env.ctx.__p = { submissionId: 'aaaaaaaa-bbbb-cccc-dddd-000000000077', channel: 'email', website: '', data: Object.assign({}, base, { crm: '777777-SP', nome: 'Paulo Lima Reis', especialidade: 'Pediatria' }) };
ok(R('submitRequest(__p)').ok && dv(5, 2) === '3', 'nova resposta atualiza o dashboard automaticamente (total 3)');
const spec2 = dsh.charts.find(c => c.opts.title === 'Solicitações por especialidade');
ok(dsh.charts.length === before2 && spec2.ranges[0].nr === 3, 'gráfico existente reaproveitado com intervalo ajustado (sem duplicar)');
ok(R('computeDashboard_([])').kpis.approvalRate === null, 'dashboard vazio não quebra');

console.log('Páginas');
const page = R(`doGet({ parameter: {} })`).html;
ok(page.includes('window.BOOT = {') && !page.includes('5511912345678') && !page.includes('agenda@clinica.com'), 'formulário não expõe WhatsApp/e-mail do setor');
ok(R(`doGet({ parameter: { page: 'admin' } })`).html.includes('id="login-form"'), 'painel administrativo renderiza login');

console.log('Bloqueio de força bruta');
for (let i = 0; i < 5; i++) R(`adminLogin('admin@clinica.com', 'errada${i}xx')`);
ok(R(`adminLogin('admin@clinica.com', 'Senha1234')`).error.code === 'LOCKED', 'conta bloqueada após 5 tentativas');

console.log('Falha de e-mail');
const env2 = createEnv({ srcDir: SRC, activeUser: 'owner@clinica.com', failMail: true });
env2.run('setup()');
const s2 = env2.ss.getSheetByName('Configurações');
s2.getRange(2,1,s2.getLastRow()-1,1).getValues().forEach((x,i)=>{ if (x[0]==='EMAIL_SETOR') s2.getRange(i+2,2).setValue('agenda@clinica.com'); });
env2.run('SETTINGS_MEMO_ = null');
env2.ctx.__p = { submissionId: 'aaaaaaaa-bbbb-cccc-dddd-000000000001', channel: 'email', data: base, website: '' };
r = env2.run('submitRequest(__p)');
ok(r.ok && r.data.email.sent === false && r.data.email.error && r.data.protocol, 'falha no e-mail: registro mantido + erro informado');
r = env2.run(`submitRequest({ submissionId: 'aaaaaaaa-bbbb-cccc-dddd-000000000001', channel: 'whatsapp', data: __p.data })`);
ok(!r.ok && r.error.code === 'CHANNEL', 'WhatsApp não configurado => canal indisponível');

console.log(`\n${pass} verificações OK`);
