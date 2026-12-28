const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (bytes: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const numbers = (...list: [value: number, size: 2 | 4][]) => {
  const view = new DataView(new ArrayBuffer(list.reduce((n, x) => n + x[1], 0)));
  let at = 0;
  for (const [value, size] of list) { if (size === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true); at += size; }
  return view.buffer;
};

/** A ZIP file made in the browser, without compression: photos and PDFs are already compressed. Keep one under 4 GB. */
export function makeZip() {
  const parts: BlobPart[] = [], index: BlobPart[] = [];
  const now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, day = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate();
  let size = 0, indexSize = 0, count = 0;
  return {
    get size() { return size; },
    async add(name: string, content: Blob) {
      const path = new TextEncoder().encode(name), crc = crc32(new Uint8Array(await content.arrayBuffer()));
      const head: [number, 2 | 4][] = [[20, 2], [0x0800, 2], [0, 2], [time, 2], [day, 2], [crc, 4], [content.size, 4], [content.size, 4], [path.length, 2], [0, 2]]; // 0x0800: the name is UTF-8
      parts.push(numbers([0x04034b50, 4], ...head), path, content);
      index.push(numbers([0x02014b50, 4], [20, 2], ...head, [0, 2], [0, 2], [0, 2], [0, 4], [size, 4]), path);
      size += 30 + path.length + content.size; indexSize += 46 + path.length; count++;
    },
    finish: () => new Blob([...parts, ...index, numbers([0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [indexSize, 4], [size, 4], [0, 2])], { type: 'application/zip' }),
  };
}
