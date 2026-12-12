#!/usr/bin/env node
'use strict';

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const mysql = require('mysql2/promise');
const { mapearFila } = require('./sync');

const ROOT = __dirname;
const CONFIG_FILE = path.join(ROOT, 'config.json');
const STATE_FILE = path.join(ROOT, 'sales-history-state.json');
const LOG_DIR = path.join(ROOT, 'logs');
const JULY_START = '2026-07-01';
const JULY_END = '2026-07-19';
const DETAIL_START = '2026-01-01';
const RETRY_SECONDS = 60;
const PAUSE_SECONDS = 3;
const HTTP_TIMEOUT_MS = 120000;

function isIsoDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
}

function addDays(value, days) {
  if (!isIsoDate(value)) throw new Error(`Fecha invalida: ${value}`);
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function todayLocal() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildStages(firstDate, today) {
  if (!isIsoDate(firstDate) || !isIsoDate(today)) throw new Error('Rango historico invalido.');
  const historyEnd = addDays(today, -15);
  const stages = [];
  const julyStart = firstDate > JULY_START ? firstDate : JULY_START;
  if (julyStart <= JULY_END && julyStart <= historyEnd) {
    stages.push({ id: 'repair-july-2026', startDate: julyStart, endDate: JULY_END });
  }
  if (firstDate <= historyEnd) {
    stages.push({ id: 'full-history', startDate: firstDate, endDate: historyEnd });
  }
  return stages;
}

function ensureLogDir() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

function stamp() {
  return new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, 'Z');
}

function safeError(value) {
  return String(value || '')
    .replace(/password\s*[:=]\s*[^,\s}]+/gi, 'password=[oculto]')
    .replace(/token\s*[:=]\s*[^,\s}]+/gi, 'token=[oculto]')
    .slice(0, 800);
}

function log(message, level = 'INFO') {
  ensureLogDir();
  const line = `[${stamp()}] [${level}] ${safeError(message)}`;
  const file = path.join(LOG_DIR, `sales-history-${todayLocal()}.log`);
  fs.appendFileSync(file, line + '\n', 'utf8');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_FILE)) throw new Error('No encontre C:\\super-cheap\\config.json.');
  const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  if (!config.mysql || !config.sqlVentas || !config.ingestToken) {
    throw new Error('config.json no tiene MySQL, sqlVentas o ingestToken completos.');
  }
  return config;
}

async function withConnection(config, operation) {
  const connection = await mysql.createConnection({
    ...config.mysql,
    dateStrings: true,
    supportBigNumbers: true,
    multipleStatements: false,
  });
  try {
    return await operation(connection);
  } finally {
    await connection.end().catch(() => {});
  }
}

async function findFirstDate(config) {
  return withConnection(config, async (connection) => {
    const [rows] = await connection.query(`
      SELECT DATE_FORMAT(MIN(v.fecha), '%Y-%m-%d') AS first_date
        FROM venta v
        JOIN detallev d ON d.ven_id = v.ven_id
       WHERE COALESCE(v.status, 1) = 1
         AND COALESCE(d.cantidad, 0) <> 0
         AND COALESCE(d.importeCon, 0) > 0
    `);
    const firstDate = rows && rows[0] && rows[0].first_date;
    if (!isIsoDate(firstDate)) throw new Error('SICAR no devolvio una primera fecha de ventas valida.');
    return firstDate;
  });
}

function normalizeRows(rows, fecha) {
  return (rows || []).map((row) => mapearFila({
    fecha: row.fecha,
    hora: row.hora,
    ticket_id: row.ticket_id,
    venta_key: row.venta_key,
    caja: row.caja || row.terminal || row.sucursal,
    producto: row.producto,
    clave: row.clave,
    cantidad: row.cantidad,
    precio: row.precio,
    importe: row.importe,
    total: row.total,
    forma_pago: row.forma_pago || row.metodo_pago,
    departamento: row.departamento,
    categoria: row.categoria,
  }, fecha, 'sicar')).filter(Boolean);
}

function rowsForUpload(ventas, fecha) {
  if (fecha >= DETAIL_START) return ventas;
  const tickets = new Map();
  for (const row of ventas || []) {
    const ticketId = String(row.ticket_id || '');
    if (!ticketId) continue;
    if (!tickets.has(ticketId)) {
      tickets.set(ticketId, {
        fecha,
        ticket_id: ticketId,
        total: 0,
        forma_pago: row.forma_pago || 'desconocido',
      });
    }
    const ticket = tickets.get(ticketId);
    ticket.total += Number(row.importe ?? row.total) || 0;
  }
  return Array.from(tickets.values()).map((ticket) => ({
    ...ticket,
    total: Number(ticket.total.toFixed(2)),
  }));
}

