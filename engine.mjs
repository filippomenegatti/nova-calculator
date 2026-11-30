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
  if (exponent.e < 0) return fractionalPower(base, exponent, ctx);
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

// ---- Scientific functions: BigInt fixed-point with guard digits (FW decimals) ----
const FW = 100;
const FS = 10n ** BigInt(FW);
const GUARD = 25;
const GUARD_SCALE = 10n ** BigInt(GUARD);
const BIG_SCALE = 10n ** BigInt(FW + GUARD);
const MAX_ROOT_INDEX = 100;
const MAX_FACTORIAL = 3249;
const MAX_EXP_ARGUMENT = 25000n;
const MAX_RADIANS_EXPONENT = 15;
const cache = {};
const lazy = (key, build) => (cache[key] ??= build());

function floorDiv(a, b) {
  let q = a / b;
  if (a % b !== 0n && (a < 0n) !== (b < 0n)) q -= 1n;
  return q;
}
function roundDiv(a, b) { return floorDiv(2n * a + b, 2n * b); }
function toFixed(value, places) {
  const shift = value.e + places;
  return shift >= 0 ? value.c * 10n ** BigInt(shift) : value.c / 10n ** BigInt(-shift);
}
function trim(value, keep = FW) {
  const extra = digits(value.c) - keep;
  return extra > 0 ? decimal(value.c / 10n ** BigInt(extra), value.e + extra) : value;
}
function fromFixed(fixed, ctx) {
  if (fixed === 0n) return decimal(0n);
  return round(trim(decimal(fixed, -FW)), ctx, true);
}
function toInteger(value, max, label) {
  if (value.c === 0n) return 0;
  if (value.e < 0) throw new CalculationError(`${label} deve essere un numero intero.`);
  if (adjustedExponent(value) > 6) throw new CalculationLimitError(`${label} fuori dai limiti (massimo ±${max}).`);
  const n = value.c * tenPow(value.e);
  if (n > BigInt(max) || n < -BigInt(max)) throw new CalculationLimitError(`${label} fuori dai limiti (massimo ±${max}).`);
  return Number(n);
}

function atanInverse(n, scale) {
  const bn = BigInt(n);
  const n2 = bn * bn;
  let term = scale / bn;
  let sum = term;
  let k = 1n;
  let sign = -1n;
  while (true) {
    term /= n2;
    if (term === 0n) break;
    k += 2n;
    sum += sign * (term / k);
    sign = -sign;
  }
  return sum;
}
// Machin: pi = 16 atan(1/5) - 4 atan(1/239), scaled by 10^(FW+GUARD).
const piBig = () => lazy('pi', () => {
  const scale = 10n ** BigInt(FW + GUARD + 10);
  return (16n * atanInverse(5, scale) - 4n * atanInverse(239, scale)) / 10n ** 10n;
});
function lnNearOne(x) {
  const z = (x - FS) * FS / (x + FS);
  const z2 = z * z / FS;
  let term = z;
  let sum = 0n;
  for (let k = 1n; term !== 0n; k += 2n) {
    sum += term / k;
    term = term * z2 / FS;
  }
  return 2n * sum;
}
function lnFixed(x) {
  const shift = x.toString(2).length - FS.toString(2).length;
  const m = shift >= 0 ? x >> BigInt(shift) : x << BigInt(-shift);
  return lnNearOne(m) + BigInt(shift) * ln2();
}
const ln2 = () => lazy('ln2', () => lnNearOne(2n * FS));
const ln10 = () => lazy('ln10', () => lnFixed(10n * FS));
const lnOfDecimal = (value) => lnFixed(value.c * FS) + BigInt(value.e) * ln10();

