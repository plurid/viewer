import type { Sample } from '@tools/playground/types';
import { sample } from './documents';

const tex = String.raw`\documentclass{article}
\title{Curves and areas}
\begin{document}
\section{Quadratic growth}
\begin{equation}\label{curve}
y=x^2-2x-3
\end{equation}
\section{Area}
\[ \int_0^1 x^2 \,dx = \frac{1}{3} \]
\end{document}
`;
const fraction =
  '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mfrac><mn>1</mn><mn>3</mn></mfrac></math>';
export function mathSamples(): Sample[] {
  return [
    sample(
      'previews/math/Curves.tex',
      ['tex'],
      'Equations and a graph',
      'Two displayed equations, with one label.',
      tex,
    ),
    ...['mml', 'mathml'].map((ext) =>
      sample(
        'previews/math/Ratio.' + ext,
        [ext],
        'Typeset fraction',
        'One third in presentation MathML.',
        fraction,
      ),
    ),
  ];
}
