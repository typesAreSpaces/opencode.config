# Global rules

## PDFs
- Whenever a task involves reading a PDF (papers, reports, slides, anything ending in `.pdf`), use the `read_pdf` tool. Do not use bash `pdftotext`/`pdfinfo`, and do not use the `read` tool on PDF files.
- Pass the path the user gave directly to `read_pdf`; do not search the filesystem for it first.
- For long PDFs, read in chunks with `firstPage`/`lastPage` (the first call reports the total page count). If output says it was truncated, continue from the next page range.
- Use `layout: true` only when you need tables or column alignment.
- If `read_pdf` reports no extractable text, tell the user the PDF is probably scanned/image-only instead of guessing its contents.