function expFromFixed(x, ctx) {
  if (x === 0n) return decimal(1n);
  if (x > MAX_EXP_ARGUMENT * FS || x < -MAX_EXP_ARGUMENT * FS) {
    throw new CalculationLimitError(`Risultato fuori intervallo (esponente massimo ±${MAX_ADJUSTED_EXPONENT}).`);
  }
  const k = roundDiv(x, ln2());
  const r = x - k * ln2();
  let term = FS;
  let sum = FS;
  for (let n = 1n; term !== 0n; n++) {
    term = term * r / FS / n;
    sum += term;
  }
  const exponent = Number(k);
  const value = exponent >= 0
    ? decimal(sum << BigInt(exponent), -FW)
    : decimal(sum * 5n ** BigInt(-exponent), -FW + exponent);
  return round(trim(value), ctx, true);
}
function exp(value, ctx) {
  return expFromFixed(toFixed(value, FW), ctx);
}
function ln(value, ctx) {
  if (value.c <= 0n) throw new CalculationError('Il logaritmo richiede un numero positivo.');
  if (value.c === 1n && value.e === 0) return decimal(0n);
  return fromFixed(lnOfDecimal(value), ctx);
}
function log10(value, ctx) {
  if (value.c <= 0n) throw new CalculationError('Il logaritmo richiede un numero positivo.');
  if (value.c === 1n) return decimal(BigInt(value.e));
  return fromFixed(lnOfDecimal(value) * FS / ln10(), ctx);
}

function trigFixed(radians) {
  const halfPi = piBig() / 2n;
  const q = roundDiv(radians, halfPi);
  const r = roundDiv(radians - q * halfPi, GUARD_SCALE);
  const r2 = r * r / FS;
  let sin = r;
  let term = r;
  for (let n = 1n; term !== 0n; n++) {
    term = -term * r2 / FS / ((2n * n) * (2n * n + 1n));
    sin += term;
  }
  let cos = FS;
  term = FS;
  for (let n = 1n; term !== 0n; n++) {
    term = -term * r2 / FS / ((2n * n - 1n) * (2n * n));
    cos += term;
  }
  switch (Number(((q % 4n) + 4n) % 4n)) {
    case 0: return [sin, cos];
    case 1: return [cos, -sin];
    case 2: return [-sin, -cos];
    default: return [-cos, sin];
  }
}
const HALF = () => decimal(5n, -1);
function exactDegrees(kind, degrees) {
  if (kind === 'tan') {
    if (degrees % (45n * BIG_SCALE) !== 0n) return null;
    const k = Number(degrees / (45n * BIG_SCALE));
    if (k % 4 === 2) throw new CalculationError('La tangente non è definita per questo angolo.');
    return [decimal(0n), decimal(1n), null, decimal(-1n)][k % 4];
  }
  if (degrees % (30n * BIG_SCALE) !== 0n) return null;
  const k = (Number(degrees / (30n * BIG_SCALE)) + (kind === 'cos' ? 3 : 0)) % 12;
  const table = [decimal(0n), HALF(), null, decimal(1n), null, HALF(),
    decimal(0n), { c: -5n, e: -1 }, null, decimal(-1n), null, { c: -5n, e: -1 }];
  return table[k];
}
function trig(kind, value, ctx) {
  if (value.c === 0n) return decimal(kind === 'cos' ? 1n : 0n);
  let radians;
  if (ctx.angle === 'deg') {
    const full = 360n * BIG_SCALE;
    let degrees = toFixed(value, FW + GUARD) % full;
    if (degrees < 0n) degrees += full;
    const exact = exactDegrees(kind, degrees);
    if (exact) return exact;
    radians = degrees * piBig() / (180n * BIG_SCALE);
  } else {
    if (adjustedExponent(value) > MAX_RADIANS_EXPONENT) {
      throw new CalculationLimitError('Angolo troppo grande in radianti.');
    }
    radians = toFixed(value, FW + GUARD);
  }
  const [sin, cos] = trigFixed(radians);
  if (kind === 'sin') return fromFixed(sin, ctx);
  if (kind === 'cos') return fromFixed(cos, ctx);
  if (cos === 0n) throw new CalculationError('La tangente non è definita per questo angolo.');
  return fromFixed(sin * FS / cos, ctx);
}

