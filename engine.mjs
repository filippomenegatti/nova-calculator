/**
 * NOVA: bounded decimal arithmetic implemented with BigInt.
 * No eval(), no float conversion, no dependencies or network access.
 * A decimal is coefficient * 10 ** exponent, with a normalized BigInt coefficient.
 * Operators round to 40 significant digits (half-even). Input literals may be
 * 100 digits long, allowing precise cancellation before the first operation.
 */
export const PRECISION = 40;
export const MAX_EXPRESSION_LENGTH = 240;
export const MAX_TOKENS = 120;
export const MAX_NESTING = 24;
export const MAX_ADJUSTED_EXPONENT = 9999;
export const MAX_POWER_EXPONENT = 1000;

export class CalculatorError extends Error {
  constructor(message) {
    super(message);
    this.name = new.target.name;
  }
}
export class ExpressionError extends CalculatorError {}
export class CalculationError extends CalculatorError {}
export class CalculationLimitError extends CalculatorError {}

const POWERS_OF_TEN = new Map([[0, 1n]]);
function tenPow(power) {
  if (!Number.isInteger(power) || power < 0 || power > 20200) {
    throw new CalculationLimitError('Calcolo fuori dai limiti di questa calcolatrice.');
  }
  if (!POWERS_OF_TEN.has(power)) POWERS_OF_TEN.set(power, 10n ** BigInt(power));
  return POWERS_OF_TEN.get(power);
}

function decimal(coefficient, exponent = 0) {
  if (coefficient === 0n) return { c: 0n, e: 0 };
  while (coefficient % 10n === 0n) {
    coefficient /= 10n;
    exponent += 1;
  }
  return { c: coefficient, e: exponent };
}

function digits(value) {
  return (value < 0n ? -value : value).toString().length;
}
function adjustedExponent(value) {
  return value.e + digits(value.c) - 1;
}
function checkRange(value) {
  if (value.c && Math.abs(adjustedExponent(value)) > MAX_ADJUSTED_EXPONENT) {
    throw new CalculationLimitError(`Risultato fuori intervallo (esponente massimo ±${MAX_ADJUSTED_EXPONENT}).`);
  }
  return value;
}

function round(value, ctx, sticky = false) {
  if (value.c === 0n) return value;
  const extra = digits(value.c) - (ctx.precision ?? PRECISION);
  if (extra <= 0) {
    if (sticky) ctx.approximate = true;
    return checkRange(value);
  }
  const divisor = tenPow(extra);
  const absC = value.c < 0n ? -value.c : value.c;
  let quotient = absC / divisor;
  const remainder = absC % divisor;
  if (remainder !== 0n || sticky) ctx.approximate = true;
  const twice = remainder * 2n;
  if (twice > divisor || (twice === divisor && (sticky || quotient % 2n !== 0n))) quotient++;
  return checkRange(decimal(value.c < 0n ? -quotient : quotient, value.e + extra));
}

