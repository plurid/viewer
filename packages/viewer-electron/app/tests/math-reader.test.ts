import { expect, it } from 'vitest';
import { readMath } from '../src/domain/previews/math/document';
import { mathTree } from '../src/domain/previews/math/notation';

it('catalogues labeled, display and inline mathematics with original line numbers, while ignoring comments and verbatim text', () => {
  const text = String.raw`\documentclass{article}
\title{Curves}
\begin{document}
\section{Growth}
% $x$
Price \$20 and $x^2$.
\begin{equation}\label{eq:growth}
y=2x^2+1
\end{equation}
\begin{verbatim}
$10$
\end{verbatim}
\[ \int_0^1 x\,dx = \frac{1}{2} \]
\end{document}`;
  const result = readMath(text, 'tex');
  expect(result.title).toBe('Curves');
  expect(result.items.map((item) => item.line)).toEqual([6, 7, 13]);
  expect(result.items[1]).toMatchObject({
    heading: 'Growth',
    label: 'eq:growth',
    source: 'y=2x^2+1',
  });
  expect(JSON.stringify(mathTree(result.items[2]!.source, 'tex'))).toContain('mfrac');
});
it('keeps multiline alignments and individual equation sources intact', () => {
  const input = String.raw`\begin{align*}
 x&=y+1 \\
 y&=\sqrt{3}
\end{align*}
$$\sum_{n=1}^N n$$`;
  const { items } = readMath(input, 'latex');
  expect(items).toHaveLength(2);
  expect(JSON.stringify(mathTree(items[0]!.source, 'tex'))).toContain('mtable');
  expect(items[1]?.source).toContain('sum');
});
it('displays safe MathML and refuses external, interactive or unbounded notation', () => {
  expect(
    mathTree(
      '<math xmlns="http://www.w3.org/1998/Math/MathML"><msqrt><mi>x</mi></msqrt></math>',
      'mathml',
    )?.name,
  ).toBe('math');
  for (const source of [
    '<math><script>alert()</script></math>',
    '<math><mi href="https://invalid.example">x</mi></math>',
    '<!DOCTYPE math [<!ENTITY file SYSTEM "file:///x">]><math><mi>&file;</mi></math>',
    '<math><annotation-xml><svg/></annotation-xml></math>',
    '<math><mi style="background:url(https://invalid.example)">x</mi></math>',
  ])
    expect(mathTree(source, 'mathml')).toBeUndefined();
  for (const tex of [
    String.raw`\input{other}`,
    String.raw`\href{https://invalid.example}{hi}`,
    String.raw`\includegraphics{x}`,
    String.raw`\def\a{\a}\a`,
    'x'.repeat(5000),
  ])
    expect(mathTree(tex, 'tex')).toBeUndefined();
});
it('keeps source exploration bounded even with unclosed formulas', () => {
  expect(readMath('$x$ '.repeat(4000), 'tex').limited).toBe(true);
  expect(readMath('The price was \\$10.', 'tex').items).toHaveLength(0);
  expect(readMath('\\[ x', 'tex').incomplete).toBe(true);
});