async function readSalesForDate(config, fecha) {
  return withConnection(config, async (connection) => {
    const sql = config.sqlVentas.replace(/:fecha/g, '?');
    const params = new Array((config.sqlVentas.match(/:fecha/g) || []).length).fill(fecha);
    const [rows] = await connection.query(sql, params);
    return normalizeRows(rows, fecha);
  });
}

async function sendSales(config, fecha, ventas) {
  if (!ventas.length) return { ok: true, recibidos: 0, insertados: 0, duplicados: 0 };
  const siteUrl = String(config.siteUrl || 'https://supercheapp.netlify.app').replace(/\/+$/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const response = await fetch(`${siteUrl}/.netlify/functions/sc-ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Ingest-Token': config.ingestToken,
      },
      body: JSON.stringify({ ventas, replaceFecha: fecha }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
      throw new Error(`Netlify HTTP ${response.status}: ${data.error || 'sin detalle'}`);
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

function freshState(firstDate, today) {
  const stages = buildStages(firstDate, today);
  return {
    version: 1,
    status: stages.length ? 'running' : 'complete',
    firstDate,
    stages,
    stageIndex: 0,
    nextDate: stages[0] ? stages[0].startDate : null,
    completedDays: 0,
    failures: 0,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastOkDate: null,
    lastError: '',
  };
}

function readState(firstDate, today) {
  try {
    if (!fs.existsSync(STATE_FILE)) return freshState(firstDate, today);
    const state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (state.version !== 1 || state.firstDate !== firstDate || !Array.isArray(state.stages)) {
      return freshState(firstDate, today);
    }
    return state;
  } catch (error) {
    log(`Estado historico invalido; iniciare uno nuevo: ${error.message}`, 'WARN');
    return freshState(firstDate, today);
  }
}

function saveState(state) {
  const next = { ...state, updatedAt: new Date().toISOString() };
  const temp = STATE_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(temp, STATE_FILE);
  return next;
}

function pipeName() {
  if (process.platform === 'win32') return '\\\\.\\pipe\\super-cheap-sales-history-repair';
  return path.join(os.tmpdir(), 'super-cheap-sales-history-repair.sock');
}

function singleInstance() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', (error) => {
      if (error && error.code === 'EADDRINUSE') return resolve(null);
      reject(error);
    });
    server.once('listening', () => resolve(server));
    server.listen(pipeName());
  });
}

async function run() {
  ensureLogDir();
  const guard = await singleInstance();
  if (!guard) {
    log('Ya existe una reparacion historica de ventas en ejecucion.');
    return;
  }

  const config = loadConfig();
  const firstDate = await findFirstDate(config);
  let state = readState(firstDate, todayLocal());
  log(`Reparacion ventas iniciada. Primera fecha SICAR=${firstDate}; estado=${state.status}.`);
  if (state.status === 'complete') return;

  while (state.stageIndex < state.stages.length) {
    const stage = state.stages[state.stageIndex];
    if (!state.nextDate || state.nextDate < stage.startDate) state.nextDate = stage.startDate;
    if (state.nextDate > stage.endDate) {
      state.stageIndex += 1;
      const nextStage = state.stages[state.stageIndex];
      state.nextDate = nextStage ? nextStage.startDate : null;
      state = saveState(state);
      continue;
    }

    const fecha = state.nextDate;
    try {
      const ventas = await readSalesForDate(config, fecha);
      const total = ventas.reduce((sum, row) => sum + (Number(row.importe ?? row.total) || 0), 0);
      const uploadRows = rowsForUpload(ventas, fecha);
      const result = await sendSales(config, fecha, uploadRows);
      state.completedDays += 1;
      state.lastOkDate = fecha;
      state.lastError = '';
      state.nextDate = addDays(fecha, 1);
      state = saveState(state);
      log(`${stage.id} ${fecha} OK; lineas=${ventas.length}; payload=${uploadRows.length}; total=$${total.toFixed(2)}; insertados=${result.insertados ?? 0}; duplicados=${result.duplicados ?? 0}.`);
      await sleep(PAUSE_SECONDS * 1000);
    } catch (error) {
      state.failures += 1;
      state.lastError = safeError(error.message || error);
      state = saveState(state);
      log(`${stage.id} ${fecha} fallo: ${state.lastError}. Reintento en ${RETRY_SECONDS}s.`, 'WARN');
      await sleep(RETRY_SECONDS * 1000);
    }
  }

  state.status = 'complete';
  state.nextDate = null;
  state.finishedAt = new Date().toISOString();
  saveState(state);
  log(`Reparacion historica completa. Dias OK=${state.completedDays}; reintentos=${state.failures}.`);
}

if (require.main === module) {
  run().catch((error) => {
    log(`Fallo fatal: ${error.message || error}`, 'ERROR');
    process.exitCode = 1;
  });
}

module.exports = { addDays, buildStages, normalizeRows, rowsForUpload };
