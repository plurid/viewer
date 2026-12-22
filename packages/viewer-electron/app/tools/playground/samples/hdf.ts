import { inflateSync } from 'node:zlib';
import type { Sample } from '@tools/playground/types';
import { sample } from './documents';

// Independent files made with h5py and SciPy. Each holds a small numeric matrix or cube.
const data = {
  h5: 'eNrtVz9LAzEUf7lr9ayttKi1iGjdBMFBHYqLFW0pCFVUxMl6tDlaOP/QXsXNLkL9AOrk4uTmVzicBAdXR7+Au1tNLknrBSpFF8H8hnu8vzmSHy95l7m1bCQ0HgIKw4AAROErWhzvcb8u/AdcIi6bXN5rwo48X4LbY7y+HLezlcnQ6JYEsc5bkEkDFP4jcpmVTSr3uC5Y+qT547IVbJe+8DH3y3W78TenM70c7I2/KUPxV/G3w1/Bp2bQH7eDD09w1XTqVezrq+kfrrud31ijDBa8S+r+fi3zWKFbHwixPUNCTzGpM4NoQ0Lqki7bddJHaGZ0QPhYXwmSk6J2Tde8woOw6elIF3UMryPVynXLsnG7LuL2ErZs08HkHu+sQ0FinWIZVxfmRR9KMr8WaAx0KKHxX2x31SjPd0f9F73Mq5l+xZGfgN4biGy3fG8kesx3+btMOp6ueI3LvP6etwoKCgoKCgoKCgoKfwdhmOHv+D4yixlQP6o4NaIPI/a2F+/79XY8n1vJZBkm8YVsxbZ3TbuO+bxn+OdRkX/bEvnpdv4IyTdLpcKxZdWww/yx5BSfPZMwZsDYuTyXNJqr/joRr06taNq4YJlF57jaUx2AZfo52y8efLy4rvu0eHNxFYHwHXq4nn2epnZAp0P5uaNJgEdYmgjFE58XRo8U',
  nc4: 'eNrtWr1v00AUv7OT1E2/UkGbgBCEiVZICEEHhCrRKHFpRepWTYWYSK3YViO5aZU4qAMSHUAqGwNfCwtTmVgYGBgixFCJgX+GgQGp2Ll3rn2Nk6pIFRXvN+R879579/W7k9+Ln88VZoeS55PEg6KQGEmRIPYBHybDdd6+CiWFcgfKXYnLabstA/JR8C/qrSyrqqe9L4D3cz3GSoUg/kfMqbklr3zA+QDlnhTWc6C0dfZkb9QYv8z1TbOuO826GeLrRI9+KUkyXcrrjMmUMgHvnpeyy2+vJeUSlVE22/6Nu8z15JIkUcZj5kemW/FOzB6EGVKScFsUki/mSiW3fsbzHRh/YX5B1Urzi1q5lM8VVdduAuzibTstt6ASsJMCdnydUnAeP/Wx+owgn77C6i2Ql7TFAnVnluV+ehxIfptsx7vr8fvhbaK7Hu8uK59+TtMT4deLxEnxKxaw4+eP8+hnBL9+C/w66rrI/nocd112+/hKnOi6wH3E5z+ldF6XLxOd10Vqj/EW1IfdZ4WUNdOpGNZUobpeNTqsARV4d1x7+pf2ku9nQNhb8CdHcZ50lft738/bUuG9l9neD5Alxi2Z+1HabyeNtaZl2WZgfExumJZLYxPmwvrx4Oo6lTWzfvMGP1lsnrIUe9of3io5MFx/b7+NsfoWPXj3oa6a+O6TOeI98hjezcaEfYrCy8nD91C39UYgEAgEAoFAIBD/Dg5iTxazNmtVp+HFnpTH0gz3DsVvAyx+m63a9n3dbpoQpyjhOIrbv9vn9jO+/VnXXjeM8oZlNUxIKo1mL/nxX1oh6SdiXLK9kw/7GWr7aVR02yxbesXZqB/JDyF3mJ9NkI+4I84EYvPifGmFkHMwkzRkQaJyCJ50Os2eY0I9LtS9pMrd/GKRBpJcNCJHJUXIZUHOc2SxCP14hH5CkIs5tNURPCMIBAKBQCAQCAQCgUAcF4Pks593cEiGLKuz6rKq5VXIO4xLLDVg6I7uJ0e6gOcnjOq6WWtU4UuB3t+8pYjwfzvkN8T/7cVvdU7r+OkpHz/PB209rKz++tFqtfam3jx7NUQG39OPr69+v+zJCX00rF2rXSTkK7l9ITme+QOeNuOC',
  mat: 'eNrzdQzxcXRSMNUzUPB1DNFNy8xJ1VEIyEksScsvyrVSCMtMLU8t0lFwLkpNLElNUUiqVAhOzgyoVKAEMMAAo6cvP5CyA+KKOY+TExJOMCSZKTxruKRwgOupMaOhsYCx09MiYe8uI20JCYvGHGY2iR8J/AtZZRYwBUSxeBU7ZHKyM5irs6mCTNGGm7IBbApDkh4bR0LrJ8mJBh46hssVlAU9jI0NDJcwZDKYxTA9Bmkxh2spgGoRg2hpnMHvs9lgypKwKRwOPzV/clX+VOVaKbry5FLVlTw8DI0q7HtA2h3g2jmQbGRNklNIY0pK0+Bl6uHR4XnambpSwZBzA4d0QB+zxinWKcnsq56yvHqaxsCQa8a0BADkK2WP',
};
export function numericFile(kind: keyof typeof data) {
  return inflateSync(Buffer.from(data[kind], 'base64'));
}

export function hdfSamples(): Sample[] {
  return (['h5', 'hdf5', 'nc4', 'mat'] as const).map((format) => {
    const mat = format === 'mat';
    return sample(
      'previews/arrays/' + (mat ? 'Matrices.' : 'Temperature.') + format,
      [format],
      mat ? 'MATLAB arrays' : 'Compressed temperature data',
      mat
        ? 'Numeric matrices, a text variable and a cube.'
        : 'Two calibrated slices in kelvin, with one missing reading.',
      numericFile(format === 'hdf5' ? 'h5' : format),
    );
  });
}
