import assert from 'node:assert/strict';
import { planUndo } from '../apps/studio/src/intelligent-undo.js';

function undo(a: string,b: string,c: string,expected: string) {
  const plan = planUndo(a,b,c);
  assert.notEqual(plan.status,'conflict');
  assert.ok('text' in plan && plan.text === expected,JSON.stringify(plan));
}
undo('old\ntail\n','ai\ntail\n','ai\nhuman\n','old\nhuman\n');
undo('old\nkeep\n','ai\nkeep\n','header\nai\nkeep\n','header\nold\nkeep\n');
undo('A\nZ\n','A\nAI\nZ\n','A\nAI\nZ\nH','A\nZ\nH');
undo('one\ntwo\nthree\n','one\nthree\n','one\nthree\nextra','one\ntwo\nthree\nextra');
undo('A\nB\nC\n','X\nB\nY\n','A\nB\nY\n','A\nB\nC\n');
undo('old\r\nkeep','ai\r\nkeep','ai\r\nhuman','old\r\nhuman');
undo('','new','new','');
undo('abc','','','abc');
undo('a','a','b','b');
undo('a','b','a','a');
for (const [a,b,c] of [
  ['a','b','c'], ['A\nB\n','X\nB\n','H\nB\n'],
  ['one\n','one\none\n','one\none\nextra\n'],
  ['x\nremoved\ny\n','x\ny\n','x\nhuman\ny\n'],
  ['a\nb\nc\n','X\nb\nY\n','X\nb\nH\n'],
]) assert.equal(planUndo(a,b,c).status,'conflict');
for (const value of ['\0','a'.repeat(100001),'a\n'.repeat(801)]) assert.throws(()=>planUndo('',value,''),RangeError);
for (let i=0;i<200;i++) {
  const original = Array.from({length:24},(_,j)=>'line-'+j+'\n');
  const after = original.slice(), edited = i%24, human = (edited + 1 + i%23)%24;
  after[edited] = 'agent\n';
  const current = after.slice();
  current[human] = 'later\n';
  const expected = original.slice();
  expected[human] = 'later\n';
  undo(original.join(''),after.join(''),current.join(''),expected.join(''));
  current[edited] = 'human\n';
  assert.equal(planUndo(original.join(''),after.join(''),current.join('')).status,'conflict');
}
console.log('Intelligent Undo: exact restoration, later edits, ambiguity, bounds and 200 paired cases passed');

const full = Array.from({length:800},(_,i) => 'entry-' + i + '\n').join('');
undo(full, full.replace('entry-1\n','AI-edit\n'), full.replace('entry-1\n','AI-edit\n').replace('entry-799\n','later\n'),
  full.replace('entry-799\n','later\n'));
undo('a\nb\nc\n','X\nb\nY\n','X\nH\nY\n','a\nH\nc\n');
undo('a\nb\n','X\nb\n','X\nextra\nb\n','a\nextra\nb\n');
assert.equal(planUndo('a','a\n','a\nlater').status,'conflict');
