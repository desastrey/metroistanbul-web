// A film made picture by picture, each shown for the same time however long it took to make
// (MediaRecorder films in real time: where the page can't keep up, pictures are missing).
// The browser's own H.264 encoder (WebCodecs: Safari 16.4, Chrome 94) and an MP4 file around it.

const TICKS = 100; // of the file's clock, a picture
const KEY_EVERY = 60; // pictures: one that needs no other, to jump to
const WAITING = 4; // pictures at most on their way through the encoder

// { add(canvas), room(), finish(), close(), count }, or null where the browser can't.
export async function createFilm(width, height, fps, bitrate) {
  if (!window.VideoEncoder || !window.VideoFrame) return null;
  const config = { width, height, bitrate, framerate: fps, avc: { format: 'avc' } };
  let codec = null;
  for (const c of ['avc1.640033', 'avc1.4d0033', 'avc1.420033']) { // (high, main, baseline)
    const { supported } = await VideoEncoder.isConfigSupported({ ...config, codec: c }).catch(() => ({}));
    if (supported) {
      codec = c;
      break;
    }
  }
  if (!codec) return null;
  const samples = []; // { data, key, at: which picture it is }
  let about = null; // the decoder's settings (avcC)
  let failed = null;
  let count = 0;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key', at: Math.round((chunk.timestamp * fps) / 1e6) });
      const d = meta?.decoderConfig?.description;
      if (d) about ??= ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d.slice(0));
    },
    error(err) {
      failed = err;
    },
  });
  encoder.configure({ ...config, codec });
  return {
    get count() {
      return count;
    },
    add(canvas) {
      if (failed) throw failed;
      const frame = new VideoFrame(canvas, { timestamp: Math.round((count * 1e6) / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: count % KEY_EVERY === 0 });
      frame.close();
      count++;
    },
    // Until the encoder takes another.
    async room() {
      while (!failed && encoder.state === 'configured' && encoder.encodeQueueSize >= WAITING) await new Promise((resolve) => setTimeout(resolve, 4));
      if (failed) throw failed;
    },
    // The file, or null with nothing in it.
    async finish() {
      if (encoder.state === 'configured') await encoder.flush();
      if (encoder.state !== 'closed') encoder.close();
      if (failed) throw failed;
      return samples.length && about ? new Blob(mp4({ width, height, fps, about, samples }), { type: 'video/mp4' }) : null;
    },
    close() {
      if (encoder.state !== 'closed') encoder.close();
    },
  };
}

// ---- The MP4 file: boxes in boxes, each its length, its name and what is in it ----
const u16 = (...v) => v.flatMap((x) => [(x >> 8) & 255, x & 255]);
const u32 = (...v) => v.flatMap((x) => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
const text = (s) => [...s].map((c) => c.charCodeAt(0));
const zeros = (n) => new Array(n).fill(0);
function box(name, ...parts) {
  const size = parts.reduce((n, p) => n + p.length, 8);
  const out = new Uint8Array(size);
  out.set([...u32(size), ...text(name)]);
  let at = 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000); // (as it is: not turned)

// The parts of the file, for a Blob. samples: the encoder's pictures in its order.
export function mp4({ width, height, fps, about, samples }) {
  const scale = fps * TICKS;
  const length = samples.length * TICKS;
  const bytes = samples.reduce((n, s) => n + s.data.length, 0);
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
  // An encoder may give the pictures in another order than they are shown in.
  const moved = samples.some((s, i) => s.at !== i);
  const head = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41'));
  const picture = box('avc1', zeros(6), u16(1), zeros(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), zeros(32), u16(24, 0xffff), box('avcC', about));
  const moov = (start) => box('moov',
    box('mvhd', u32(0, 0, 0, scale, length, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, zeros(24), u32(2)),
    box('trak',
      box('tkhd', u32(3, 0, 0, 1, 0, length, 0, 0), u16(0, 0, 0, 0), MATRIX, u32(width * 65536, height * 65536)),
      box('mdia',
        box('mdhd', u32(0, 0, 0, scale, length), u16(0x55c4, 0)), // (no language)
        box('hdlr', u32(0, 0), text('vide'), zeros(12), text('Video'), [0]),
        box('minf',
          box('vmhd', u32(1, 0, 0)),
          box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
          box('stbl',
            box('stsd', u32(0, 1), picture),
            box('stts', u32(0, 1, samples.length, TICKS)),
            ...(moved ? [box('ctts', u32(0x1000000, samples.length), samples.flatMap((s, i) => u32(1, (s.at - i) * TICKS)))] : []),
            box('stss', u32(0, keys.length, ...keys)),
            box('stsc', u32(0, 1, 1, samples.length, 1)),
            box('stsz', u32(0, 0, samples.length, ...samples.map((s) => s.data.length))),
            box('stco', u32(0, 1, start)))))));
  // (Where the pictures start depends on the length of what is before them, not on its contents.)
  const before = moov(moov(0).length + head.length + 8);
  return [head, before, new Uint8Array([...u32(bytes + 8), ...text('mdat')]), ...samples.map((s) => s.data)];
}
