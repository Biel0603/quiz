/**
 * =============================================================================
 *  CLÍNICA GASTRUNS · SOLICITAÇÕES DE BLOQUEIO DE AGENDA
 *  Formulário do médico  ->  Google Planilhas  ->  Dashboard
 * =============================================================================
 *  Arquivo: Code.gs (lado servidor)
 *
 *  Organização:
 *    1. Configuração geral e ESQUEMA DO FORMULÁRIO  <-- personalize aqui
 *    2. Aplicativo web (doGet / include)
 *    3. Instalação da planilha (setup, menu, proteções)
 *    4. Leitura e escrita na planilha
 *    5. Configurações (aba "Configurações")
 *    6. Validação dos dados (servidor)
 *    7. Recebimento das respostas (chamado pelo formulário)
 *    8. Dashboard (aba "Dashboard")
 *    9. Utilitários
 *
 *  Segurança: só funções SEM "_" no final podem ser chamadas pelo navegador.
 * =============================================================================
 */

// =============================================================================
// 1. CONFIGURAÇÃO GERAL E ESQUEMA DO FORMULÁRIO
// =============================================================================

const APP = Object.freeze({
  VERSION: '2.0.0',
  STRUCTURE_VERSION: '3',
  DEFAULT_TIMEZONE: 'America/Sao_Paulo',
  LOCK_TIMEOUT_MS: 25000,
  SUBMIT_LIMIT_PER_HOUR: 10,   // respostas por CRM, por hora
  MAX_TEXT_LENGTH: 5000
});

/** Abas criadas automaticamente. */
const SHEETS = Object.freeze({
  DASHBOARD: 'Dashboard',
  RESPONSES: 'Respostas',
  SPECIALTIES: 'Especialidades',
  SETTINGS: 'Configurações'
});

/** Seções do formulário (ícones: Google Material Symbols). */
const FORM_SECTIONS = [
  { id: 'medico',  title: 'Dados do médico',     icon: 'stethoscope', description: 'Identificação profissional.' },
  { id: 'periodo', title: 'Período do bloqueio', icon: 'event_busy',  description: 'Quando a agenda deverá ficar indisponível.' },
  { id: 'motivo',  title: 'Motivo',              icon: 'edit_note',   description: 'Não informe dados de pacientes nem detalhes de saúde.' }
];

/**
 * ESQUEMA DO FORMULÁRIO — personalize conforme o questionário oficial da clínica.
 *
 *  id            identificador interno (não altere os ids usados em FIELD_ROLES)
 *  label         texto exibido ao médico
 *  column        nome da coluna na aba "Respostas" (colunas novas são criadas sozinhas)
 *  section       id da seção em FORM_SECTIONS
 *  type          text | email | tel | date | time | select | radio | checkbox | textarea
 *  required      obrigatório
 *  requiredWhen  { field, equals } obrigatório só nessa condição
 *  hideWhen      { field, equals } oculto (e ignorado) nessa condição
 *  options       opções fixas (texto ou { value, label, icon })
 *  optionsSource 'especialidades' (aba Especialidades) ou 'motivos' (aba Configurações)
 *  minLength / maxLength / pattern / patternMessage / placeholder / help / autocomplete
 *  transform     name | crm | phone | email
 *  width         full | half
 *  remember      pode ser lembrado no aparelho do médico (opcional)
 */
const FORM_FIELDS = [
  { id: 'nome', label: 'Nome completo do médico', column: 'Nome do Médico', section: 'medico', type: 'text',
    required: true, minLength: 5, maxLength: 120, transform: 'name', width: 'full', remember: true,
    autocomplete: 'name', placeholder: 'Ex.: Maria Fernanda Souza',
    pattern: "^[A-Za-zÀ-ÖØ-öø-ÿ'.\\- ]+$", patternMessage: 'Use apenas letras, espaços, pontos, hífens ou apóstrofos.' },

  { id: 'crm', label: 'CRM', column: 'CRM', section: 'medico', type: 'text',
    required: true, maxLength: 12, transform: 'crm', width: 'half', remember: true,
    placeholder: 'Ex.: 123456-SP', help: 'Número do CRM com a UF.',
    pattern: '^[0-9]{4,8}(-[A-Z]{2})?$', patternMessage: 'Informe de 4 a 8 dígitos, opcionalmente com a UF. Ex.: 123456-SP' },

  { id: 'especialidade', label: 'Especialidade médica', column: 'Especialidade', section: 'medico', type: 'select',
    required: true, optionsSource: 'especialidades', width: 'half', remember: true },

  { id: 'telefone', label: 'Telefone para contato', column: 'Telefone', section: 'medico', type: 'tel',
    required: true, transform: 'phone', width: 'half', remember: true, autocomplete: 'tel', placeholder: '(11) 91234-5678' },

  { id: 'email', label: 'E-mail', column: 'E-mail', section: 'medico', type: 'email',
    required: true, maxLength: 120, transform: 'email', width: 'half', remember: true, autocomplete: 'email',
    placeholder: 'nome@exemplo.com' },

  { id: 'tipoAtendimento', label: 'Tipo de atendimento', column: 'Tipo de Atendimento', section: 'periodo', type: 'radio',
    required: true, width: 'full',
    options: [
      { value: 'Consulta', icon: 'stethoscope' },
      { value: 'Exame', icon: 'biotech' },
      { value: 'Ambos', icon: 'done_all' }
    ] },

  { id: 'dataInicial', label: 'Data inicial do bloqueio', column: 'Data Inicial', section: 'periodo', type: 'date',
    required: true, width: 'half' },

  { id: 'dataFinal', label: 'Data final do bloqueio', column: 'Data Final', section: 'periodo', type: 'date',
    required: true, width: 'half' },

  { id: 'diaInteiro', label: 'Bloquear o dia inteiro', column: 'Dia Inteiro', section: 'periodo', type: 'checkbox',
    width: 'full', help: 'Marque para bloquear todos os horários das datas informadas.' },

  { id: 'horaInicial', label: 'Horário inicial', column: 'Horário Inicial', section: 'periodo', type: 'time',
    required: true, hideWhen: { field: 'diaInteiro', equals: true }, width: 'half' },

  { id: 'horaFinal', label: 'Horário final', column: 'Horário Final', section: 'periodo', type: 'time',
    required: true, hideWhen: { field: 'diaInteiro', equals: true }, width: 'half' },

  { id: 'previsaoRetorno', label: 'Previsão de retorno', column: 'Previsão de Retorno', section: 'periodo', type: 'date',
    required: false, width: 'half', help: 'Data prevista para retomar os atendimentos (opcional).' },

  { id: 'motivo', label: 'Motivo do bloqueio da agenda', column: 'Motivo', section: 'motivo', type: 'select',
    required: true, optionsSource: 'motivos', width: 'full' },

  { id: 'observacoes', label: 'Observações adicionais', column: 'Observações', section: 'motivo', type: 'textarea',
    required: false, requiredWhen: { field: 'motivo', equals: 'Outro' }, maxLength: 1000, width: 'full',
    placeholder: 'Ex.: remarcar pacientes já agendados para a semana seguinte.',
    help: 'Obrigatório quando o motivo for "Outro". Não inclua dados de pacientes nem informações de saúde.' }
];

