const { JWT } = require('google-auth-library');
const { corsHeaders, json, verifyToken, bearer } = require('./_lib');
const { HEADERS } = require('./_sheets_store');

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const SERVICE_USAGE_API = 'https://serviceusage.googleapis.com/v1';

function credentials() {
  const raw = process.env.GCP_SA_KEY;
  if (!raw) throw new Error('Falta GCP_SA_KEY.');
  const txt = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  return JSON.parse(txt);
}

function auth() {
  const c = credentials();
  return new JWT({
    email: c.client_email,
    key: c.private_key,
    scopes: [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/cloud-platform',
    ],
  });
}

function q(s) {
  return encodeURIComponent(String(s));
}

async function request(client, method, url, data) {
  const res = await client.request({ method, url, data });
  return res.data;
}

exports.handler = async (event) => {
  const cors = corsHeaders(event);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors, body: '' };
  if (event.httpMethod !== 'POST') return json(405, cors, { ok: false, error: 'Method not allowed' });

  const secret = process.env.AUTH_SECRET;
  if (!secret) return json(500, cors, { ok: false, error: 'AUTH_SECRET no configurada en Netlify' });
  if (!verifyToken(bearer(event), secret)) return json(401, cors, { ok: false, error: 'No autorizado' });

  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch (_) {}

  let step = 'iniciar';
  try {
    step = 'autenticar Google';
    const client = auth();
    step = 'verificar APIs';
    await enableRequiredApis(client);
    const title = String(body.title || 'SUPER CHEAP DATA').trim() || 'SUPER CHEAP DATA';
    const tabs = Object.keys(HEADERS);
    const spreadsheetIdParam = extractSpreadsheetId(body.spreadsheetId || body.spreadsheet_id || body.url);
    let spreadsheetId = spreadsheetIdParam;
    if (spreadsheetId) {
      step = 'preparar spreadsheet existente';
      await ensureTabs(client, spreadsheetId, tabs);
    } else {
      step = 'crear spreadsheet';
      const created = await request(client, 'POST', SHEETS_API, {
        properties: { title },
        sheets: tabs.map((tab) => ({
          properties: {
            title: tab,
            gridProperties: { rowCount: 1000, columnCount: Math.max(20, HEADERS[tab].length + 2), frozenRowCount: 1 },
          },
        })),
      });
      spreadsheetId = created.spreadsheetId;
    }

    step = 'escribir encabezados';
    await request(client, 'POST', `${SHEETS_API}/${q(spreadsheetId)}/values:batchUpdate`, {
      valueInputOption: 'RAW',
      data: tabs.map((tab) => ({
        range: `${tab}!A1:${columnLetter(HEADERS[tab].length)}1`,
        values: [HEADERS[tab]],
      })),
    });

    const shareTo = String(body.shareTo || process.env.MAIL_TO || '').split(',').map((s) => s.trim()).filter(Boolean)[0];
    let shared = false;
    let shareError = null;
    if (shareTo) {
      step = 'compartir spreadsheet';
      try {
        await request(
          client,
          'POST',
          `${DRIVE_API}/${q(spreadsheetId)}/permissions?sendNotificationEmail=false`,
          { type: 'user', role: 'writer', emailAddress: shareTo },
        );
        shared = true;
      } catch (err) {
        shareError = String((err && err.message) || err || '');
      }
    }

    return json(200, cors, {
      ok: true,
      spreadsheetId,
      url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      title,
      shared,
      shareTo: shared ? shareTo : null,
      shareError,
      next_env: {
        SC_STORAGE: 'sheets',
        SC_SHEETS_ID: spreadsheetId,
      },
    });
  } catch (e) {
    return json(502, cors, { ok: false, step, error: 'No pude crear Google Sheet: ' + (e.message || String(e)) });
  }
};

function extractSpreadsheetId(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : raw;
}

async function ensureTabs(client, spreadsheetId, tabs) {
  const meta = await request(client, 'GET', `${SHEETS_API}/${q(spreadsheetId)}?fields=sheets(properties(title))`);
  const existing = new Set((meta.sheets || []).map((s) => s.properties && s.properties.title).filter(Boolean));
  const requests = tabs
    .filter((tab) => !existing.has(tab))
    .map((tab) => ({
      addSheet: {
        properties: {
          title: tab,
          gridProperties: { rowCount: 1000, columnCount: Math.max(20, HEADERS[tab].length + 2), frozenRowCount: 1 },
        },
      },
    }));
  if (requests.length) {
    await request(client, 'POST', `${SHEETS_API}/${q(spreadsheetId)}:batchUpdate`, { requests });
  }
}

async function enableRequiredApis(client) {
  const c = credentials();
  const projectId = process.env.GCP_PROJECT_ID || c.project_id;
  if (!projectId) return;
  for (const service of ['sheets.googleapis.com', 'drive.googleapis.com']) {
    try {
      const op = await request(client, 'POST', `${SERVICE_USAGE_API}/projects/${q(projectId)}/services/${service}:enable`, {});
      if (op && op.name) await waitOperation(client, op.name);
    } catch (err) {
      const msg = String((err && err.message) || err || '');
      if (/already enabled|already been enabled/i.test(msg)) continue;
      if (/permission denied|PERMISSION_DENIED|insufficient permission/i.test(msg)) continue;
      throw new Error(`No pude habilitar ${service}: ${msg}`);
    }
  }
}

async function waitOperation(client, name) {
  const url = `${SERVICE_USAGE_API}/${name}`;
  const started = Date.now();
  while (Date.now() - started < 60000) {
    const op = await request(client, 'GET', url);
    if (op.done) {
      if (op.error) throw new Error(op.error.message || JSON.stringify(op.error));
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

function columnLetter(n) {
  let out = '';
  let x = n;
  while (x > 0) {
    const rem = (x - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    x = Math.floor((x - 1) / 26);
  }
  return out;
}