function factorial(value, ctx) {
  const n = toInteger(value, MAX_FACTORIAL, 'Il fattoriale');
  if (n < 0) throw new CalculationError('Il fattoriale richiede un intero non negativo.');
  let product = 1n;
  for (let i = 2n; i <= BigInt(n); i++) product *= i;
  return round(decimal(product), ctx);
}
function modulo(a, b) {
  if (b.c === 0n) throw new CalculationError('Modulo per zero non consentito.');
  if (a.c === 0n) return decimal(0n);
  const common = Math.min(a.e, b.e);
  const A = a.c * tenPow(a.e - common);
  const B = b.c * tenPow(b.e - common);
  return decimal(A % B, common);
}
function integerRoot(n, k) {
  const bk = BigInt(k);
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / k) + 1);
  while (true) {
    const next = ((bk - 1n) * x + n / x ** (bk - 1n)) / bk;
    if (next >= x) return x;
    x = next;
  }
}
function nthRoot(value, n, ctx) {
  if (value.c === 0n) return decimal(0n);
  if (n === 1) return round(value, ctx);
  if (value.c < 0n) {
    if (n % 2 === 0) throw new CalculationError('La radice di indice pari di un numero negativo non è reale.');
    const root = nthRoot({ c: -value.c, e: value.e }, n, ctx);
    return { c: -root.c, e: root.e };
  }
  const shift = ((value.e % n) + n) % n;
  const coefficient = value.c * 10n ** BigInt(shift);
  const extra = Math.max(0, Math.ceil(((PRECISION + 6) * n - digits(coefficient)) / n));
  const scaled = coefficient * 10n ** BigInt(n * extra);
  const root = integerRoot(scaled, n);
  return round(decimal(root, (value.e - shift) / n - extra), ctx, root ** BigInt(n) !== scaled);
}
function root(value, index, ctx) {
  const n = toInteger(index, MAX_ROOT_INDEX, 'L’indice della radice');
  if (n < 1) throw new CalculationError('L’indice della radice deve essere almeno 1.');
  return nthRoot(value, n, ctx);
}
function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }
function fractionalPower(base, exponent, ctx) {
  if (base.c < 0n) throw new CalculationError('La potenza frazionaria di un numero negativo non è reale.');
  if (base.c === 0n) {
    if (exponent.c < 0n) throw new CalculationError('Zero elevato a esponente negativo non è definito.');
    return decimal(0n);
  }
  const denominator = tenPow(-exponent.e);
  const divisor = gcd(exponent.c < 0n ? -exponent.c : exponent.c, denominator);
  const q = denominator / divisor;
  if (q <= BigInt(MAX_ROOT_INDEX)) {
    const rooted = nthRoot(base, Number(q), ctx);
    return power(rooted, decimal(exponent.c / divisor), ctx);
  }
  const product = toFixed(exponent, FW) * lnOfDecimal(base) / FS;
  return expFromFixed(product, ctx);
}
// Constants keep extra digits so they do not inject a rounding error into later steps;
// parse() rounds the final result to PRECISION.
const constant = (name, ctx) => {
  ctx.approximate = true;
  const fixed = name === 'pi' ? roundDiv(piBig(), GUARD_SCALE) : expFromFixed(FS, { precision: FW });
  return trim(name === 'pi' ? decimal(fixed, -FW) : fixed, PRECISION + 20);
};