/** Papel de cada campo nas regras (datas, duplicidade, dashboard). */
const FIELD_ROLES = Object.freeze({
  name: 'nome', crm: 'crm', specialty: 'especialidade', type: 'tipoAtendimento',
  startDate: 'dataInicial', endDate: 'dataFinal', fullDay: 'diaInteiro',
  startTime: 'horaInicial', endTime: 'horaFinal', returnDate: 'previsaoRetorno',
  reason: 'motivo', notes: 'observacoes'
});

/** Colunas de controle da aba "Respostas". */
const COL = Object.freeze({
  SUBMITTED_AT: 'Data/Hora da Resposta',
  SUBMISSION_ID: 'ID de Envio',
  DEDUP_KEY: 'Chave de Duplicidade'
});
const HIDDEN_COLUMNS = [COL.SUBMISSION_ID, COL.DEDUP_KEY];

const SPECIALTY_HEADERS = ['Especialidade', 'Ativa (SIM/NÃO)'];
const SETTINGS_HEADERS = ['Chave', 'Valor', 'Descrição'];

const DEFAULT_SPECIALTIES = [
  'Anestesiologia', 'Cardiologia', 'Cirurgia Geral', 'Clínica Médica', 'Coloproctologia', 'Dermatologia',
  'Endocrinologia', 'Endoscopia Digestiva', 'Gastroenterologia', 'Geriatria', 'Ginecologia e Obstetrícia',
  'Hepatologia', 'Infectologia', 'Nefrologia', 'Neurologia', 'Nutrologia', 'Oftalmologia', 'Oncologia',
  'Ortopedia e Traumatologia', 'Otorrinolaringologia', 'Pediatria', 'Pneumologia', 'Psiquiatria',
  'Radiologia e Diagnóstico por Imagem', 'Reumatologia', 'Urologia', 'Outra'
];

/** Configurações editáveis na aba "Configurações" (sem mexer no código). */
const DEFAULT_SETTINGS = [
  { key: 'NOME_CLINICA', value: 'Clínica Gastruns', description: 'Nome exibido no topo do formulário e no dashboard.' },
  { key: 'SUBTITULO', value: 'Bloqueio de agenda médica', description: 'Texto exibido abaixo do nome da clínica.' },
  { key: 'LOGO_URL', value: '',
    description: 'URL pública da logomarca. Imagem no Google Drive: compartilhe como "Qualquer pessoa com o link" e use https://drive.google.com/thumbnail?id=ID_DO_ARQUIVO&sz=w400' },
  { key: 'MOTIVOS', value: 'Férias;Congresso ou evento científico;Curso ou capacitação;Compromisso pessoal;Licença ou afastamento;Atividade administrativa ou reunião;Plantão em outra unidade;Outro',
    description: 'Opções do campo "Motivo", separadas por ponto e vírgula. Mantenha "Outro" para exigir detalhamento.' },
  { key: 'ANTECEDENCIA_MINIMA_DIAS', value: '0', description: 'Dias mínimos de antecedência para a data inicial (0 = a partir de hoje).' },
  { key: 'PERIODO_MAXIMO_DIAS', value: '180', description: 'Quantidade máxima de dias em uma única resposta.' },
  { key: 'TELEFONE_CONTATO_SETOR', value: '', description: '(Opcional) Telefone exibido no rodapé para dúvidas.' },
  { key: 'MENSAGEM_RODAPE', value: 'Dúvidas? Entre em contato com o setor de agendamento.', description: 'Texto do rodapé do formulário.' }
];

// =============================================================================
// 2. APLICATIVO WEB
// =============================================================================

