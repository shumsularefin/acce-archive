// Pure logic of the site: names, addresses, search. No browser needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { natural, courseTitleFrom, deriveCourses, isGeneric, displayTitle, readable, firstName } from '../../public/js/lib/titles.js';
import { parseRoute, safeNext } from '../../public/js/lib/route.js';

globalThis.window ??= new EventTarget();        // some helpers listen for browser events when loaded
const { buildCatalogDocs, search, correct, distance, findCourses, facets } = await import('../../public/js/lib/search.js');

test('natural order counts the way people do', () => {
  assert.deepEqual(['Chapter 10', 'chapter 2', 'Chapter 1'].sort(natural), ['Chapter 1', 'chapter 2', 'Chapter 10']);
});

test('course titles come from the folder that names the course', () => {
  assert.equal(courseTitleFrom(['BSc archive', '3.1', 'ACCE 301 Fluid Mechanics', 'Books'], 'ACCE-301'), 'Fluid Mechanics');
  assert.equal(courseTitleFrom(['ACCE-3011 Other'], 'ACCE-301'), '');
  assert.equal(courseTitleFrom([], ''), '');
});

test('a title entered by staff beats the folder name', () => {
  const items = [{ courseCode: 'ACCE-301', type: 'book', level: '3-1', legacyPath: 'BSc archive / ACCE 301 fluid mech' }, { courseCode: 'ACCE-301', type: 'book' }, { courseCode: '' }];
  assert.equal(deriveCourses(items).get('ACCE-301').title, 'fluid mech');
  const c = deriveCourses(items, [{ id: 'ACCE-301', title: 'Fluid Mechanics', level: '' }]).get('ACCE-301');
  assert.deepEqual([c.title, c.level, c.count, c.types.book], ['Fluid Mechanics', '3-1', 2, 2]);
});

test('titles that say nothing alone get their course', () => {
  assert.ok(isGeneric('Chapter 01') && isGeneric('Note - Rest') && isGeneric('2'));
  assert.ok(!isGeneric('Heat transfer') && !isGeneric('তাপগতিবিদ্যা'));
  assert.equal(displayTitle({ title: 'Chapter 01' }, { title: 'Fluid Mechanics' }), 'Fluid Mechanics – Chapter 01');
  assert.equal(displayTitle({ title: 'Heat transfer' }, { title: 'Fluid Mechanics' }), 'Heat transfer');
  assert.equal(readable('a-textbook-of-fluid-mechanics'), 'a textbook of fluid mechanics');
  assert.equal(readable('ch1-2'), 'ch1-2');
  assert.equal(readable('Semi-empirical notes'), 'Semi-empirical notes');
});

test('greetings skip honorifics', () => {
  assert.equal(firstName('Md. Karim Hasan'), 'Karim');
  assert.equal(firstName('Dr. A. Rahman'), 'Rahman');
  assert.equal(firstName('Md.'), 'Md.');
  assert.equal(firstName(''), '');
});

test('sign-in only returns to pages of this site', () => {
  for (const bad of ['//evil.example', 'https://evil.example', 'javascript:alert(1)', '/\\evil.example']) assert.doesNotMatch(String(safeNext(bad) || ''), /evil|javascript/, bad);
  assert.equal(safeNext('/admin'), '/admin');
  assert.doesNotThrow(() => parseRoute('#/course/%E0%A4%A'), 'a broken escape must not take the page down');
});

const entry = (title, o = {}) => ({ name: title, fileName: `${title}.pdf`, mimeType: 'application/pdf', path: [], root: 'bsc', item: { title, ...o } });
const docs = buildCatalogDocs([entry('Thermodynamics lecture', { courseCode: 'ACCE-201', level: '2-1', type: 'lecture' }), entry('Heat transfer', { courseCode: 'ACCE-251', level: '2-2', type: 'book' }), entry('Heat balance', { courseCode: 'ACCE-251', level: '2-2', type: 'book' })]);

test('search filters by course and year / term', () => {
  assert.equal(search(docs, 'heat').results.length, 2);
  assert.equal(search(docs, 'acce251 balance').results.length, 1);
  assert.equal(search(docs, '', { level: '2-1' }).results.length, 1);
  assert.deepEqual(facets(search(docs, '').results).course, { 'ACCE-201': 1, 'ACCE-251': 2 });
});

test('typos are corrected only when the word is found nowhere', () => {
  assert.equal(distance('heta', 'heat'), 1);
  assert.equal(correct(docs, 'termodynamics'), 'thermodynamics');
  assert.equal(correct(docs, 'heat'), null);
  assert.equal(correct(docs, 'zzzzqqqq'), null);
  assert.equal(correct(docs, 'acce999'), null, 'codes are never guessed');
});

test('a course is found by code or by title', () => {
  const map = new Map([['ACCE-301', { id: 'ACCE-301', title: 'Fluid Mechanics', count: 3 }], ['ACCE-999', { id: 'ACCE-999', title: 'Fluid Empty', count: 0 }]]);
  assert.deepEqual(findCourses(map, 'acce 301').map((c) => c.id), ['ACCE-301']);
  assert.deepEqual(findCourses(map, 'fluid').map((c) => c.id), ['ACCE-301']);
  assert.deepEqual(findCourses(map, 'poetry'), []);
});

test('the offline copy lists every file of the site, and nothing that is gone', () => {
  const root = new URL('../../public/', import.meta.url).pathname;
  const files = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
    .map((d) => path.relative(root, path.join(d.parentPath || d.path, d.name))).filter((f) => !['index.html', 'sw.js', '404.html', 'robots.txt'].includes(f) && !f.startsWith('.'));
  const shell = /const SHELL = \[([\s\S]*?)\];/.exec(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'))[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1)).filter((s) => s !== './');
  assert.deepEqual(shell.sort(), files.sort());
});

test('every module a page imports exists and exports what is asked of it', () => {
  const root = new URL('../../public/js/', import.meta.url).pathname;
  const read = (f) => fs.readFileSync(f, 'utf8');
  for (const f of fs.readdirSync(root, { recursive: true }).filter((x) => x.endsWith('.js')).map((x) => path.join(root, x))) {
    for (const [, names, from] of read(f).matchAll(/import\s*\{([^}]+)\}\s*from\s*'(\.[^']+)'/g)) {
      const target = read(path.resolve(path.dirname(f), from));
      for (const n of names.split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
        assert.match(target, new RegExp(`export\\s+(async\\s+)?(function|const|let|class)\\s+${n.replace(/\$/g, '\\$')}(?![\\w$])|export\\s*\\{[^}]*${n.replace(/\$/g, '\\$')}[^}]*\\}`), `${path.relative(root, f)} imports ${n} from ${from}`);
      }
    }
  }
});