function tokenize(expression) {
  if (typeof expression !== 'string') throw new ExpressionError('L’espressione deve essere una stringa.');
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    throw new CalculationLimitError(`Espressione troppo lunga (max ${MAX_EXPRESSION_LENGTH} caratteri).`);
  }
  const normalized = expression.replace(/[×]/g, '*').replace(/[÷]/g, '/').replace(/[−–]/g, '-');
  const tokens = [];
  const numberPattern = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  const identifierPattern = /[A-Za-z_][A-Za-z0-9_]*/y;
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
    } else if (char === '√' || char === 'π') {
      tokens.push({ type: 'ident', name: char === '√' ? 'sqrt' : 'pi', position: index });
      index++;
    } else if (/[A-Za-z_]/.test(char)) {
      identifierPattern.lastIndex = index;
      const name = identifierPattern.exec(normalized)[0];
      tokens.push({ type: 'ident', name: name.toLowerCase(), position: index });
      index += name.length;
    } else if ('+-*/^()!%,='.includes(char)) {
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

const FUNCTIONS = new Map([
  ['sqrt', (v, ctx) => sqrt(v, ctx)],
  ['abs', (v) => ({ c: v.c < 0n ? -v.c : v.c, e: v.e })],
  ['ln', ln], ['log', log10], ['exp', exp],
  ['sin', (v, ctx) => trig('sin', v, ctx)],
  ['cos', (v, ctx) => trig('cos', v, ctx)],
  ['tan', (v, ctx) => trig('tan', v, ctx)]
]);
const CONSTANTS = new Set(['pi', 'e']);
const RESERVED = new Set([...FUNCTIONS.keys(), ...CONSTANTS, 'root', 'mod', 'ans']);
export const isValidVariableName = (name) => typeof name === 'string'
  && /^[a-z_][a-z0-9_]{0,19}$/.test(name) && !RESERVED.has(name);

const VALUE_PATTERN = /^-?(?:\d+(?:\.\d+)?)(?:e[+-]?\d+)?$/i;
function parseStoredValue(raw, label) {
  if (typeof raw !== 'string' || !VALUE_PATTERN.test(raw)) throw new ExpressionError(`${label} non disponibile.`);
  const value = parseDecimal(raw.replace('-', ''));
  return raw.startsWith('-') ? { c: -value.c, e: value.e } : value;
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
    let assigned = null;
    if (this.current.type === 'ident' && this.tokens[1].type === '=') {
      assigned = this.current.name;
      if (!isValidVariableName(assigned)) {
        throw new ExpressionError(`“${assigned}” non è un nome di variabile valido (max 20 caratteri, non riservato).`);
      }
      this.index = 2;
    }
    const result = this.expression();
    if (this.current.type !== 'end') {
      throw new ExpressionError(`Operatore mancante o parentesi non valida alla posizione ${this.current.position + 1}.`);
    }
    return { value: round(checkRange(result), this.ctx), assigned };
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
    while (true) {
      const type = this.current.type;
      const isMod = type === 'ident' && this.current.name === 'mod';
      if (type !== '*' && type !== '/' && !isMod) break;
      this.index++;
      const rhs = this.unary();
      if (isMod) value = modulo(value, rhs);
      else value = type === '*' ? multiply(value, rhs, this.ctx) : divide(value, rhs, this.ctx);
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
  postfix() {
    let value = this.primary();
    while (true) {
      if (this.eat('!')) value = factorial(value, this.ctx);
      else if (this.eat('%')) value = checkRange(decimal(value.c, value.e - 2));
      else return value;
    }
  }
  power() {
    let value = this.postfix();
    if (this.eat('^')) value = power(value, this.unary(), this.ctx);
    return value;
  }
  primary() {
    const token = this.current;
    if (this.eat('number')) return parseDecimal(token.text);
    if (this.eat('ident')) return this.identifier(token);
    if (this.eat('(')) return this.nested();
    if (token.type === 'end') throw new ExpressionError('Espressione incompleta: manca un numero.');
    throw new ExpressionError(`Atteso un numero o '(' alla posizione ${token.position + 1}.`);
  }
  identifier(token) {
    const name = token.name;
    if (name === 'root') {
      this.require('(', 'Dopo root serve una parentesi aperta: root(x, n).');
      return this.group(() => {
        const radicand = this.expression();
        this.require(',', 'root richiede due argomenti: root(x, n).');
        return root(radicand, this.expression(), this.ctx);
      });
    }
    if (FUNCTIONS.has(name)) {
      this.require('(', `Dopo ${name} serve una parentesi aperta: ${name}(...).`);
      return FUNCTIONS.get(name)(this.nested(), this.ctx);
    }
    if (CONSTANTS.has(name)) return constant(name, this.ctx);
    if (name === 'ans') return parseStoredValue(this.ctx.ans, 'Ans');
    if (this.ctx.vars && Object.hasOwn(this.ctx.vars, name)) return parseStoredValue(this.ctx.vars[name], `Variabile ${name}`);
    throw new ExpressionError(`Nome sconosciuto alla posizione ${token.position + 1}: ${name}.`);
  }
  nested() {
    return this.group(() => this.expression());
  }
  group(parseInside) {
    this.depth++;
    if (this.depth > MAX_NESTING) throw new CalculationLimitError(`Troppe parentesi annidate (max ${MAX_NESTING}).`);
    try {
      const result = parseInside();
      this.require(')', 'Manca una parentesi chiusa “)”.');
      return result;
    } finally { this.depth--; }
  }
}

/**
 * Returns { value: string, approximate: boolean, assigned?: string }, never Number/Infinity/NaN.
 * env: { angle: 'rad' | 'deg', ans: string, vars: { [name]: string } }; `name = expr` reports `assigned`.
 */
export function calculate(expression, env = {}) {
  const ctx = { approximate: false, angle: env.angle === 'deg' ? 'deg' : 'rad', ans: env.ans, vars: env.vars };
  const { value, assigned } = new Parser(tokenize(expression), ctx).parse();
  const outcome = { value: formatDecimal(value), approximate: ctx.approximate };
  if (assigned) outcome.assigned = assigned;
  return outcome;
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