function doGet() {
  try {
    ensureStructure_();
    const settings = getSettings_();
    const template = HtmlService.createTemplateFromFile('Index');
    template.bootstrap = safeJson_(buildBootstrap_(settings));
    template.clinicName = settings.NOME_CLINICA;
    return template.evaluate()
      .setTitle('Bloqueio de Agenda · ' + settings.NOME_CLINICA)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  } catch (err) {
    console.error('doGet', err && err.stack ? err.stack : err);
    const message = err instanceof AppError ? err.message : 'Não foi possível carregar o formulário. Tente novamente em instantes.';
    return HtmlService.createHtmlOutput(
      '<div style="font-family:Arial,sans-serif;max-width:560px;margin:60px auto;padding:24px;border:1px solid #dbe3ee;border-radius:12px;color:#1e293b">' +
      '<h2 style="color:#0d47a1;margin-top:0">Formulário indisponível</h2><p>' + escapeHtml_(message) + '</p></div>')
      .setTitle('Formulário indisponível')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
}

/** Inclui os arquivos parciais (somente os permitidos). */
function include(filename) {
  if (['CSS', 'JavaScript'].indexOf(filename) === -1) throw new Error('Arquivo não permitido.');
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function buildBootstrap_(settings) {
  return {
    version: APP.VERSION,
    clinic: {
      name: settings.NOME_CLINICA,
      subtitle: settings.SUBTITULO,
      logoUrl: /^https:\/\//i.test(settings.LOGO_URL) ? settings.LOGO_URL : '',
      footer: settings.MENSAGEM_RODAPE,
      phone: settings.TELEFONE_CONTATO_SETOR
    },
    timezone: tz_(),
    today: todayISO_(),
    serverTime: Date.now(),
    sections: FORM_SECTIONS,
    fields: FORM_FIELDS.map(function (f) {
      const copy = JSON.parse(JSON.stringify(f));
      if (f.type === 'select' || f.type === 'radio') copy.options = resolveOptions_(f, settings);
      return copy;
    }),
    roles: FIELD_ROLES,
    rules: {
      minAdvanceDays: intSetting_(settings.ANTECEDENCIA_MINIMA_DIAS, 0, 0, 365),
      maxRangeDays: intSetting_(settings.PERIODO_MAXIMO_DIAS, 180, 1, 3650)
    }
  };
}

// =============================================================================
// 3. INSTALAÇÃO DA PLANILHA
// =============================================================================

/** Executar UMA VEZ pelo editor do Apps Script (aberto a partir da planilha). */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Abra o editor pela planilha (Extensões > Apps Script) e execute setup() novamente.');
  requireSpreadsheetEditor_(ss);
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  buildStructure_(ss);
  const msg = 'Planilha preparada com sucesso: abas Dashboard, Respostas, Especialidades e Configurações.';
  console.log(msg);
  return msg;
}

/** Garante a estrutura (rápido quando nada mudou). Novos campos viram novas colunas. */
function ensureStructure_() {
  const props = PropertiesService.getScriptProperties();
  const signature = structureSignature_();
  if (props.getProperty('STRUCTURE_SIGNATURE') === signature) return;
  withLock_(function () {
    if (props.getProperty('STRUCTURE_SIGNATURE') === signature) return;
    buildStructure_(getSpreadsheet_());
  });
}

function structureSignature_() {
  return APP.STRUCTURE_VERSION + ':' + sha256Hex_(responseHeaders_().join('|')).slice(0, 16);
}

function responseHeaders_() {
  return [COL.SUBMITTED_AT]
    .concat(FORM_FIELDS.map(function (f) { return f.column; }))
    .concat([COL.SUBMISSION_ID, COL.DEDUP_KEY]);
}

function buildStructure_(ss) {
  try { ss.setSpreadsheetTimeZone(tz_()); } catch (e) { console.warn('Fuso horário: ' + e); }

  // Respostas (aviso antes de editar manualmente; colunas técnicas ocultas)
  const resp = ensureSheetWithHeaders_(ss, SHEETS.RESPONSES, responseHeaders_());
  const map = headerMap_(resp).map;
  HIDDEN_COLUMNS.forEach(function (h) { if (map[h] !== undefined) resp.hideColumns(map[h] + 1); });
  protectSheet_(resp, true);

  // Especialidades
  const spec = ensureSheetWithHeaders_(ss, SHEETS.SPECIALTIES, SPECIALTY_HEADERS);
  if (spec.getLastRow() < 2) {
    spec.getRange(2, 1, DEFAULT_SPECIALTIES.length, 2)
      .setValues(DEFAULT_SPECIALTIES.map(function (s) { return [s, 'SIM']; }));
  }

  // Configurações (só acrescenta chaves que faltam; nunca sobrescreve valores)
  const set = ensureSheetWithHeaders_(ss, SHEETS.SETTINGS, SETTINGS_HEADERS);
  const existing = {};
  if (set.getLastRow() > 1) {
    set.getRange(2, 1, set.getLastRow() - 1, 1).getDisplayValues()
      .forEach(function (r) { existing[String(r[0]).trim()] = true; });
  }
  const missing = DEFAULT_SETTINGS.filter(function (s) { return !existing[s.key]; })
    .map(function (s) { return [s.key, s.value, s.description]; });
  if (missing.length) set.getRange(set.getLastRow() + 1, 1, missing.length, 3).setNumberFormat('@').setValues(missing);
  set.setColumnWidth(1, 240).setColumnWidth(2, 320).setColumnWidth(3, 560);
  set.getRange(1, 3, Math.max(set.getLastRow(), 1), 1).setWrap(true);

  // Dashboard (primeira aba)
  ensureDashboardSheet_(ss);

  // Remove a aba padrão vazia
  ['Página1', 'Sheet1', 'Planilha1'].forEach(function (name) {
    const sh = ss.getSheetByName(name);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });

  PropertiesService.getScriptProperties().setProperty('STRUCTURE_SIGNATURE', structureSignature_());
  refreshDashboardSafe_();
}

function ensureSheetWithHeaders_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  const lastCol = sheet.getLastColumn();
  const current = lastCol ? sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); }) : [];
  const toAdd = headers.filter(function (h) { return current.indexOf(h) === -1; });
  if (toAdd.length) {
    const startCol = current.filter(String).length ? lastCol + 1 : 1;
    const needed = startCol + toAdd.length - 1;
    if (sheet.getMaxColumns() < needed) sheet.insertColumnsAfter(sheet.getMaxColumns(), needed - sheet.getMaxColumns());
    sheet.getRange(1, startCol, 1, toAdd.length).setValues([toAdd]);
  }
  sheet.getRange(1, 1, 1, sheet.getLastColumn())
    .setFontWeight('bold').setFontColor('#ffffff').setBackground('#0d47a1')
    .setVerticalAlignment('middle').setWrap(true);
  sheet.setFrozenRows(1);
  sheet.setRowHeight(1, 36);
  return sheet;
}

/** warningOnly=true: editores recebem um aviso antes de editar. false: só o proprietário edita. */
function protectSheet_(sheet, warningOnly) {
  try {
    const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    const p = protections.length ? protections[0] : sheet.protect();
    p.setDescription(warningOnly
      ? 'Respostas recebidas pelo formulário. Edite com cuidado.'
      : 'Aba gerada automaticamente pelo sistema.');
    if (warningOnly) { p.setWarningOnly(true); return; }
    p.setWarningOnly(false);
    const me = Session.getEffectiveUser();
    p.addEditor(me);
    const others = p.getEditors().filter(function (u) { return u.getEmail() !== me.getEmail(); });
    if (others.length) p.removeEditors(others);
    if (p.canDomainEdit()) p.setDomainEdit(false);
  } catch (e) {
    console.warn('Não foi possível proteger a aba ' + sheet.getName() + ': ' + e);
  }
}

/** Menu exibido ao abrir a planilha. */
function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('🩺 Gastruns')
      .addItem('Atualizar dashboard', 'menuRefreshDashboard')
      .addItem('Exibir link do formulário', 'menuShowLink')
      .addSeparator()
      .addItem('Instalar / reparar planilha', 'menuSetup')
      .addToUi();
  } catch (e) { /* fora da planilha: ignora */ }
}

function menuSetup() {
  const ui = SpreadsheetApp.getUi();
  try { ui.alert('Gastruns', setup(), ui.ButtonSet.OK); } catch (e) { ui.alert('Erro', String(e.message || e), ui.ButtonSet.OK); }
}

