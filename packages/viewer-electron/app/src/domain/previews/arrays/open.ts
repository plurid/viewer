import type { PreviewBytes } from '@/domain/previews/data/bytes';
import type { GridSeries } from './grid';
import { numpy, numpyArchive } from './numpy';
import { fits } from './fits';
import { netcdf } from './netcdf';
import { dicom } from './dicom';
import { nifti } from './nifti';

export function openArray(source: PreviewBytes, extension: string): Promise<GridSeries[]> {
  switch (extension.toLowerCase()) {
    case 'npy':
      return numpy(source);
    case 'npz':
      return numpyArchive(source);
    case 'h5':
    case 'hdf5':
      return import('./hdf').then(({ hdf }) => hdf(source, 'HDF5'));
    case 'mat':
      return import('./mat-file').then(({ matlab }) => matlab(source));
    case 'nc4':
      return import('./hdf').then(({ hdf }) => hdf(source, 'NetCDF-4'));
    case 'nc':
    case 'cdf':
    case 'netcdf':
      return source
        .read(0, Math.min(8, source.size))
        .then(async (head) =>
          head[0] === 137 ? (await import('./hdf')).hdf(source, 'NetCDF-4') : netcdf(source),
        );
    case 'fits':
    case 'fts':
    case 'fit':
      return fits(source);
    case 'dcm':
    case 'dicom':
      return dicom(source);
    case 'nii':
    case 'nii.gz':
    case 'gz':
      return nifti(source);
    default:
      throw new Error('Unknown array.');
  }
}
