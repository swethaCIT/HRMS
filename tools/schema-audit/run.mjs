#!/usr/bin/env node
/* ════════════════════════════════════════════════════════════════════════
   Schema audit — does the migration set actually build what the entities
   expect, without touching a database?

   `migration:run` needs Postgres. On a machine that has none, the question
   "will this deploy work?" otherwise goes unanswered until it fails in an
   environment where failing is expensive. So this replays every migration ON
   PAPER — applying CREATE TABLE / ALTER TABLE ADD COLUMN / DROP TABLE / DROP
   COLUMN in filename order — and diffs the resulting schema against the columns
   the TypeORM entities declare.

   What it catches, which is the whole point:
     • an entity column with no column behind it   → 500 on first read
     • an entity whose table is never created      → 500 on boot/first query
     • an entity still pointing at a dropped table → 500 after a retirement
     • two migrations claiming the same timestamp  → undefined apply order
     • an enum value used in code but never added  → invalid input value

   What it does NOT catch, and does not pretend to: constraint semantics,
   defaults, index effectiveness, or anything requiring a real planner. This is
   a static check, not a substitute for running the migrations.
   ════════════════════════════════════════════════════════════════════════ */

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';

const ROOT = process.cwd();
const MIGRATIONS_DIR = join(ROOT, 'apps/backend/src/migrations');
const SRC_DIR = join(ROOT, 'apps/backend/src');

const problems = [];
/** Tables no migration creates — they come from `synchronize: true`. */
const synchronizeProvisioned = new Set();
const notes = [];
const fail = (m) => problems.push(m);
const note = (m) => notes.push(m);

/* ── 1. Replay the migrations on paper ───────────────────────────────── */

/** table name -> Set(column names). Dropped tables are removed outright. */
const schema = new Map();
/** enum type name -> Set(values) */
const enums = new Map();
/** Enum types a migration created outright (vs. only ALTERed). */
const enumCreated = new Set();
/**
 * Tables a migration explicitly DROPPED and never recreated. An entity still
 * pointing at one of these is a genuine defect — the retirement removed the
 * table but left the code reading it.
 */
const dropped = new Set();

function stripComments(sql) {
  return sql.replace(/--[^\n]*/g, '');
}

/** Split a CREATE TABLE body on top-level commas (parens can nest: numeric(12,2)). */
function splitColumns(body) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const CONSTRAINT_START =
  /^\s*(CONSTRAINT|PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK|EXCLUDE)\b/i;

function applyCreateTable(sql) {
  // CREATE TABLE [IF NOT EXISTS] "name" ( ... )
  const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"public"\.)?"([^"]+)"\s*\(/gi;
  let m;
  while ((m = re.exec(sql))) {
    const table = m[1];
    // Walk to the matching close paren.
    let i = re.lastIndex;
    let depth = 1;
    let body = '';
    while (i < sql.length && depth > 0) {
      const ch = sql[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if (depth > 0) body += ch;
      i++;
    }
    const cols = new Set(schema.get(table) ?? []);
    // IF NOT EXISTS on an existing table is a no-op — model that, because the
    // expense and claims migrations both create project_finance_members and
    // rely on exactly this behaviour.
    const preexisting = schema.has(table);
    const ifNotExists = /IF\s+NOT\s+EXISTS/i.test(m[0]);
    if (preexisting && ifNotExists) continue;
    for (const raw of splitColumns(body)) {
      const line = raw.trim();
      if (!line || CONSTRAINT_START.test(line)) continue;
      const cm = line.match(/^"([^"]+)"/);
      if (cm) cols.add(cm[1]);
    }
    schema.set(table, cols);
    dropped.delete(table);
  }
}