function menuRefreshDashboard() {
  requireSpreadsheetEditor_();
  renderDashboardSheet_(computeDashboard_(readAllResponses_()));
  const ss = getSpreadsheet_();
  ss.setActiveSheet(ss.getSheetByName(SHEETS.DASHBOARD));
  ss.toast('Dashboard atualizado.', 'Gastruns', 4);
}

function menuShowLink() {
  requireSpreadsheetEditor_();
  const ui = SpreadsheetApp.getUi();
  let url = '';
  try { url = ScriptApp.getService().getUrl() || ''; } catch (e) { url = ''; }
  if (!url) {
    ui.alert('Formulário ainda não publicado', 'No editor do Apps Script: Implantar > Nova implantação > Aplicativo da Web.', ui.ButtonSet.OK);
    return;
  }
  const html = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">' +
    '<p><b>Link do formulário para os médicos:</b><br><a href="' + escapeHtml_(url) + '" target="_blank">' + escapeHtml_(url) + '</a></p></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(560).setHeight(160), 'Link do formulário');
}

// =============================================================================
// 4. LEITURA E ESCRITA NA PLANILHA
// =============================================================================

let SS_MEMO_ = null;

function getSpreadsheet_() {
  if (SS_MEMO_) return SS_MEMO_;
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return (SS_MEMO_ = SpreadsheetApp.openById(id));
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new AppError('SETUP', 'O sistema ainda não foi instalado. Execute a função setup() no editor do Apps Script.');
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', active.getId());
  return (SS_MEMO_ = active);
}

function getSheet_(name) {
  const sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) throw new AppError('SETUP', 'A aba "' + name + '" não foi encontrada. Use o menu "Instalar / reparar planilha".');
  return sheet;
}

function headerMap_(sheet) {
  const lastCol = sheet.getLastColumn();
  const headers = lastCol ? sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0] : [];
  const map = {};
  headers.forEach(function (h, i) { const k = String(h).trim(); if (k && map[k] === undefined) map[k] = i; });
  return { headers: headers, map: map };
}

function readTable_(sheet) {
  const hm = headerMap_(sheet);
  const lastRow = sheet.getLastRow();
  const rows = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, hm.headers.length).getDisplayValues() : [];
  return { headers: hm.headers, map: hm.map, rows: rows };
}

function cell_(row, map, header) {
  const i = map[header];
  return i === undefined ? '' : String(row[i] == null ? '' : row[i]);
}

/** Todas as respostas, como texto exibido, das mais recentes para as mais antigas. */
function readAllResponses_() {
  const table = readTable_(getSheet_(SHEETS.RESPONSES));
  return table.rows
    .filter(function (r) { return cell_(r, table.map, COL.SUBMITTED_AT); })
    .map(function (r) {
      const values = {};
      FORM_FIELDS.forEach(function (f) { values[f.id] = stripApostrophe_(cell_(r, table.map, f.column)); });
      return { submittedAt: cell_(r, table.map, COL.SUBMITTED_AT), values: values };
    })
    .reverse();
}

function columnFormat_(header) {
  if (header === COL.SUBMITTED_AT) return 'dd/MM/yyyy HH:mm:ss';
  const field = FORM_FIELDS.filter(function (f) { return f.column === header; })[0];
  return field && field.type === 'date' ? 'dd/MM/yyyy' : '@';
}

function getActiveSpecialties_() {
  try {
    const sheet = getSheet_(SHEETS.SPECIALTIES);
    if (sheet.getLastRow() < 2) return DEFAULT_SPECIALTIES.slice();
    const list = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues()
      .filter(function (r) { return String(r[0]).trim() && !/^(n[aã]o|n|false|0|inativa?)$/i.test(String(r[1]).trim()); })
      .map(function (r) { return String(r[0]).trim(); });
    return list.length ? uniq_(list) : DEFAULT_SPECIALTIES.slice();
  } catch (e) {
    return DEFAULT_SPECIALTIES.slice();
  }
}

// =============================================================================
// 5. CONFIGURAÇÕES
// =============================================================================

let SETTINGS_MEMO_ = null;

function getSettings_() {
  if (SETTINGS_MEMO_) return SETTINGS_MEMO_;
  const result = {};
  DEFAULT_SETTINGS.forEach(function (s) { result[s.key] = s.value; });
  try {
    const sheet = getSpreadsheet_().getSheetByName(SHEETS.SETTINGS);
    if (sheet && sheet.getLastRow() > 1) {
      sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) {
        const key = String(r[0]).trim();
        if (key) result[key] = String(r[1]).trim();
      });
    }
  } catch (e) {
    console.warn('Configurações indisponíveis, usando padrões: ' + e);
  }
  if (!result.NOME_CLINICA) result.NOME_CLINICA = 'Clínica Gastruns';
  return (SETTINGS_MEMO_ = result);
}

function settingList_(v) {
  return uniq_(String(v || '').split(/[;\n]/).map(function (s) { return s.trim(); }).filter(String));
}

function intSetting_(v, def, min, max) {
  const n = parseInt(String(v), 10);
  return isNaN(n) ? def : Math.min(max, Math.max(min, n));
}

function resolveOptions_(field, settings) {
  let opts = field.options || [];
  if (field.optionsSource === 'especialidades') opts = getActiveSpecialties_();
  if (field.optionsSource === 'motivos') opts = settingList_(settings.MOTIVOS);
  return opts.map(function (o) {
    return typeof o === 'string' ? { value: o, label: o } : { value: o.value, label: o.label || o.value, icon: o.icon || '' };
  });
}

// =============================================================================
// 6. VALIDAÇÃO DOS DADOS (SERVIDOR)
// =============================================================================

function getField_(id) { return FORM_FIELDS.filter(function (f) { return f.id === id; })[0] || null; }

function conditionMet_(cond, values) {
  if (!cond) return false;
  const v = values[cond.field];
  return Array.isArray(cond.equals) ? cond.equals.indexOf(v) !== -1 : v === cond.equals;
}

function isFieldHidden_(field, values) { return conditionMet_(field.hideWhen, values); }

function isFieldRequired_(field, values) {
  if (isFieldHidden_(field, values)) return false;
  return field.required === true || conditionMet_(field.requiredWhen, values);
}

