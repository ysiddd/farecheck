// GitHub Pages can serve byte ranges. During offline installation, fetch the
// large OCR assets in bounded requests and store the complete responses.
if (self.location.hostname.endsWith('.github.io')) {
  const networkFetch = self.fetch.bind(self)
  const ocrFiles = new Set(
    ['./ocr/core.js', './ocr/eng.traineddata.gz'].map(
      (file) => new URL(file, self.location.href).pathname,
    ),
  )

  self.fetch = async (resource, options) => {
    const request = new Request(resource, options)
    const url = new URL(request.url)
    if (
      request.method !== 'GET' ||
      url.origin !== self.location.origin ||
      !ocrFiles.has(url.pathname)
    ) {
      return networkFetch(resource, options)
    }

    const isCore = url.pathname.endsWith('/ocr/core.js')
    if (isCore) url.pathname += '.gz'
    function decodeCore(body) {
      return new Response(body.pipeThrough(new DecompressionStream('gzip')), {
        headers: { 'Content-Type': 'text/javascript' },
      })
    }

    const size = 128 * 1024
    function getPart(start, end) {
      const headers = new Headers(request.headers)
      headers.set('Range', 'bytes=' + start + '-' + end)
      return networkFetch(url.href, { headers, cache: request.cache, signal: request.signal })
    }

    const first = await getPart(0, size - 1)
    if (first.status !== 206) return isCore && first.ok ? decodeCore(first.body) : first

    const total = Number(first.headers.get('Content-Range')?.split('/')[1])
    const contentType = first.headers.get('Content-Type') || 'application/octet-stream'
    if (!Number.isInteger(total) || total <= 0 || total > 5 * 1024 * 1024) {
      throw Error('Invalid OCR asset size')
    }
    const parts = [await first.arrayBuffer()]
    if (parts[0].byteLength !== Math.min(size, total)) throw Error('Incomplete OCR download')

    for (let offset = size; offset < total; offset += size * 6) {
      const starts = Array.from({ length: 6 }, (_, i) => offset + i * size).filter((n) => n < total)
      const batch = await Promise.all(
        starts.map(async (start) => {
          const end = Math.min(total, start + size) - 1
          const part = await getPart(start, end)
          if (
            part.status !== 206 ||
            part.headers.get('Content-Range') !== `bytes ${start}-${end}/${total}`
          ) {
            throw Error('Invalid OCR asset range')
          }
          const body = await part.arrayBuffer()
          if (body.byteLength !== end - start + 1) throw Error('Incomplete OCR download')
          return body
        }),
      )
      parts.push(...batch)
    }

    const body = new Blob(parts)
    return isCore
      ? decodeCore(body.stream())
      : new Response(body, { headers: { 'Content-Type': contentType } })
  }
}