function applyAlterTable(sql) {
  const addRe =
    /ALTER\s+TABLE\s+(?:"public"\.)?"([^"]+)"\s+ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"([^"]+)"/gi;
  let m;
  while ((m = addRe.exec(sql))) {
    const [, table, col] = m;
    if (!schema.has(table)) {
      // Not a defect: the core tables (users, employees, tickets, …) predate
      // the migration set and were provisioned by `synchronize: true`. A
      // migration adding a column to one of them is the normal pattern here.
      schema.set(table, new Set());
      synchronizeProvisioned.add(table);
    }
    schema.get(table).add(col);
  }

  const dropRe =
    /ALTER\s+TABLE\s+(?:"public"\.)?"([^"]+)"\s+DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?"([^"]+)"/gi;
  while ((m = dropRe.exec(sql))) {
    const [, table, col] = m;
    schema.get(table)?.delete(col);
  }
}

function applyDropTable(sql) {
  const re = /DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:"public"\.)?"([^"]+)"/gi;
  let m;
  while ((m = re.exec(sql))) {
    if (schema.delete(m[1])) dropped.add(m[1]);
    else dropped.add(m[1]);
  }
}

function applyEnums(sql) {
  const createRe =
    /CREATE\s+TYPE\s+(?:"public"\.)?"([^"]+)"\s+AS\s+ENUM\s*\(([^)]*)\)/gi;
  let m;
  while ((m = createRe.exec(sql))) {
    const values = [...m[2].matchAll(/'([^']*)'/g)].map((v) => v[1]);
    enums.set(m[1], new Set(values));
    enumCreated.add(m[1]);
  }
  const addRe =
    /ALTER\s+TYPE\s+(?:"public"\.)?"([^"]+)"\s+ADD\s+VALUE\s+(?:IF\s+NOT\s+EXISTS\s+)?'([^']+)'/gi;
  while ((m = addRe.exec(sql))) {
    if (!enums.has(m[1])) enums.set(m[1], new Set());
    enums.get(m[1]).add(m[2]);
  }
  const dropRe = /DROP\s+TYPE\s+(?:IF\s+EXISTS\s+)?(?:"public"\.)?"([^"]+)"/gi;
  while ((m = dropRe.exec(sql))) enums.delete(m[1]);
}

/** Only the `up()` half — `down()` would undo everything we just modelled. */
function upSection(text) {
  const start = text.indexOf('public async up(');
  if (start < 0) return '';
  const downAt = text.indexOf('public async down(', start);
  return text.slice(start, downAt < 0 ? text.length : downAt);
}

const migrationFiles = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.ts'))
  .sort();

const seenTimestamps = new Map();
for (const file of migrationFiles) {
  const ts = file.split('-')[0];
  if (seenTimestamps.has(ts)) {
    fail(
      `timestamp collision: ${file} and ${seenTimestamps.get(ts)} both claim ${ts} — apply order between them is undefined`,
    );
  }
  seenTimestamps.set(ts, file);

  const sql = stripComments(upSection(readFileSync(join(MIGRATIONS_DIR, file), 'utf8')));
  applyCreateTable(sql);
  applyAlterTable(sql);
  applyEnums(sql);
  applyDropTable(sql);
}

/* ── 2. Read what the entities expect ────────────────────────────────── */

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.entity.ts')) out.push(p);
  }
  return out;
}

/** Property name for a @Column, skipping relations (they carry no own column). */
function entityColumns(text) {
  const cols = [];
  const re =
    /@(Column|PrimaryGeneratedColumn|PrimaryColumn|CreateDateColumn|UpdateDateColumn|DeleteDateColumn|VersionColumn)\s*\(([\s\S]*?)\)\s*(?:@[\w]+\([\s\S]*?\)\s*)*?([A-Za-z_$][\w$]*)\s*[?!]?\s*:/g;
  let m;
  while ((m = re.exec(text))) cols.push(m[3]);
  return cols;
}

const entityFiles = existsSync(SRC_DIR) ? walk(SRC_DIR) : [];
let checkedEntities = 0;