function normalizeFieldValue_(field, raw) {
  if (field.type === 'checkbox') return raw === true || raw === 'true' || raw === 'on' || raw === 'Sim';
  let s = raw == null ? '' : String(raw);
  if (s.length > APP.MAX_TEXT_LENGTH) s = s.slice(0, APP.MAX_TEXT_LENGTH);
  s = field.type === 'textarea'
    ? s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n')
    : s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  s = s.trim();
  switch (field.transform) {
    case 'crm': s = s.toUpperCase().replace(/\s+/g, '').replace(/[\/.]/g, '-').replace(/^CRM-?/, ''); break;
    case 'email': s = s.toLowerCase(); break;
    case 'phone': s = formatPhone_(s); break;
  }
  return s;
}

/** Valida e normaliza. Lança AppError VALIDATION com a mensagem de cada campo. */
function validateResponse_(raw, settings) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError('VALIDATION', 'Dados do formulário ausentes.');
  const values = {};
  const errors = {};
  FORM_FIELDS.forEach(function (f) { values[f.id] = normalizeFieldValue_(f, raw[f.id]); });
  FORM_FIELDS.forEach(function (f) { if (isFieldHidden_(f, values)) values[f.id] = f.type === 'checkbox' ? false : ''; });
  FORM_FIELDS.forEach(function (f) { const msg = validateField_(f, values, settings); if (msg) errors[f.id] = msg; });
  if (!Object.keys(errors).length) {
    const rules = validateBusinessRules_(values, settings);
    Object.keys(rules).forEach(function (k) { errors[k] = rules[k]; });
  }
  if (Object.keys(errors).length) throw new AppError('VALIDATION', 'Verifique os campos destacados e tente novamente.', { fields: errors });
  return values;
}

function validateField_(f, values, settings) {
  const v = values[f.id];
  const required = isFieldRequired_(f, values);
  if (f.type === 'checkbox') return required && !v ? 'Marque esta opção para continuar.' : null;
  if (!v) return required ? 'Campo obrigatório.' : null;
  if (f.minLength && v.length < f.minLength) return 'Informe ao menos ' + f.minLength + ' caracteres.';
  if (f.maxLength && v.length > f.maxLength) return 'Máximo de ' + f.maxLength + ' caracteres.';
  switch (f.type) {
    case 'email': if (!isValidEmail_(v)) return 'Informe um e-mail válido.'; break;
    case 'tel': {
      const d = v.replace(/\D/g, '');
      if (d.length < 10 || d.length > 11) return 'Informe o telefone com DDD. Ex.: (11) 91234-5678';
      break;
    }
    case 'date': if (!isValidISODate_(v)) return 'Data inválida.'; break;
    case 'time': if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return 'Horário inválido.'; break;
    case 'select':
    case 'radio': {
      const allowed = resolveOptions_(f, settings).map(function (o) { return o.value; });
      if (allowed.indexOf(v) === -1) return 'Selecione uma opção válida.';
      break;
    }
  }
  if (f.pattern && !new RegExp(f.pattern).test(v)) return f.patternMessage || 'Formato inválido.';
  return null;
}

function validateBusinessRules_(values, settings) {
  const R = FIELD_ROLES;
  const errors = {};
  const today = todayISO_();
  const start = values[R.startDate];
  const end = values[R.endDate];
  if (start && end) {
    const minAdvance = intSetting_(settings.ANTECEDENCIA_MINIMA_DIAS, 0, 0, 365);
    const minStart = addDaysISO_(today, minAdvance);
    if (start < minStart) {
      errors[R.startDate] = minAdvance
        ? 'É necessária antecedência mínima de ' + minAdvance + ' dia(s): use a partir de ' + isoToBR_(minStart) + '.'
        : 'A data inicial não pode estar no passado.';
    }
    if (end < start) errors[R.endDate] = 'A data final não pode ser anterior à data inicial.';
    const maxDays = intSetting_(settings.PERIODO_MAXIMO_DIAS, 180, 1, 3650);
    if (end >= start && diffDaysISO_(start, end) + 1 > maxDays) errors[R.endDate] = 'O período máximo por resposta é de ' + maxDays + ' dias.';
  }
  if (getField_(R.fullDay) && !values[R.fullDay]) {
    const st = values[R.startTime];
    const et = values[R.endTime];
    if (st && et && et <= st) errors[R.endTime] = 'O horário final deve ser posterior ao horário inicial.';
    if (start === today && et && !errors[R.endTime] && et <= Utilities.formatDate(new Date(), tz_(), 'HH:mm')) {
      errors[R.endTime] = 'Este horário de hoje já passou.';
    }
  }
  const ret = values[R.returnDate];
  if (ret && end && ret < end) errors[R.returnDate] = 'A previsão de retorno não pode ser anterior à data final do bloqueio.';
  return errors;
}

function storeValue_(field, v) {
  if (field.type === 'checkbox') return v ? 'Sim' : 'Não';
  if (field.type === 'date') return v ? isoToDate_(v) : '';
  return sanitizeCell_(v);
}

/** Identifica respostas com o mesmo conteúdo essencial (evita duplicidade). */
function dedupKey_(values) {
  const R = FIELD_ROLES;
  return sha256Hex_([R.crm, R.type, R.startDate, R.endDate, R.fullDay, R.startTime, R.endTime]
    .map(function (id) { return String(values[id] == null ? '' : values[id]).toLowerCase(); }).join('|')).slice(0, 40);
}

// =============================================================================
// 7. RECEBIMENTO DAS RESPOSTAS (chamado pelo formulário)
// =============================================================================

/**
 * payload = { submissionId, data: {...}, website: '' }
 * Retorno: { ok: true, data: { submittedAt, alreadyRegistered } } ou { ok: false, error }
 */
function submitResponse(payload) {
  return respond_(function () { return submitResponse_(payload); });
}

function submitResponse_(payload) {
  if (!payload || typeof payload !== 'object') throw new AppError('BAD_REQUEST', 'Requisição inválida.');
  if (payload.website) throw new AppError('BAD_REQUEST', 'Não foi possível processar a resposta.'); // armadilha anti-robô
  const submissionId = String(payload.submissionId || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(submissionId)) throw new AppError('BAD_REQUEST', 'Recarregue a página e tente novamente.');

  const settings = getSettings_();
  const values = validateResponse_(payload.data, settings);
  enforceRateLimit_('submit:' + values[FIELD_ROLES.crm], APP.SUBMIT_LIMIT_PER_HOUR, 3600,
    'Muitas respostas enviadas para este CRM. Aguarde alguns minutos.');

  const result = withLock_(function () { return saveResponse_(values, submissionId); });
  if (!result.alreadyRegistered) refreshDashboardSafe_();
  return result;
}

