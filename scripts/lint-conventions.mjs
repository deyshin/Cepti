#!/usr/bin/env node
// Project-convention linter. Zero dependencies.
//
// TypeScript (`npm run typecheck`) checks types. This script checks the rules
// that types cannot: the privacy constraints, the MV3 "no remote code" rule,
// and the one-constant brand rule. See CLAUDE.md for the reasons.
//
// To allow a single line on purpose, end it with:  // lint-allow: <rule-id>

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const toPosix = (p) => p.split(sep).join('/');

const brandSource = readFileSync(join(root, 'src/brand.ts'), 'utf8');
const brandMatch = brandSource.match(/PRODUCT_NAME\s*=\s*['"]([^'"]+)['"]/);
if (!brandMatch) {
  console.error('lint-conventions: could not read PRODUCT_NAME from src/brand.ts');
  process.exit(2);
}
const brandName = brandMatch[1];
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** @type {{id: string, why: string, pattern: RegExp, only?: RegExp, except?: RegExp}[]} */
const rules = [
  {
    id: 'brand-literal',
    why: 'Product name must come from src/brand.ts (one-line rename).',
    pattern: new RegExp(`\\b${escapeRegExp(brandName)}\\b`, 'i'),
    except: /^src\/brand\.ts$/,
  },
  {
    id: 'no-network',
    why:
      'All detection is on-device. The only network code is src/help/client.ts, which sends a help request ' +
      'when the user presses Send on the help form.',
    pattern: /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bsendBeacon\b|\bEventSource\b|\bimportScripts\b/,
    except: /^src\/help\/client\.ts$/,
  },
  {
    id: 'no-remote-code',
    why: 'MV3 forbids remote code. Rules ship as local JSON.',
    pattern: /\beval\s*\(|\bnew\s+Function\s*\(|<script[^>]+src=["']?(https?:)?\/\//i,
  },
  {
    id: 'no-html-injection',
    why: 'Build DOM with createElement/textContent. Page text must never be parsed as HTML.',
    pattern: /\.innerHTML\b|\.outerHTML\b|\binsertAdjacentHTML\b|\bdocument\.write\b/,
  },
  {
    id: 'storage-local-only',
    why:
      'Storage is chrome.storage.local only. The one exception is an unsent help request, kept in memory ' +
      '(chrome.storage.session) by src/help/session-drafts.ts.',
    pattern: /\bstorage\.(sync|session|managed)\b|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|\bdocument\.cookie\b/,
    except: /^src\/help\/session-drafts\.ts$/,
  },
  {
    id: 'no-typed-values',
    why: 'Never read what the user typed. Use buttonLabel() in src/lib/dom.ts for button captions.',
    pattern: /\.value\b/,
    // The help form (src/help, src/entrypoints/popup) reads its own fields: words the user writes to send.
    only: /^src\/(detectors|overlay|fixes|content|capture|entrypoints\/content|entrypoints\/fields)/,
  },
  {
    // Node's types are installed for the config files and end-to-end specs, and
    // they reach src/ through the build tool's own types. So the type checker
    // no longer objects to Node globals here; this rule does.
    id: 'no-node-apis',
    why: 'Extension code runs in the browser. Node APIs exist only in config files, scripts and end-to-end specs.',
    pattern: /\bfrom\s+['"]node:|\bimport\s*\(\s*['"]node:|\bprocess\.\w|\bBuffer\b|\brequire\s*\(|\b__dirname\b|\b__filename\b|\bNodeJS\./,
    only: /^src\/.*\.ts$/,
  },
];

const scanned = /\.(ts|html|css|json)$/;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (scanned.test(name)) yield full;
  }
}

const files = [...walk(join(root, 'src')), join(root, 'wxt.config.ts')];
const problems = [];

for (const file of files) {
  const rel = toPosix(relative(root, file));
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    // Comments may mention forbidden things in order to explain them.
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
    for (const rule of rules) {
      if (rule.only && !rule.only.test(rel)) continue;
      if (rule.except && rule.except.test(rel)) continue;
      if (!rule.pattern.test(line)) continue;
      if (line.includes(`lint-allow: ${rule.id}`)) continue;
      problems.push({ rel, line: index + 1, rule, text: trimmed.slice(0, 120) });
    }
  });
}

if (problems.length > 0) {
  for (const p of problems) {
    console.error(`${p.rel}:${p.line}  [${p.rule.id}]  ${p.rule.why}\n    ${p.text}`);
  }
  console.error(`\n${problems.length} convention problem(s).`);
  process.exit(1);
}

console.log(`lint-conventions: ${files.length} files checked, no problems.`);