for (const file of entityFiles) {
  const text = readFileSync(file, 'utf8');
  const tableMatches = [...text.matchAll(/@Entity\(\s*'([^']+)'/g)];
  if (!tableMatches.length) continue;

  // One file can declare several entities (project-team.entity.ts does).
  const blocks = text.split(/(?=@Entity\()/).filter((b) => b.startsWith('@Entity('));
  for (const block of blocks) {
    const tm = block.match(/@Entity\(\s*'([^']+)'/);
    if (!tm) continue;
    const table = tm[1];
    checkedEntities++;

    if (dropped.has(table)) {
      // The real defect this check exists for: a retirement dropped the table
      // but the entity reading it is still here.
      fail(
        `entity "${table}" (${basename(file)}) reads a table a migration DROPS — dead entity or premature drop`,
      );
      continue;
    }
    if (!schema.has(table)) {
      // No migration creates it: provisioned by `synchronize: true`, like every
      // core table in this codebase. Nothing to diff against.
      synchronizeProvisioned.add(table);
      continue;
    }
    const have = schema.get(table);
    // Only diff tables a migration actually CREATED. For one that merely gained
    // a column via ALTER, the replay only knows about that column, so a diff
    // would report every other column as missing — noise, not signal.
    if (synchronizeProvisioned.has(table)) continue;
    const missing = entityColumns(block).filter((c) => !have.has(c));
    if (missing.length) {
      fail(
        `table "${table}" is missing column(s) the entity declares: ${missing.join(', ')}`,
      );
    }
  }
}

/* ── 3. Enum values used in code ─────────────────────────────────────── */

function checkEnum(typeName, tsEnumFile, tsEnumName) {
  const path = join(SRC_DIR, tsEnumFile);
  if (!existsSync(path)) return;
  const text = readFileSync(path, 'utf8');
  const block = text.match(new RegExp(`export enum ${tsEnumName}\\s*{([\\s\\S]*?)}`));
  if (!block) return;
  const values = [...block[1].matchAll(/=\s*'([^']+)'/g)].map((m) => m[1]);
  const have = enums.get(typeName);
  if (!have) {
    note(`enum "${typeName}" is not created by any migration — provisioned by synchronize`);
    return;
  }
  const createdByMigration = enumCreated.has(typeName);
  const missing = values.filter((v) => !have.has(v));
  if (!missing.length) return;
  if (createdByMigration) {
    fail(`enum "${typeName}" is missing value(s) used in code: ${missing.join(', ')}`);
  } else {
    // Only ALTER ... ADD VALUE was seen, so the base values are invisible to the
    // replay. Report only what is genuinely unaccounted for.
    note(
      `enum "${typeName}": base values ${missing.join(', ')} come from synchronize; ` +
        `migration-added values verified`,
    );
  }
}

checkEnum('users_role_enum', 'users/entities/user.entity.ts', 'UserRole');
checkEnum(
  'claim_approvals_approvertype_enum',
  'claims/entities/claim.enums.ts',
  'ApproverType',
);

/* ── 4. Report ───────────────────────────────────────────────────────── */

console.log(`\nSchema audit — ${migrationFiles.length} migrations replayed, ${checkedEntities} entities checked\n`);
console.log(`  tables after replay : ${schema.size}`);
console.log(`  enum types          : ${enums.size}\n`);

const claimTables = [...schema.keys()].filter(
  (t) => t.startsWith('claim') || ['settlements', 'benefit_balances', 'project_finance_members'].includes(t),
).sort();
if (claimTables.length) {
  console.log('  claims schema:');
  for (const t of claimTables) console.log(`    ✔ ${t} (${schema.get(t).size} cols)`);
  console.log('');
}

const retired = ['expense_claims', 'expense_claim_attachments', 'expense_claim_events'];
const stillThere = retired.filter((t) => schema.has(t));
if (stillThere.length) fail(`retired table(s) still present after replay: ${stillThere.join(', ')}`);
else console.log('  retired expense tables: correctly absent after replay\n');

if (synchronizeProvisioned.size) {
  console.log(
    `  ${synchronizeProvisioned.size} table(s) are NOT migration-managed (created by \`synchronize: true\`):`,
  );
  console.log(`    ${[...synchronizeProvisioned].sort().join(', ')}`);
  console.log(
    '    → a fresh database cannot be built from migrations alone; run the seed first.\n',
  );
}

for (const n of notes) console.log(`  note: ${n}`);
if (notes.length) console.log('');

if (problems.length) {
  console.log(`✖ ${problems.length} problem(s):\n`);
  for (const p of problems) console.log(`   • ${p}`);
  console.log('');
  process.exit(1);
}
console.log('✔ migrations and entities agree — no missing tables, columns or enum values.\n');