function parseDecimal(raw) {
  const match = /^(\d+(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match) throw new ExpressionError('Numero non valido.');
  const mantissa = match[1];
  const dot = mantissa.indexOf('.');
  const fractionDigits = dot === -1 ? 0 : mantissa.length - dot - 1;
  const coefficient = BigInt(mantissa.replace('.', ''));
  // Avoid converting absurdly long exponent literals into imprecise JS Numbers.
  const scientificExponent = match[2] ? BigInt(match[2]) : 0n;
  if (scientificExponent > 10100n || scientificExponent < -10100n) {
    throw new CalculationLimitError('Esponente decimale troppo grande.');
  }
  return checkRange(decimal(coefficient, Number(scientificExponent) - fractionDigits));
}

function add(a, b, ctx) {
  if (a.c === 0n) return round(b, ctx);
  if (b.c === 0n) return round(a, ctx);
  const commonExponent = Math.min(a.e, b.e);
  const coefficient = a.c * tenPow(a.e - commonExponent) + b.c * tenPow(b.e - commonExponent);
  return round(decimal(coefficient, commonExponent), ctx);
}
function subtract(a, b, ctx) {
  return add(a, { c: -b.c, e: b.e }, ctx);
}
function multiply(a, b, ctx) {
  if (!a.c || !b.c) return decimal(0n);
  return round(decimal(a.c * b.c, a.e + b.e), ctx);
}
function divide(a, b, ctx) {
  if (b.c === 0n) throw new CalculationError('Divisione per zero non consentita.');
  if (a.c === 0n) return decimal(0n);
  const negative = (a.c < 0n) !== (b.c < 0n);
  const numerator = a.c < 0n ? -a.c : a.c;
  const denominator = b.c < 0n ? -b.c : b.c;
  // More than four guard digits avoid double rounding at 40 digits.
  const scale = (ctx.precision ?? PRECISION) + 6 + Math.max(0, digits(denominator) - digits(numerator));
  const scaled = numerator * tenPow(scale);
  const quotient = scaled / denominator;
  const remainder = scaled % denominator;
  return round(decimal(negative ? -quotient : quotient, a.e - b.e - scale), ctx, remainder !== 0n);
}
function toPowerInteger(value) {
  if (value.c === 0n) return 0;
  if (value.e < 0) {
    throw new CalculationError('Sono supportate solo potenze con esponente intero.');
  }
  if (adjustedExponent(value) > 3) {
    throw new CalculationLimitError(`Esponente troppo grande (massimo ±${MAX_POWER_EXPONENT}).`);
  }
  const n = value.c * tenPow(value.e);
  if (n > BigInt(MAX_POWER_EXPONENT) || n < -BigInt(MAX_POWER_EXPONENT)) {
    throw new CalculationLimitError(`Esponente troppo grande (massimo ±${MAX_POWER_EXPONENT}).`);
  }
  return Number(n);
}
function power(base, exponent, ctx) {
  const n = toPowerInteger(exponent);
  if (base.c === 0n && n <= 0) {
    throw new CalculationError('Zero elevato a zero o a esponente negativo non è definito.');
  }
  // Keep guard digits while exponentiating: repeatedly rounding to 40 digits
  // would accumulate avoidable error, especially for large negative powers.
  const work = { precision: PRECISION + 16, approximate: false };
  let remaining = Math.abs(n);
  let result = decimal(1n);
  let factor = base;
  while (remaining > 0) {
    if (remaining % 2 === 1) result = multiply(result, factor, work);
    remaining = Math.floor(remaining / 2);
    if (remaining > 0) factor = multiply(factor, factor, work);
  }
  if (n < 0) result = divide(decimal(1n), result, work);
  if (work.approximate) ctx.approximate = true;
  return round(result, ctx);
}
function integerSqrt(n) {
  if (n < 0n) throw new CalculationError('La radice quadrata di un numero negativo non è reale.');
  if (n < 2n) return n;
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  while (true) {
    const next = (x + n / x) >> 1n;
    if (next >= x) return x;
    x = next;
  }
}
function sqrt(value, ctx) {
  if (value.c < 0n) throw new CalculationError('La radice quadrata di un numero negativo non è reale.');
  if (value.c === 0n) return decimal(0n);
  let coefficient = value.c;
  let exponent = value.e;
  if (exponent % 2 !== 0) {
    coefficient *= 10n;
    exponent -= 1;
  }
  const scale = Math.max(0, PRECISION + 6 - Math.ceil(digits(coefficient) / 2));
  const squared = coefficient * tenPow(2 * scale);
  const root = integerSqrt(squared);
  return round(decimal(root, exponent / 2 - scale), ctx, root * root !== squared);
}

function tokenize(expression) {
  if (typeof expression !== 'string') throw new ExpressionError('L’espressione deve essere una stringa.');
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    throw new CalculationLimitError(`Espressione troppo lunga (max ${MAX_EXPRESSION_LENGTH} caratteri).`);
  }
  const normalized = expression.replace(/[×]/g, '*').replace(/[÷]/g, '/').replace(/[−–]/g, '-');
  const tokens = [];
  const numberPattern = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  let index = 0;
  while (index < normalized.length) {
    const char = normalized[index];
    if (/\s/.test(char)) { index++; continue; }
    numberPattern.lastIndex = index;
    const match = numberPattern.exec(normalized);
    if (match) {
      if ((match[0].match(/\d/g) || []).length > 100) {
        throw new CalculationLimitError('Numero troppo lungo (max 100 cifre per numero).');
      }
      tokens.push({ type: 'number', text: match[0], position: index });
      index += match[0].length;
    } else if (normalized.startsWith('sqrt', index)) {
      tokens.push({ type: 'sqrt', position: index });
      index += 4;
    } else if (char === '√') {
      tokens.push({ type: 'sqrt', position: index });
      index++;
    } else if ('+-*/^()'.includes(char)) {
      tokens.push({ type: char, position: index });
      index++;
    } else {
      throw new ExpressionError(`Carattere non valido alla posizione ${index + 1}: ${char}.`);
    }
    if (tokens.length > MAX_TOKENS) {
      throw new CalculationLimitError(`Troppi elementi (max ${MAX_TOKENS}).`);
    }
  }
  tokens.push({ type: 'end', position: normalized.length });
  return tokens;
}

