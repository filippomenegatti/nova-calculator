import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate, CalculatorError } from './engine.mjs';

const value = (expression, env) => calculate(expression, env).value;
const deg = { angle: 'deg' };

test('existing arithmetic is unchanged', () => {
  assert.equal(value('2+3*4'), '14');
  assert.equal(value('sqrt(16)'), '4');
  assert.equal(value('2^10'), '1024');
  assert.equal(value('-2^2'), '-4');
});

test('constants and logarithms', () => {
  assert.equal(value('pi'), '3.141592653589793238462643383279502884197');
  assert.equal(value('e'), '2.718281828459045235360287471352662497757');
  assert.equal(value('ln(e)'), '1');
  assert.equal(value('ln(1)'), '0');
  assert.equal(value('log(1000)'), '3');
  assert.equal(value('log(0.01)'), '-2');
  assert.equal(value('ln(2)'), '0.6931471805599453094172321214581765680755');
  assert.equal(value('exp(0)'), '1');
  assert.equal(value('exp(1)'), '2.718281828459045235360287471352662497757');
  assert.equal(value('exp(ln(5))').slice(0, 30), '5.0000000000000000000000000000');
  assert.throws(() => calculate('ln(0)'), CalculatorError);
});

test('trigonometry in degrees and radians', () => {
  assert.equal(value('sin(30)', deg), '0.5');
  assert.equal(value('cos(60)', deg), '0.5');
  assert.equal(value('tan(45)', deg), '1');
  assert.equal(value('sin(390)', deg), '0.5');
  assert.equal(value('cos(-180)', deg), '-1');
  assert.equal(value('sin(45)', deg), '0.7071067811865475244008443621048490392848');
  assert.equal(value('sin(pi/2)'), '1');
  assert.equal(value('cos(pi)'), '-1');
  assert.equal(value('tan(1)'), '1.557407724654902230506974807458360173087');
  assert.throws(() => calculate('tan(90)', deg), CalculatorError);
});

test('factorial, percent, mod, abs and roots', () => {
  assert.equal(value('5!'), '120');
  assert.equal(value('0!'), '1');
  assert.equal(value('2^3!'), '64');
  assert.throws(() => calculate('2.5!'), CalculatorError);
  assert.throws(() => calculate('(-1)!'), CalculatorError);
  assert.equal(value('50%'), '0.5');
  assert.equal(value('200*15%'), '30');
  assert.equal(value('17 mod 5'), '2');
  assert.equal(value('-17 mod 5'), '-2');
  assert.equal(value('5.5 mod 2'), '1.5');
  assert.throws(() => calculate('1 mod 0'), CalculatorError);
  assert.equal(value('abs(-7.5)'), '7.5');
  assert.equal(value('root(27,3)'), '3');
  assert.equal(value('root(-8,3)'), '-2');
  assert.equal(value('root(2,2)'), value('sqrt(2)'));
  assert.throws(() => calculate('root(-4,2)'), CalculatorError);
});

test('fractional powers', () => {
  assert.equal(value('4^0.5'), '2');
  assert.equal(value('8^0.25'), value('root(8,4)'));
  assert.equal(value('2^0.001').slice(0, 12), '1.0006933874');
  assert.throws(() => calculate('(-4)^0.5'), CalculatorError);
});

test('approximation marker for inexact results', () => {
  assert.equal(calculate('ln(2)').approximate, true);
  assert.equal(calculate('ln(1)').approximate, false);
  assert.equal(calculate('root(27,3)').approximate, false);
});

test('Ans and variables', () => {
  assert.equal(value('ans*2', { ans: '21' }), '42');
  assert.equal(value('Ans+1', { ans: '-1.5e+20' }), '-1.49999999999999999999e+20');
  assert.throws(() => calculate('ans'), CalculatorError);
  assert.equal(value('2*x', { vars: { x: '4' } }), '8');
  assert.throws(() => calculate('y+1', { vars: { x: '4' } }), CalculatorError);
  const assignment = calculate('rate = 3 + 4');
  assert.equal(assignment.value, '7');
  assert.equal(assignment.assigned, 'rate');
  assert.throws(() => calculate('sin = 3'), CalculatorError);
  assert.throws(() => calculate('constructor + 1', { vars: {} }), CalculatorError);
});
