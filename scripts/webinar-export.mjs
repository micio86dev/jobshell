#!/usr/bin/env node
// Prints the webinar availability answers as CSV. Personal data: keep the file private and delete
// it once the date is chosen. Usage: D1_DATABASE_NAME=... node scripts/webinar-export.mjs > answers.csv
import { pathToFileURL } from 'node:url';
import { d1Query } from './d1-query.mjs';

const COLUMNS = ['email', 'name', 'role', 'slots', 'note', 'consent_at', 'created_at', 'updated_at'];
export const EXPORT_SQL =
  'SELECT a.email, w.name, w.role, a.slots, a.note, a.consent_at, a.created_at, a.updated_at FROM webinar_availability a LEFT JOIN waitlist w ON w.email = a.email ORDER BY a.id';

// Free text starting like a formula would run when the CSV is opened in a spreadsheet.
function cell(value) {
  // Italian spreadsheets split on semicolons, which would start a new cell in the middle of a text.
  let text = String(value ?? '').replaceAll(';', ',');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(rows) {
  const lines = rows.map((row) => COLUMNS.map((c) => cell(c === 'slots' ? JSON.parse(row.slots).join(' ') : row[c])).join(','));
  return [COLUMNS.join(','), ...lines].join('\n') + '\n';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.stdout.write(toCsv(d1Query(process.env, EXPORT_SQL)));
}