/** Grava a resposta sem duplicidade. Executado sob bloqueio. */
function saveResponse_(values, submissionId) {
  const sheet = getSheet_(SHEETS.RESPONSES);
  const table = readTable_(sheet);
  const m = table.map;
  const key = dedupKey_(values);

  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    // Mesmo envio repetido (duplo clique, conexão instável): não grava de novo.
    if (cell_(row, m, COL.SUBMISSION_ID) === submissionId) {
      return { submittedAt: cell_(row, m, COL.SUBMITTED_AT), alreadyRegistered: true };
    }
    // Mesmo conteúdo já enviado antes.
    if (cell_(row, m, COL.DEDUP_KEY) === key) {
      throw new AppError('DUPLICATE', 'Você já enviou uma resposta com estes mesmos dados em ' +
        cell_(row, m, COL.SUBMITTED_AT).slice(0, 16) + '. Não é necessário enviar novamente.');
    }
  }

  const now = new Date();
  const rowValues = table.headers.map(function () { return ''; });
  const formats = table.headers.map(function (h) { return columnFormat_(String(h).trim()); });
  const put = function (header, value) { if (m[header] !== undefined) rowValues[m[header]] = value; };
  put(COL.SUBMITTED_AT, now);
  FORM_FIELDS.forEach(function (f) { put(f.column, storeValue_(f, values[f.id])); });
  put(COL.SUBMISSION_ID, submissionId);
  put(COL.DEDUP_KEY, key);

  const range = sheet.getRange(Math.max(sheet.getLastRow(), 1) + 1, 1, 1, rowValues.length);
  range.setNumberFormats([formats]);
  range.setValues([rowValues]);
  SpreadsheetApp.flush();
  return { submittedAt: Utilities.formatDate(now, tz_(), 'dd/MM/yyyy HH:mm'), alreadyRegistered: false };
}

// =============================================================================
// 8. DASHBOARD (aba "Dashboard")
// =============================================================================
// Atualizado automaticamente a cada nova resposta. Também pelo menu
// "🩺 Gastruns > Atualizar dashboard" (útil após editar a aba Respostas).

const DASH = Object.freeze({
  CHART_COLOR: '#257de0',
  CHART_W: 600,
  CHART_H: 310,
  KPI_ROW: 4,          // linhas 4 (rótulo) e 5 (valor)
  CHART_ROW: 7,        // gráficos nas linhas 7 e 23
  CHART_ROW_STEP: 16,
  UPCOMING_ROW: 40,    // até 15 próximos bloqueios
  DOCTORS_ROW: 59,     // até 10 médicos
  DATA_ROW: 73,        // dados que alimentam os gráficos
  LAST_COL: 13         // colunas B..M
});

const DASH_KPIS = [
  { key: 'total', label: 'Total de respostas' },
  { key: 'doctors', label: 'Médicos que responderam' },
  { key: 'upcoming30', label: 'Bloqueios nos próximos 30 dias' },
  { key: 'blockedDays', label: 'Dias de agenda bloqueados' }
];

const DASH_CHARTS = [
  { key: 'byMonth', title: 'Respostas por mês (últimos 12 meses)', header: ['Mês', 'Respostas'], type: 'COLUMN' },
  { key: 'bySpecialty', title: 'Respostas por especialidade', header: ['Especialidade', 'Respostas'], type: 'BAR' },
  { key: 'byReason', title: 'Motivos de bloqueio', header: ['Motivo', 'Respostas'], type: 'BAR' },
  { key: 'byType', title: 'Tipo de atendimento', header: ['Tipo', 'Respostas'], type: 'BAR' }
];

const MONTHS_PT_ = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Calcula os indicadores a partir das respostas (mais recentes primeiro). */
function computeDashboard_(responses) {
  const R = FIELD_ROLES;
  const today = todayISO_();
  const in30 = addDaysISO_(today, 30);
  const spec = {}, reason = {}, type = {}, doctors = {}, months = {};
  const inc = function (map, key) { map[key] = (map[key] || 0) + 1; };

  const ym = today.split('-').map(Number);
  const monthKeys = [];
  for (let i = 11; i >= 0; i--) {
    const key = new Date(Date.UTC(ym[0], ym[1] - 1 - i, 1)).toISOString().slice(0, 7);
    monthKeys.push(key);
    months[key] = 0;
  }

  let blockedDays = 0, upcoming30 = 0;
  const upcoming = [];
  responses.forEach(function (r) {
    const v = r.values;
    inc(spec, v[R.specialty] || 'Não informada');
    inc(reason, v[R.reason] || 'Não informado');
    if (v[R.type]) inc(type, v[R.type]);
    const mk = brToISO_(String(r.submittedAt).slice(0, 10)).slice(0, 7);
    if (Object.prototype.hasOwnProperty.call(months, mk)) months[mk]++;

    const s = brToISO_(v[R.startDate]);
    const e = brToISO_(v[R.endDate]) || s;
    const days = s && e && e >= s ? diffDaysISO_(s, e) + 1 : 0;
    blockedDays += days;
    if (s && e >= today) {
      if (s <= in30) upcoming30++;
      upcoming.push({
        start: s, name: v[R.name] || '', specialty: v[R.specialty] || '',
        period: s === e ? isoToBR_(s) : isoToBR_(s) + ' a ' + isoToBR_(e),
        hours: v[R.fullDay] === 'Sim' ? 'Dia inteiro' : (v[R.startTime] ? v[R.startTime] + '–' + v[R.endTime] : ''),
        type: v[R.type] || '', reason: v[R.reason] || ''
      });
    }
    const crm = v[R.crm];
    if (crm) {
      const d = doctors[crm] || (doctors[crm] = { name: v[R.name] || '', crm: crm, specialty: v[R.specialty] || '', total: 0, days: 0 });
      d.total++;
      d.days += days;
    }
  });

  const typeField = getField_(R.type);
  const typeOrder = typeField && typeField.options
    ? typeField.options.map(function (o) { return typeof o === 'string' ? o : o.value; }) : Object.keys(type);

  return {
    generatedAt: Utilities.formatDate(new Date(), tz_(), 'dd/MM/yyyy HH:mm'),
    kpis: { total: responses.length, doctors: Object.keys(doctors).length, upcoming30: upcoming30, blockedDays: blockedDays },
    byMonth: monthKeys.map(function (k) { return { label: MONTHS_PT_[+k.slice(5, 7) - 1] + '/' + k.slice(2, 4), value: months[k] }; }),
    bySpecialty: rankedList_(spec, 8, 'Outras'),
    byReason: rankedList_(reason, 8, 'Outros'),
    byType: typeOrder.filter(function (t) { return type[t]; }).map(function (t) { return { label: t, value: type[t] }; }),
    topDoctors: Object.keys(doctors).map(function (k) { return doctors[k]; })
      .sort(function (a, b) { return b.total - a.total || b.days - a.days || a.name.localeCompare(b.name); })
      .slice(0, 10),
    upcoming: upcoming.sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : a.name.localeCompare(b.name); }).slice(0, 15)
  };
}

