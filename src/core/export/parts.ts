// Pure: a page's identity (v0.3.7). Every page of a .note has a PAGEID (its
// identity, never changes) and a "rev": the address of its content in the
// append-only file, which moves only when the page is rewritten (a new
// stroke). Same PAGEID + same rev = the page is strictly unchanged.
//
// (Up to 1.3 a note could also be exported as a PDF of its pages; 1.4 no
// longer writes it. The records of the PDFs already written stay readable:
// PdfManifest, PartRec.)

export type PageKey = string; // `${PAGEID}@${rev}`; '' when unknown (never kept)

export type PartRec = {
  file: string; // file name (in the manifest's dir)
  part: number; // 1-based part number (1 for an unsplit PDF)
  start0: number; // first page, 0-based
  pages: PageKey[]; // the part's pages, in order
  at: number; // when this file was written (ms epoch)
};

export type PdfManifest = {
  dir: string; // the folder holding the parts
  scale: number; // PDF quality used
  maxMb: number; // size limit used (0 = one file)
  img?: PdfImage; // image format used (v0.3.8; absent = 'gray')
  parts: PartRec[]; // in page order
};

// How each page image is stored in the PDF (v0.3.8): lossless 8-bit gray,
// JPEG (like most scanned PDFs), or 1-bit black & white.
export type PdfImage = 'gray' | 'jpeg' | 'bw';

export const pageKeys = (
  count: number,
  ids: ReadonlyMap<number, string>,
  revs: ReadonlyMap<number, string>,
): PageKey[] =>
  Array.from({length: count}, (_, p) => {
    const id = ids.get(p) ?? '';
    const rev = revs.get(p) ?? '';
    return id !== '' && rev !== '' ? `${id}@${rev}` : '';
  });
