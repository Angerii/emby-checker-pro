import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const { version } = JSON.parse(read('package.json'));
const user = read('dist/content.user.js');
const meta = read('dist/content.meta.js');
const field = name => meta.match(new RegExp('^// @' + name + '[ ]+(.+)$', 'm'))?.[1].trim();

it('publishes matching install and update metadata with a concrete version', () => {
  expect(user.startsWith(meta)).toBe(true);
  expect(field('version')).toBe(version);
  expect(meta).not.toContain('@VERSION@');
  expect(meta.trim().endsWith('// ==/UserScript==')).toBe(true);
  expect(user.length).toBeGreaterThan(meta.length + 1000);
  expect(field('license')).toBe('MIT');
});

it('uses the same official release for installation and future updates', () => {
  const base = 'https://github.com/Angerii/emby-checker-pro';
  expect(field('homepageURL')).toBe(base);
  expect(field('supportURL')).toBe(base + '/issues');
  expect(field('downloadURL')).toBe(base + '/releases/latest/download/content.user.js');
  expect(field('updateURL')).toBe(base + '/releases/latest/download/content.meta.js');
  expect(read('README.md')).toContain(field('downloadURL'));
});

it('keeps the existing userscript identity and ships release notes', () => {
  expect(field('name')).toBe('JavBus / JavDB / Sehuatang Emby Checker Pro');
  expect(field('namespace')).toBe('https://github.com/jcjyxjs/javbus_emby_checker');
  expect(read('docs/releases/v' + version + '.md')).toContain('v' + version);
  expect(read('LICENSE')).toContain('Copyright (c) 2026 jcjyxjs');
});
