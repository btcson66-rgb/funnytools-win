import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { classTScores, csvCell, parseClassScores, spreadsheetText } from '../src/lib/classScores.ts';

const parse = (text) => parseClassScores(text).entries;

test('parses pasted score columns, names and seat numbers', () => {
  assert.deepEqual(parse('52\n58\r\n\n61'), [52, 58, 61].map((score) => ({ name: '', score })));
  assert.deepEqual(parse('52, 58, 61').map((e) => e.score), [52, 58, 61]);
  assert.deepEqual(parse('1\t王小明\t82.5\n2\t陳大文\t７０分'), [{ name: '1 王小明', score: 82.5 }, { name: '2 陳大文', score: 70 }]);
  assert.deepEqual(parse('Amy Lin 90\n王小明，0'), [{ name: 'Amy Lin', score: 90 }, { name: '王小明', score: 0 }]);
});

test('headers, absences and blank score cells are skipped, never read as a score', () => {
  const { entries, skipped } = parseClassScores('座號\t姓名\t分數\n5\t王小明\t\n6\t陳大文\t缺考\n7\t\n8\t林小美\t77');
  assert.deepEqual(entries, [{ name: '8 林小美', score: 77 }]);
  assert.deepEqual(skipped.map(({ line }) => line), [1, 2, 3, 4]);
  assert.deepEqual(parseClassScores(' \n'), { entries: [], skipped: [] });
});

test('class table matches the Excel example on the page and shares ranks on ties', () => {
  const sample = parse('52 58 61 65 68 70 72 75 80 89');
  const population = classTScores(sample);
  assert.equal(population.mean, 69);
  assert.equal(population.rows[8].t.toFixed(2), '60.69');
  assert.equal(classTScores(sample, 'sample').rows[8].t.toFixed(2), '60.15');
  assert.deepEqual([population.rows[8].rank, population.rows[8].pr], [2, 85]);
  assert.deepEqual(classTScores(parse('90 80 80 70')).rows.map(({ rank, pr }) => [rank, pr]), [[1, 87.5], [2, 50], [2, 50], [4, 12.5]]);
});

test('no table for one score or identical scores', () => {
  assert.equal(classTScores(parse('80')), null);
  assert.equal(classTScores(parse('80 80 80')), null);
  assert.equal(classTScores(parse('0.1 0.1 0.1')), null);
  assert.equal(classTScores([]), null);
});

test('exported names cannot run as spreadsheet formulas', () => {
  assert.equal(spreadsheetText('=1+1'), "'=1+1");
  assert.equal(spreadsheetText('王小明'), '王小明');
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
});

test('the built Chinese page ships the class table with its worked example', () => {
  const page = readFileSync(new URL('../dist/tools/t-score-calculator/index.html', import.meta.url), 'utf8').replace(/ data-astro-cid-[a-z0-9]+/g, '');
  assert.match(page, /data-class-t[ >]/);
  assert.match(page, /全班一次算/);
  assert.ok(page.includes('<th scope="row">80</th><td>1.069</td><td>60.69</td><td>2</td><td>85.00</td>'));
});