class Parser {
  constructor(tokens, ctx) {
    this.tokens = tokens;
    this.index = 0;
    this.depth = 0;
    this.ctx = ctx;
  }
  get current() { return this.tokens[this.index]; }
  eat(type) { if (this.current.type === type) { this.index++; return true; } return false; }
  require(type, message) { if (!this.eat(type)) throw new ExpressionError(message); }
  parse() {
    if (this.current.type === 'end') throw new ExpressionError('Inserisci un’espressione.');
    const result = this.expression();
    if (this.current.type !== 'end') {
      throw new ExpressionError(`Operatore mancante o parentesi non valida alla posizione ${this.current.position + 1}.`);
    }
    return checkRange(result);
  }
  expression() {
    let value = this.term();
    while (this.current.type === '+' || this.current.type === '-') {
      const op = this.current.type; this.index++;
      const rhs = this.term();
      value = op === '+' ? add(value, rhs, this.ctx) : subtract(value, rhs, this.ctx);
    }
    return value;
  }
  term() {
    let value = this.unary();
    while (this.current.type === '*' || this.current.type === '/') {
      const op = this.current.type; this.index++;
      const rhs = this.unary();
      value = op === '*' ? multiply(value, rhs, this.ctx) : divide(value, rhs, this.ctx);
    }
    return value;
  }
  unary() {
    if (this.eat('+')) return this.unary();
    if (this.eat('-')) {
      const value = this.unary();
      return { c: -value.c, e: value.e };
    }
    return this.power();
  }
  power() {
    let value = this.primary();
    if (this.eat('^')) value = power(value, this.unary(), this.ctx);
    return value;
  }
  primary() {
    const token = this.current;
    if (this.eat('number')) return parseDecimal(token.text);
    if (this.eat('sqrt')) {
      this.require('(', 'Dopo sqrt serve una parentesi aperta: sqrt(...).');
      return sqrt(this.nested(), this.ctx);
    }
    if (this.eat('(')) return this.nested();
    if (token.type === 'end') throw new ExpressionError('Espressione incompleta: manca un numero.');
    throw new ExpressionError(`Atteso un numero o '(' alla posizione ${token.position + 1}.`);
  }
  nested() {
    this.depth++;
    if (this.depth > MAX_NESTING) throw new CalculationLimitError(`Troppe parentesi annidate (max ${MAX_NESTING}).`);
    try {
      const result = this.expression();
      this.require(')', 'Manca una parentesi chiusa “)”.');
      return result;
    } finally { this.depth--; }
  }
}

/** Returns { value: string, approximate: boolean }, never Number/Infinity/NaN. */
export function calculate(expression) {
  const ctx = { approximate: false };
  const value = new Parser(tokenize(expression), ctx).parse();
  return { value: formatDecimal(value), approximate: ctx.approximate };
}

function formatDecimal(value) {
  if (value.c === 0n) return '0';
  const negative = value.c < 0n ? '-' : '';
  const coefficient = (value.c < 0n ? -value.c : value.c).toString();
  const adjusted = adjustedExponent(value);
  let fixed = '';
  if (adjusted >= -6 && adjusted <= 15) {
    if (value.e >= 0) {
      fixed = negative + coefficient + '0'.repeat(value.e);
    } else {
      const dotIndex = coefficient.length + value.e;
      fixed = dotIndex > 0
        ? negative + coefficient.slice(0, dotIndex) + '.' + coefficient.slice(dotIndex)
        : negative + '0.' + '0'.repeat(-dotIndex) + coefficient;
    }
    if (fixed.length <= 44) return fixed;
  }
  const mantissa = coefficient.length === 1 ? coefficient : coefficient[0] + '.' + coefficient.slice(1);
  return negative + mantissa + 'e' + (adjusted >= 0 ? '+' : '') + adjusted;
}