/** Maior primeiro; o excedente é agrupado em "Outras/Outros". */
function rankedList_(map, limit, otherLabel) {
  const list = Object.keys(map).map(function (k) { return { label: k, value: map[k] }; })
    .sort(function (a, b) { return b.value - a.value || a.label.localeCompare(b.label); });
  if (list.length <= limit) return list;
  const rest = list.slice(limit - 1).reduce(function (sum, x) { return sum + x.value; }, 0);
  return list.slice(0, limit - 1).concat([{ label: otherLabel, value: rest }]);
}

/** Atualiza o dashboard sem nunca impedir o registro da resposta. */
function refreshDashboardSafe_() {
  try {
    renderDashboardSheet_(computeDashboard_(readAllResponses_()));
  } catch (e) {
    console.warn('Dashboard não atualizado: ' + (e && e.stack ? e.stack : e));
  }
}

function ensureDashboardSheet_(ss) {
  let sheet = ss.getSheetByName(SHEETS.DASHBOARD);
  if (!sheet) {
    sheet = ss.insertSheet(SHEETS.DASHBOARD);
    ss.setActiveSheet(sheet);
    ss.moveActiveSheet(1);
  }
  if (sheet.getMaxColumns() < DASH.LAST_COL + 1) sheet.insertColumnsAfter(sheet.getMaxColumns(), DASH.LAST_COL + 1 - sheet.getMaxColumns());
  const needRows = DASH.DATA_ROW + 20;
  if (sheet.getMaxRows() < needRows) sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());
  sheet.setHiddenGridlines(true);
  sheet.setColumnWidth(1, 24);
  for (let c = 2; c <= DASH.LAST_COL; c++) sheet.setColumnWidth(c, 100);
  protectSheet_(sheet, false);
  return sheet;
}

function renderDashboardSheet_(dash) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(SHEETS.DASHBOARD) || ensureDashboardSheet_(ss);
  const settings = getSettings_();
  const W = DASH.LAST_COL - 1;
  const ink = '#191919', muted = '#666666', line = '#dbe3ee', tile = '#f2f7fd', brand = '#0d47a1';

  // Título
  sheet.getRange(1, 2, 2, W).clearContent();
  sheet.getRange(1, 2).setValue('Dashboard · ' + settings.NOME_CLINICA + ' · Bloqueios de agenda')
    .setFontSize(18).setFontWeight('bold').setFontColor(brand);
  sheet.getRange(2, 2).setValue('Atualizado automaticamente em ' + dash.generatedAt +
    '. Esta aba é gerada pelo sistema a partir da aba "Respostas": não edite manualmente.')
    .setFontColor(muted).setFontSize(10);
  sheet.setRowHeight(1, 34);

  // Indicadores (4 blocos de 3 colunas)
  DASH_KPIS.forEach(function (k, i) {
    const row = DASH.KPI_ROW;
    const col = 2 + i * 3;
    const labelR = sheet.getRange(row, col, 1, 3);
    const valueR = sheet.getRange(row + 1, col, 1, 3);
    labelR.merge();
    valueR.merge();
    sheet.getRange(row, col).setValue(k.label);
    sheet.getRange(row + 1, col).setNumberFormat('0').setValue(dash.kpis[k.key]);
    labelR.setFontColor(muted).setFontSize(10).setBackground(tile).setVerticalAlignment('bottom').setHorizontalAlignment('left');
    valueR.setFontColor(ink).setFontSize(22).setFontWeight('bold').setBackground(tile).setVerticalAlignment('middle').setHorizontalAlignment('left');
    sheet.getRange(row, col, 2, 3).setBorder(true, true, true, true, false, false, line, SpreadsheetApp.BorderStyle.SOLID);
  });
  sheet.setRowHeight(DASH.KPI_ROW, 24);
  sheet.setRowHeight(DASH.KPI_ROW + 1, 42);

  // Tabelas (área limpa e reescrita a cada atualização)
  sheet.getRange(DASH.UPCOMING_ROW, 2, sheet.getMaxRows() - DASH.UPCOMING_ROW + 1, W).clear();
  const writeTable = function (row, title, header, rows, emptyText) {
    sheet.getRange(row, 2).setValue(title).setFontSize(13).setFontWeight('bold').setFontColor(brand);
    sheet.getRange(row + 1, 2, 1, header.length).setValues([header]).setFontWeight('bold').setFontColor('#ffffff').setBackground(brand);
    if (!rows.length) { sheet.getRange(row + 2, 2).setValue(emptyText).setFontColor(muted); return; }
    const body = sheet.getRange(row + 2, 2, rows.length, header.length);
    body.setNumberFormat('@');
    body.setValues(rows.map(function (r) { return r.map(function (x) { return typeof x === 'number' ? String(x) : sanitizeCell_(String(x == null ? '' : x)); }); }));
    body.setFontColor(ink).setBorder(true, true, true, true, false, true, line, SpreadsheetApp.BorderStyle.SOLID);
  };
  // Colunas vazias ('') dão espaço para textos longos ocuparem a célula ao lado.
  writeTable(DASH.UPCOMING_ROW, 'Próximos bloqueios',
    ['Médico', '', 'Especialidade', '', 'Período', '', 'Horário', 'Tipo', 'Motivo', '', ''],
    dash.upcoming.map(function (u) { return [u.name, '', u.specialty, '', u.period, '', u.hours, u.type, u.reason, '', '']; }),
    'Nenhum bloqueio futuro.');
  writeTable(DASH.DOCTORS_ROW, 'Médicos com mais respostas',
    ['Médico', '', '', 'CRM', 'Especialidade', '', '', 'Respostas', 'Dias bloqueados'],
    dash.topDoctors.map(function (d) { return [d.name, '', '', d.crm, d.specialty, '', '', d.total, d.days]; }),
    'Nenhuma resposta recebida ainda.');

  // Dados dos gráficos (também servem como tabela de leitura)
  sheet.getRange(DASH.DATA_ROW, 2).setValue('Dados dos gráficos').setFontSize(13).setFontWeight('bold').setFontColor(brand);
  DASH_CHARTS.forEach(function (spec, idx) {
    const items = dash[spec.key].length ? dash[spec.key] : [{ label: 'Sem dados', value: 0 }];
    const row = DASH.DATA_ROW + 2;
    const col = 2 + idx * 3;
    const range = sheet.getRange(row, col, items.length + 1, 2);
    range.setValues([spec.header].concat(items.map(function (it) { return [sanitizeCell_(String(it.label)), it.value]; })));
    sheet.getRange(row, col, 1, 2).setFontWeight('bold').setFontColor('#ffffff').setBackground(brand);
    sheet.getRange(row + 1, col, items.length, 1).setNumberFormat('@');
    sheet.getRange(row + 1, col + 1, items.length, 1).setNumberFormat('0');
    range.setBorder(true, true, true, true, false, true, line, SpreadsheetApp.BorderStyle.SOLID);
    ensureDashboardChart_(sheet, spec, idx, range);
  });
  SpreadsheetApp.flush();
}

