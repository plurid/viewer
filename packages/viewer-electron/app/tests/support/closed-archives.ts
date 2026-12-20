/**
 * Small archives a password closes, and the first bytes of two volumes of a split one. Each holds
 * `a.txt` ("alpha text") and `b.txt` ("beta text") unless said otherwise; the password, which no
 * test uses, was "secret".
 *
 * Made with `zip -P` (Info-ZIP 3.0), `rar a -p`, `rar a -hp` and `rar a -v64k` (RAR 7.22), and
 * py7zr 1.x (`password=`, and `header_encryption=True` for the list of files).
 */
const bytes = (base64: string) => Buffer.from(base64, 'base64');

export const closedArchives = {
  /** ZIP: both files encrypted. */
  zip: bytes(
    'UEsDBAoACQAAALxblF1sCwgZFwAAAAsAAAAFABwAYS50eHRVVAkAAxSgJ2sUoCdrdXgLAAEE9QEAAAQAAAAACliIulWfqRb5nKDN5GnnVhwmXsRa9MZQSwcIbAsIGRcAAAALAAAAUEsDBAoACQAAALxblF3niNXTFgAAAAoAAAAFABwAYi50eHRVVAkAAxSgJ2sUoCdrdXgLAAEE9QEAAAQAAAAARHQlzFjLaNE8CYMQHGWACDkgd2ab5lBLBwjniNXTFgAAAAoAAABQSwECHgMKAAkAAAC8W5RdbAsIGRcAAAALAAAABQAYAAAAAAABAAAApIEAAAAAYS50eHRVVAUAAxSgJ2t1eAsAAQT1AQAABAAAAABQSwECHgMKAAkAAAC8W5Rd54jV0xYAAAAKAAAABQAYAAAAAAABAAAApIFmAAAAYi50eHRVVAUAAxSgJ2t1eAsAAQT1AQAABAAAAABQSwUGAAAAAAIAAgCWAAAAywAAAAAA',
  ),
  /** ZIP: `a.txt` open, `b.txt` encrypted. */
  zipMixed: bytes(
    'UEsDBAoAAAAAALxblF1sCwgZCwAAAAsAAAAFABwAYS50eHRVVAkAAxSgJ2sUoCdrdXgLAAEE9QEAAAQAAAAAYWxwaGEgdGV4dApQSwMECgAJAAAAvFuUXeeI1dMWAAAACgAAAAUAHABiLnR4dFVUCQADFKAnaxSgJ2t1eAsAAQT1AQAABAAAAAAQ8LtEJpmNNzEdChdxjIXwrvgRDyhdUEsHCOeI1dMWAAAACgAAAFBLAQIeAwoAAAAAALxblF1sCwgZCwAAAAsAAAAFABgAAAAAAAEAAACkgQAAAABhLnR4dFVUBQADFKAna3V4CwABBPUBAAAEAAAAAFBLAQIeAwoACQAAALxblF3niNXTFgAAAAoAAAAFABgAAAAAAAEAAACkgUoAAABiLnR4dFVUBQADFKAna3V4CwABBPUBAAAEAAAAAFBLBQYAAAAAAgACAJYAAACvAAAAAAA=',
  ),
  /** RAR 5, nothing encrypted. */
  rarOpen: bytes(
    'UmFyIRoHAQAzkrXlCgEFBgAFAQGAgAD4GTadIwIDC4sABIsApIMCbAsIGYAAAQVhLnR4dAoDExSgJ2v1EvwUYWxwaGEgdGV4dArwYccZIwIDC4oABIoApIMC54jV04AAAQViLnR4dAoDExSgJ2sCbP0UYmV0YSB0ZXh0Ch13VlEDBQQA',
  ),
  /** RAR 5: both files encrypted, their names readable. */
  rar: bytes(
    'UmFyIRoHAQAzkrXlCgEFBgAFAQGAgABNlCDuVAIDPKAABIsApIMCnz8Yf4ADAQVhLnR4dDABAAMPZQzmPTtCm0wplVH3GSRJPi79ktKiO4uVUHaZc6KnC60VGW+vZ8uC1LSCn/gKAxMUoCdr9RL8FNz3PRYcgIF5XvrkxlCKU9v0LbB2w1zaGGZNXFaeWhOUPgbzmFQCAzygAASKAKSDAgwNMumAAwEFYi50eHQwAQADD2UM5j07QptMKZVR9xkkST4x+XQc3n279mUKufnrBwKBFRlvr2fLgtS0gp/4CgMTFKAnawJs/RRai8xsQ7nkqyLdtrhr0S/0tZzgvCqClFsnu6YnkEwQYx13VlEDBQQA',
  ),
  /** RAR 5: `a.txt` open, `b.txt` encrypted. */
  rarMixed: bytes(
    'UmFyIRoHAQAzkrXlCgEFBgAFAQGAgABxAuWJIQIDCwsEC6SDAmwLCBmAAAEFYS50eHQKAxMUoCdr9RL8FGFscGhhIHRleHQKLMP0VFQCAzygAASKAKSDAjeX44SAAwEFYi50eHQwAQADD3NsB8GSa74BturcRpNJKk6Ch3lRVJ651EJpKLtlaEaqkPBzo2wtJDTZWB/eCgMTFKAnawJs/RSvY+EvjqqeIKD3yFccdouWT/mocTB9wkgNIFcciclfax13VlEDBQQA',
  ),
  /** RAR 5: the headers, and so the names, encrypted with the files. */
  rarHeaders: bytes(
    'UmFyIRoHAQD2bPhYIQQAAAEPG516vH9HaI2/Mu6yy4+LRmTDKrJhwxbLf3L+DzZuY4n9VL/FhqPcj0ak0di+fRbOOzOmA6o1HXl6h7mKBvhQgS98hxUba9DaLdg18Huv2q4MEi+GrsIQaOaQYsjqIHz8J3Wb/AODTgswqbHxvHhW8oUsEpCrJDS431Nhz/0l22qRk62SgDtbQi2IE6qtoK1K7MIdn7aV9O8lKk17g5Ugg2HOIu8XajvyK/qnEyyir/5a2k7tAlWUVLF9PhcKafGc/IkNXTKujQDuyGFDO/7EokwD6tr9IPQmmMKJ6fUiuEp4EMEDo+vbkIQB6XQqMv0RAv1R45GGrVS3BscUfwOxZWhjLT8SMk531ALhM6vby7fEWd3/V3CiiIradcNFGodebOEaHyktov6dLUChhOv1SdnCNnaiGoiA9a2/Vp666XKSPb3MeJ9yUtX7qM9d9lBGXyLqlW6YFngX2fo1eR9FmHQnnvlLOBKJE+d3to3SvAkySscF4LE7PCHcsXU=',
  ),
  /** The first 40 bytes of the first and second volumes of a RAR 5 archive split at 64 KB. */
  rarFirstVolume: Buffer.from(
    '526172211a0701004911dd490c010508010701019fff838000054154572702130be2fe0304e0a712',
    'hex',
  ),
  rarSecondVolume: Buffer.from(
    '526172211a070100a6b3b6570d01050803010701019fff838000909ef76727021b0be1fe0304e0a7',
    'hex',
  ),
  /** 7-Zip: both files encrypted, their names readable. */
  sevenZip: bytes(
    'N3q8ryccAATczeaOngAAAAAAAAAVAAAAAAAAAHkCMGDRs7MXu1t/VNESfj5rMwodnNdRf/eL+B57Z3DVyEPgUOAAhAB2XQAAgTMHrg/QDv4Xy9WXp4FYqBNg9Oqf0PoTQh41iNUXhJpfZguuq6Bj7e1h6cZSgBGqkje1/8cbxs0S8uJ5zM47CPj3y7LaowXCxCynlHqsLRQGkj7EfhcmhM2LXD8X3z+MPzs8A3tRXdzYOxu+/93G1GA+AAAAABcGIAEJfgAHCwEAASEhARgMgIUAAA==',
  ),
  /** 7-Zip: `a.txt` alone, the list of files encrypted with it. */
  sevenZipHeaders: bytes(
    'N3q8ryccAATNOuCMgAAAAAAAAAAoAAAAAAAAAISEnKn/lk36IE2RGcRl+wo92kpAy8gCUSnpmuWul0wQ1srGzoHhtYcG5mK+XEtU+tgCWrAsOYnZCMlCslO2xSEgirL7AYS7V0sJC4XL6xbTJpkBaCOMeR8btNKffVzDGhhP+4vQnTFOl9XS8VL4+mzhWI8dBS1VKd3K8oxh1CO/1cBZjRcGEAEJcAAHCwEAASQG8QcBElMP8zYSW0fCXgvMHje3b2MrGgxlAAA=',
  ),
} as const;

/** A ZIP end record that counts `disks` earlier parts: what closes the last part of a split ZIP. */
export function zipEndOnDisk(disks: number): Buffer {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(disks, 4);
  end.writeUInt16LE(disks, 6);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(2, 10);
  return end;
}
