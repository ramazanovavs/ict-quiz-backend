'use strict';
// Расчётные вопросы недели 1 (системы счисления). Числа и ответ считает код,
// а не модель, поэтому ключ всегда верный.

const SUB = { 2: '₂', 8: '₈', 10: '₁₀', 16: '₁₆' };
const fmt = (n, b) => n.toString(b).toUpperCase() + SUB[b];
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

const BASES = {
  ru: { 2: 'двоичную', 8: 'восьмеричную', 10: 'десятичную', 16: 'шестнадцатеричную' },
  kk: { 2: 'екілік', 8: 'сегіздік', 10: 'ондық', 16: 'он алтылық' },
  en: { 2: 'binary', 8: 'octal', 10: 'decimal', 16: 'hexadecimal' }
};
const TEXT = {
  ru: {
    conv: (x, b) => `Переведите число ${x} в ${BASES.ru[b]} систему счисления.`,
    add: (x, y, b) => `Вычислите ${x} + ${y} и запишите результат в системе с основанием ${b}.`,
    sub: (x, y, b) => `Вычислите ${x} − ${y} и запишите результат в системе с основанием ${b}.`
  },
  kk: {
    conv: (x, b) => `${x} санын ${BASES.kk[b]} санау жүйесіне ауыстырыңыз.`,
    add: (x, y, b) => `${x} + ${y} өрнегін есептеп, нәтижесін негізі ${b} болатын санау жүйесінде жазыңыз.`,
    sub: (x, y, b) => `${x} − ${y} өрнегін есептеп, нәтижесін негізі ${b} болатын санау жүйесінде жазыңыз.`
  },
  en: {
    conv: (x, b) => `Convert ${x} to the ${BASES.en[b]} number system.`,
    add: (x, y, b) => `Calculate ${x} + ${y} and write the result in base ${b}.`,
    sub: (x, y, b) => `Calculate ${x} − ${y} and write the result in base ${b}.`
  }
};

function options(value, base) {
  // правдоподобные ошибки: на единицу, на основание, на соседний разряд
  const deltas = [1, -1, 2, -2, base, -base, base + 1, 1 - base, 4, -4].sort(() => Math.random() - 0.5);
  const len = value.toString(base).length;
  const pool = deltas.map((d) => value + d).filter((v) => v > 0);
  const same = pool.filter((v) => v.toString(base).length === len);
  const wrong = [...new Set([...same, ...pool])].filter((v) => v !== value).slice(0, 3);
  const all = [value, ...wrong].sort(() => Math.random() - 0.5);
  return { options: all.map((v) => fmt(v, base)), correct_index: all.indexOf(value) };
}

function makeCalc(lang, difficulty) {
  const t = TEXT[lang];
  let question, value, base, explanation;
  if (difficulty === 'easy') {
    value = rnd(17, 63);
    const from = Math.random() < 0.5 ? 2 : 10;
    base = from === 2 ? 10 : 2;
    question = t.conv(fmt(value, from), base);
    explanation = `${fmt(value, from)} = ${fmt(value, base)}`;
  } else if (difficulty === 'medium') {
    const [from, to] = [[2, 16], [16, 10], [10, 8], [8, 2], [10, 16], [16, 8]][rnd(0, 5)];
    value = rnd(70, 250);
    base = to;
    question = t.conv(fmt(value, from), base);
    explanation = [...new Set([fmt(value, from), fmt(value, 10), fmt(value, 2), fmt(value, base)])].join(' = ');
  } else {
    const [b1, b2, to] = [[16, 16, 8], [8, 2, 16], [16, 8, 2], [2, 16, 10], [8, 16, 16]][rnd(0, 4)];
    const minus = Math.random() < 0.5;
    const x = rnd(90, 230);
    const y = rnd(20, 80);
    value = minus ? x - y : x + y;
    base = to;
    question = (minus ? t.sub : t.add)(fmt(x, b1), fmt(y, b2), base);
    explanation = `${fmt(x, b1)} = ${fmt(x, 10)}; ${fmt(y, b2)} = ${fmt(y, 10)}; ${x} ${minus ? '−' : '+'} ${y} = ${value}` + (base === 10 ? '' : `; ${fmt(value, 10)} = ${fmt(value, base)}`);
  }
  return Object.assign({ week: 1, difficulty, question, explanation, source: 'calc' }, options(value, base));
}

module.exports = { makeCalc };
