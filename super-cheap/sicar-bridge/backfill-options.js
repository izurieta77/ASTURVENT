'use strict';

function parseIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

function readBackfillArgs(argv, defaults = {}) {
  const args = (argv || []).map(String);
  const reset = args.includes('--reset');
  const waitForFree = args.includes('--wait') || args.includes('--wait-for-free');
  const salesOnly = args.includes('--sales-only');
  const positional = args.filter((arg) => !arg.startsWith('--'));
  const startDate = positional[0] || defaults.startDate || '2024-05-01';
  const endDate = positional[1] || defaults.endDate || '2026-05-30';
  if (!parseIsoDate(startDate)) throw new Error(`Fecha inicial invalida "${startDate}". Usa YYYY-MM-DD.`);
  if (!parseIsoDate(endDate)) throw new Error(`Fecha final invalida "${endDate}". Usa YYYY-MM-DD.`);
  if (startDate.localeCompare(endDate) > 0) throw new Error('La fecha inicial no puede ser mayor que la final.');
  return { startDate, endDate, reset, waitForFree, salesOnly };
}

function syncArgsForDate(fecha, options = {}) {
  return options.salesOnly ? [fecha, '--sales-only'] : [fecha];
}

module.exports = { readBackfillArgs, syncArgsForDate };