/** Cria cada gráfico uma única vez; depois só ajusta o intervalo quando o tamanho muda. */
function ensureDashboardChart_(sheet, spec, idx, range) {
  const existing = sheet.getCharts().filter(function (c) { return c.getOptions().get('title') === spec.title; })[0];
  if (existing) {
    const cur = existing.getRanges()[0];
    if (cur && cur.getA1Notation() === range.getA1Notation()) return;
    sheet.updateChart(existing.modify().clearRanges().addRange(range).build());
    return;
  }
  const axisText = { color: '#666666', fontSize: 10 };
  const valueAxis = { minValue: 0, format: '0', gridlines: { color: '#e6e6e6' }, baselineColor: '#bdbdbd', textStyle: axisText };
  const catAxis = { textStyle: axisText, gridlines: { color: 'transparent' } };
  const isBar = spec.type === 'BAR';
  sheet.insertChart(sheet.newChart()
    .setChartType(isBar ? Charts.ChartType.BAR : Charts.ChartType.COLUMN)
    .addRange(range)
    .setNumHeaders(1)
    .setPosition(DASH.CHART_ROW + Math.floor(idx / 2) * DASH.CHART_ROW_STEP, idx % 2 === 0 ? 2 : 8, 0, 0)
    .setOption('title', spec.title)
    .setOption('titleTextStyle', { color: '#191919', fontSize: 13, bold: true })
    .setOption('width', DASH.CHART_W)
    .setOption('height', DASH.CHART_H)
    .setOption('legend', { position: 'none' })
    .setOption('colors', [DASH.CHART_COLOR])
    .setOption('backgroundColor', '#ffffff')
    .setOption('bar', { groupWidth: '62%' })
    .setOption('hAxis', isBar ? valueAxis : catAxis)
    .setOption('vAxis', isBar ? catAxis : valueAxis)
    .setOption('series', { 0: { dataLabel: 'value' } })
    .build());
}

// =============================================================================
// 9. UTILITÁRIOS
// =============================================================================

class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details || null;
  }
}

/** Envelope das respostas ao navegador: { ok, data } ou { ok:false, error }. */
function respond_(fn) {
  try {
    return { ok: true, data: fn() };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: { code: err.code, message: err.message, details: err.details } };
    console.error(err && err.stack ? err.stack : err);
    return { ok: false, error: { code: 'INTERNAL', message: 'Ocorreu um erro inesperado. Tente novamente em instantes.' } };
  }
}

/** Bloqueio global: evita gravações simultâneas e duplicidade. */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(APP.LOCK_TIMEOUT_MS)) throw new AppError('BUSY', 'O sistema está ocupado. Tente novamente em alguns segundos.');
  try { return fn(); } finally { lock.releaseLock(); }
}

function enforceRateLimit_(key, max, seconds, message) {
  const cache = CacheService.getScriptCache();
  const k = 'rl:' + sha256Hex_(key).slice(0, 40);
  const count = Number(cache.get(k) || 0);
  if (count >= max) throw new AppError('RATE_LIMIT', message);
  cache.put(k, String(count + 1), seconds);
}

/** Permite apenas o proprietário ou editores da planilha (funções do menu/instalação). */
function requireSpreadsheetEditor_(ss) {
  const active = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  if (!active) throw new AppError('FORBIDDEN', 'Operação permitida somente pela planilha, para editores autorizados.');
  if (active === String(Session.getEffectiveUser().getEmail() || '').toLowerCase()) return active;
  const editors = (ss || getSpreadsheet_()).getEditors().map(function (u) { return String(u.getEmail()).toLowerCase(); });
  if (editors.indexOf(active) === -1) throw new AppError('FORBIDDEN', 'Você não tem permissão para esta operação.');
  return active;
}

/** Fuso horário fixo da clínica (não depende da configuração do projeto). */
function tz_() { return APP.DEFAULT_TIMEZONE; }

function todayISO_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }

function isValidISODate_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 2000 && +m[1] <= 2100;
}

/** Data ISO -> Date ao meio-dia (evita deslocamento de fuso). */
function isoToDate_(iso) {
  const p = iso.split('-');
  return new Date(+p[0], +p[1] - 1, +p[2], 12, 0, 0);
}

function isoToBR_(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || '');
}

function brToISO_(br) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(String(br || ''));
  return m ? m[3] + '-' + m[2] + '-' + m[1] : '';
}

function addDaysISO_(iso, days) {
  const p = iso.split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + days)).toISOString().slice(0, 10);
}

function diffDaysISO_(a, b) {
  const pa = a.split('-'), pb = b.split('-');
  return Math.round((Date.UTC(+pb[0], +pb[1] - 1, +pb[2]) - Date.UTC(+pa[0], +pa[1] - 1, +pa[2])) / 86400000);
}

function formatPhone_(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.length > 11 && d.indexOf('55') === 0) d = d.slice(2);
  if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
  if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
  return d;
}

function isValidEmail_(s) {
  return /^[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(String(s || '').trim());
}

function sha256Hex_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/** Impede que textos sejam interpretados como fórmulas na planilha. */
function sanitizeCell_(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function stripApostrophe_(v) {
  const s = String(v == null ? '' : v);
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
}

function escapeHtml_(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** JSON seguro para inserir dentro de <script>. */
function safeJson_(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function uniq_(arr) {
  const seen = {};
  return arr.filter(function (x) { if (seen[x]) return false; seen[x] = true; return true; });
}
