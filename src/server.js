// convertsoftware: takes a phone's video file in parts, converts it, and
// hands the converted file and pictures taken from it back. It also takes
// the file of a video that is converted already and hands back pictures
// taken from it, with no conversion.
//
//   POST /add-part?upload=<64 hex>&at=<byte>&of=<bytes>&pictures=<1 to 6>[&still=<milliseconds>][&converted=1]
//        body: one part of the phone's file, as bytes; with converted=1,
//              one part of a video that is converted already
//        200 { received }         how many bytes of the file have arrived
//        409 { error: "wrong place", received }   the part does not begin where the file ends
//        409 { error: "another file" }            the upload is known with another length, number of pictures or moment of the still picture, or as the other kind of file
//        507 { error: "full" }    no room for one more upload
//   GET  /state?upload=<64 hex>
//        200 { state, received, of }, and for a converted video
//            { ..., video: { bytes, seconds, width, height }, pictures: [bytes, ...] },
//            and for one that is not converted { ..., reason }
//        state is one of: receiving, waiting, converting, done, refused, failed
//   GET  /converted?upload=<64 hex>     with a Range header: that byte range of the converted file;
//        409 { error: "not converted" } also for a file that came converted, which is not kept
//   GET  /picture?upload=<64 hex>&number=<1 to 6>     one picture, a JPEG
//   POST /delete?upload=<64 hex>        200 { deleted: true }: the upload's files are gone
//   GET  /health                        200 { status: "ok" }
//
//   404 { error: "unknown upload" }   400 { error: "bad request" }   413 { error: "too large" }
//   404 { error: "not found" }        409 { error: "not converted" }  416 for a range that the file has not
//
// One folder an upload under VIDEO_DIR: the phone's file from its first
// part on, and what is converted from it; for a file that came converted,
// that file until its pictures are taken, and the pictures. The program knows nothing of
// who sent a video: an upload is named by 32 random bytes that the caller
// made. It holds no key and no database and calls nothing.
import { randomInt } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { settings } from './settings.js';
import { canConvert, convertVideo, readVideo, takePicture } from './videos.js';

/** The names of an upload's files in its folder. */
const PHONE = 'phone-file';
const CONVERTED = 'converted.mp4';
const UNFINISHED = 'converting.mp4';
const FACTS = 'upload.json';
const OUTCOME = 'outcome.json';
const pictureName = (number) => `picture-${number}.jpg`;

/** How many pictures are taken from one video at the most: the still picture and five more. */
const PICTURES_MAX = 6;

/** The room that is left free on the disk whatever comes, in bytes. */
const SPARE_BYTES = 1_073_741_824;

const ID = /^[0-9a-f]{64}$/;
const WHOLE = /^(0|[1-9][0-9]{0,15})$/;

/** The latest moment that a caller can name for the still picture, in thousandths of a second: the longest video's length and a second. */
const STILL_MAX = (settings.maxSeconds + 1) * 1000;

/**
 * The uploads that are inside, by their id. Each is { id, dir, of,
 * pictures, still, converted, received, state, reason, video,
 * pictureBytes, touched, busy, kill }: its folder, the length of the
 * phone's file, how many pictures are wanted, the moment of the still
 * picture in thousandths of a second when the caller named one, whether
 * the file is a video that is converted already, how many bytes have arrived, where
 * it stands, why it was not converted, what the converted file is, the
 * pictures' lengths, when something last asked about it, whether a part
 * is being written at this moment, and how to end the process that works
 * on it.
 */
const uploads = new Map();
/** The uploads that wait for their conversion, the first one first, and how many are being converted. */
const waiting = [];
let converting = 0;

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

/** An answer to a request whose body is not read to its end: it closes the connection, so that what is still on its way cannot be taken for a next request. */
function sendAndClose(req, res, status, body) {
  res.setHeader('connection', 'close');
  res.once('finish', () => req.destroy());
  send(res, status, body);
}

/** Reads a request's body as bytes; null when it is longer than `max` bytes. */
async function readBody(req, max) {
  const pieces = [];
  let size = 0;
  for await (const piece of req) {
    size += piece.length;
    if (size > max) return null;
    pieces.push(piece);
  }
  return Buffer.concat(pieces);
}

const whole = (text) => (typeof text === 'string' && WHOLE.test(text) ? Number(text) : null);

/** What /state answers for an upload. */
function stateOf(upload) {
  const told = { state: upload.state, received: upload.received, of: upload.of };
  if (upload.state === 'done') return { ...told, video: upload.video, pictures: upload.pictureBytes };
  if (upload.state === 'refused' || upload.state === 'failed') return { ...told, reason: upload.reason };
  return told;
}

/** Deletes an upload's folder and forgets the upload. A process that works on it is ended first. */
async function drop(upload) {
  uploads.delete(upload.id);
  const place = waiting.indexOf(upload);
  if (place !== -1) waiting.splice(place, 1);
  upload.dropped = true;
  if (upload.kill) upload.kill();
  await rm(upload.dir, { recursive: true, force: true });
}

/**
 * Converts one upload whose phone's file is whole: ffprobe reads what the
 * file is, ffmpeg converts it, and ffmpeg takes the pictures: the still
 * picture, from the moment that the caller named or else from the video's
 * first second, and for an upload that wants more than one, the others
 * from moments picked at random. The outcome
 * is written into the upload's folder last, so that an upload whose
 * outcome is there is whole. The phone's file is deleted as soon as it is
 * converted or refused.
 *
 * A file that came converted is read by ffprobe in the same way and is
 * not converted again: the pictures are taken from the file as it is, and
 * the file is deleted as soon as they are taken, or as soon as it is
 * refused. Nothing but the pictures is kept of it.
 */
async function convert(upload) {
  const started = Date.now();
  const phone = `${upload.dir}/${PHONE}`;
  const end = async (state, more) => {
    if (upload.dropped) return;
    Object.assign(upload, { state, ...more });
    await writeFile(`${upload.dir}/${OUTCOME}`, JSON.stringify(stateOf(upload)));
    await rm(phone, { force: true });
  };
  const facts = await readVideo(phone, upload);
  if (upload.dropped) return;
  if (facts.refused) {
    console.log(`convert refused: ${upload.of} bytes, ${facts.refused}, in ${Date.now() - started} ms`);
    return end('refused', { reason: facts.refused });
  }
  if (facts.failed) {
    console.log(`convert failed: ${upload.of} bytes, ffprobe ${facts.failed}`);
    return end('failed', { reason: 'failed' });
  }
  const unfinished = `${upload.dir}/${UNFINISHED}`;
  // The file that the pictures are taken from, and what it is: the converted file, or the file itself when it came converted.
  let source = phone;
  let made = facts;
  if (!upload.converted) {
    const converted = await convertVideo(phone, unfinished, facts, upload);
    if (upload.dropped) return;
    if (!converted.ok) {
      console.log(`convert failed: ${upload.of} bytes, ${facts.kind} ${facts.width}x${facts.height} ${facts.seconds.toFixed(1)} s, ffmpeg ${converted.failed}${converted.said ? ` ("${converted.said}")` : ''}, after ${Date.now() - started} ms`);
      return end('failed', { reason: 'failed' });
    }
    // What came out is read as the phone's file was: this program believes its own ffmpeg no further than that.
    made = await readVideo(unfinished, upload);
    if (upload.dropped) return;
    if (made.refused || made.failed) {
      console.log(`convert failed: ${upload.of} bytes, the converted file is ${made.refused ?? `unread (ffprobe ${made.failed})`}`);
      return end('failed', { reason: 'failed' });
    }
    source = unfinished;
  }
  // The still picture: at the moment that the caller named, and at the end of the video's pictures when that moment lies behind it; with no moment named, at this program's own moment, which is one second into the video, or the middle of a video that is shorter than two seconds.
  const own = Math.min(1, made.seconds / 2);
  const moments = [upload.still === null ? own : Math.min(upload.still / 1000, made.pictureSeconds)];
  while (moments.length < upload.pictures) moments.push(randomInt(0, Math.max(1, Math.floor(made.seconds * 1000))) / 1000);
  const pictureBytes = [];
  for (let number = 1; number <= moments.length; number += 1) {
    const out = `${upload.dir}/${pictureName(number)}`;
    let taken = await takePicture(source, out, moments[number - 1], upload);
    if (upload.dropped) return;
    // A named moment never costs a video. Where no picture comes at it, as in the last instant of a video whose pictures lie far apart, the still picture is taken at this program's own moment.
    if (!taken.ok && number === 1 && upload.still !== null) {
      console.log(`convert: no picture at the named moment, ${moments[0].toFixed(3)} s${taken.failed ? ` (ffmpeg ${taken.failed})` : ''}: the still picture comes from ${own.toFixed(3)} s`);
      taken = await takePicture(source, out, own, upload);
      if (upload.dropped) return;
    }
    const size = taken.ok ? (await stat(out).catch(() => null))?.size ?? 0 : 0;
    if (size === 0) {
      console.log(`convert failed: ${upload.of} bytes, picture ${number} was not taken${taken.failed ? ` (ffmpeg ${taken.failed})` : ''}`);
      return end('failed', { reason: 'failed' });
    }
    pictureBytes.push(size);
  }
  // A file that came converted: the pictures are what is kept. The file itself goes with the outcome, as a phone's file does.
  if (upload.converted) {
    console.log(`pictures ok: ${upload.of} bytes, ${made.kind} ${made.width}x${made.height} ${made.seconds.toFixed(1)} s, ${pictureBytes.length} pictures in ${Date.now() - started} ms, no conversion`);
    return end('done', { video: { bytes: upload.of, seconds: Math.round(made.seconds * 1000) / 1000, width: made.width, height: made.height }, pictureBytes });
  }
  await rename(unfinished, `${upload.dir}/${CONVERTED}`);
  const bytes = (await stat(`${upload.dir}/${CONVERTED}`)).size;
  console.log(`convert ok: ${upload.of} bytes, ${facts.kind} ${facts.width}x${facts.height} ${facts.seconds.toFixed(1)} s${facts.wide ? ', wider range of brightness' : ''}${facts.sound ? '' : ', no sound'} to ${bytes} bytes ${made.width}x${made.height} ${made.seconds.toFixed(1)} s and ${pictureBytes.length} pictures in ${Date.now() - started} ms`);
  return end('done', { video: { bytes, seconds: Math.round(made.seconds * 1000) / 1000, width: made.width, height: made.height }, pictureBytes });
}

/** Takes the next waiting upload when a place is free. */
function pump() {
  while (converting < settings.workers && waiting.length > 0) {
    const upload = waiting.shift();
    converting += 1;
    upload.state = 'converting';
    convert(upload)
      .catch((err) => {
        console.log(`convert failed: ${err.message}`);
        if (!upload.dropped) Object.assign(upload, { state: 'failed', reason: 'failed' });
      })
      .finally(() => {
        converting -= 1;
        pump();
      });
  }
}

/** POST /add-part: one part of a phone's file. */
async function addPart(req, res, query) {
  const id = query.get('upload');
  const at = whole(query.get('at'));
  const of = whole(query.get('of'));
  const pictures = whole(query.get('pictures'));
  // The moment of the still picture is named or left out: null stands for the video's first second.
  const still = query.has('still') ? whole(query.get('still')) : null;
  // A file that is converted already is named so with converted=1, and with nothing else.
  const converted = query.has('converted');
  const length = whole(req.headers['content-length']);
  if (!ID.test(id ?? '') || at === null || of === null || of < 1 || pictures === null || pictures < 1 || pictures > PICTURES_MAX || length === null || length < 1) return sendAndClose(req, res, 400, { error: 'bad request' });
  if (query.has('still') && (still === null || still > STILL_MAX)) return sendAndClose(req, res, 400, { error: 'bad request' });
  if (converted && query.get('converted') !== '1') return sendAndClose(req, res, 400, { error: 'bad request' });
  if (of > settings.maxFileBytes || length > settings.maxPartBytes) return sendAndClose(req, res, 413, { error: 'too large' });
  if (at + length > of) return sendAndClose(req, res, 400, { error: 'bad request' });
  let upload = uploads.get(id);
  if (upload === undefined) {
    if (at !== 0) return sendAndClose(req, res, 409, { error: 'wrong place', received: 0 });
    if (uploads.size >= settings.uploadsInside) return sendAndClose(req, res, 507, { error: 'full' });
    // The disk has to hold the phone's file and what is converted from it, with room to spare, beside what the uploads inside have still to bring.
    const disk = await statfs(settings.videoDir);
    let owed = 0;
    for (const other of uploads.values()) if (other.state === 'receiving') owed += other.of - other.received;
    if (disk.bavail * disk.bsize - owed < of * 2 + SPARE_BYTES) {
      console.log(`convert full: ${Math.floor((disk.bavail * disk.bsize) / 1_048_576)} MB of the disk are free`);
      return sendAndClose(req, res, 507, { error: 'full' });
    }
    upload = { id, dir: `${settings.videoDir}/${id}`, of, pictures, still, converted, received: 0, state: 'receiving', reason: null, video: null, pictureBytes: null, touched: Date.now(), busy: false, kill: null, dropped: false };
    uploads.set(id, upload);
    await mkdir(upload.dir, { recursive: true });
    await writeFile(`${upload.dir}/${FACTS}`, JSON.stringify({ of, pictures, still, converted }));
  }
  upload.touched = Date.now();
  if (upload.of !== of || upload.pictures !== pictures || upload.still !== still || upload.converted !== converted) return sendAndClose(req, res, 409, { error: 'another file' });
  // A part that has arrived before is answered with where the file stands, and nothing is written: the caller goes on from there.
  if (upload.state !== 'receiving' || at < upload.received) return sendAndClose(req, res, 200, { received: upload.received });
  if (at > upload.received || upload.busy) return sendAndClose(req, res, 409, { error: 'wrong place', received: upload.received });
  upload.busy = true;
  try {
    const bytes = await readBody(req, length);
    // A part that did not arrive whole is not written: the file ends where it ended before.
    if (bytes === null || bytes.length !== length || upload.dropped) return upload.dropped ? send(res, 404, { error: 'unknown upload' }) : sendAndClose(req, res, 400, { error: 'bad request' });
    await appendFile(`${upload.dir}/${PHONE}`, bytes);
    upload.received += bytes.length;
  } finally {
    upload.busy = false;
  }
  if (upload.received === upload.of) {
    upload.state = 'waiting';
    waiting.push(upload);
    pump();
  }
  return send(res, 200, { received: upload.received });
}

/** The first and the last byte that a Range header asks for of a file of `size` bytes, or null. */
function rangeOf(header, size) {
  const m = /^bytes=([0-9]{1,15})-([0-9]{0,15})$/.exec(header ?? '');
  if (m === null) return null;
  const first = Number(m[1]);
  const last = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  return first > last ? null : [first, last];
}

/** Sends the bytes `first` to `last` of a file. */
function sendFile(res, status, file, type, first, last, more = {}) {
  res.writeHead(status, { 'content-type': type, 'content-length': last - first + 1, ...more });
  const stream = createReadStream(file, { start: first, end: last });
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

const server = http.createServer({ connectionsCheckingInterval: 1_000 }, async (req, res) => {
  try {
    const at = req.url.indexOf('?');
    const path = at === -1 ? req.url : req.url.slice(0, at);
    const query = new URLSearchParams(at === -1 ? '' : req.url.slice(at + 1));
    if (req.method === 'GET' && path === '/health') return send(res, 200, { status: 'ok' });
    if (req.method === 'POST' && path === '/add-part') return await addPart(req, res, query);
    const known = (req.method === 'GET' && ['/state', '/converted', '/picture'].includes(path)) || (req.method === 'POST' && path === '/delete');
    if (!known) return sendAndClose(req, res, 404, { error: 'not found' });
    const id = query.get('upload');
    if (!ID.test(id ?? '')) return send(res, 400, { error: 'bad request' });
    const upload = uploads.get(id);
    if (path === '/delete') {
      if (upload !== undefined) {
        await drop(upload);
        console.log(`convert deleted: ${upload.of} bytes, it was ${upload.state}`);
      }
      return send(res, 200, { deleted: true });
    }
    if (upload === undefined) return send(res, 404, { error: 'unknown upload' });
    upload.touched = Date.now();
    if (path === '/state') return send(res, 200, stateOf(upload));
    if (upload.state !== 'done') return send(res, 409, { error: 'not converted' });
    if (path === '/picture') {
      const number = whole(query.get('number'));
      if (number === null || number < 1 || number > upload.pictureBytes.length) return send(res, 400, { error: 'bad request' });
      return sendFile(res, 200, `${upload.dir}/${pictureName(number)}`, 'image/jpeg', 0, upload.pictureBytes[number - 1] - 1);
    }
    // A file that came converted is not kept: there is no converted file of this program's own to hand out.
    if (upload.converted) return send(res, 409, { error: 'not converted' });
    const size = upload.video.bytes;
    const range = rangeOf(req.headers.range, size);
    if (range === null) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return res.end();
    }
    return sendFile(res, 206, `${upload.dir}/${CONVERTED}`, 'video/mp4', range[0], range[1], { 'content-range': `bytes ${range[0]}-${range[1]}/${size}` });
  } catch (err) {
    console.log(`convert request failed: ${err.message}`);
    if (!res.headersSent) send(res, 500, { error: 'failed' });
    else res.destroy();
    return undefined;
  }
});

// A caller that sends a part too slowly is cut off. The caller is the
// masterpod, which has the whole part in its memory before it sends it.
server.requestTimeout = 60_000;
server.headersTimeout = 5_000;

/**
 * Finds the uploads that the folder holds from before this start. An
 * upload whose outcome is written is as it was. One whose phone's file
 * is whole waits for its conversion again, and one whose file is not
 * whole goes on being received. A folder that is no upload's is deleted.
 */
async function findUploads() {
  await mkdir(settings.videoDir, { recursive: true });
  for (const name of await readdir(settings.videoDir)) {
    const dir = `${settings.videoDir}/${name}`;
    try {
      if (!ID.test(name)) throw new Error('no upload');
      // A file that names no moment is the file of an upload with none, and one that does not say that its file came converted is the file of a phone's file.
      const { of, pictures, still = null, converted = false } = JSON.parse(await readFile(`${dir}/${FACTS}`, 'utf8'));
      if (!Number.isInteger(of) || of < 1 || !Number.isInteger(pictures) || pictures < 1 || pictures > PICTURES_MAX) throw new Error('no upload');
      if (still !== null && (!Number.isInteger(still) || still < 0 || still > STILL_MAX)) throw new Error('no upload');
      if (typeof converted !== 'boolean') throw new Error('no upload');
      const upload = { id: name, dir, of, pictures, still, converted, received: of, state: 'receiving', reason: null, video: null, pictureBytes: null, touched: Date.now(), busy: false, kill: null, dropped: false };
      const outcome = await readFile(`${dir}/${OUTCOME}`, 'utf8').then(JSON.parse, () => null);
      if (outcome !== null) {
        Object.assign(upload, { state: outcome.state, reason: outcome.reason ?? null, video: outcome.video ?? null, pictureBytes: outcome.pictures ?? null });
      } else {
        upload.received = (await stat(`${dir}/${PHONE}`).catch(() => ({ size: 0 }))).size;
        if (upload.received > of) throw new Error('no upload');
        await rm(`${dir}/${UNFINISHED}`, { force: true });
        if (upload.received === of) {
          upload.state = 'waiting';
          waiting.push(upload);
        }
      }
      uploads.set(name, upload);
    } catch {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

/** Deletes the uploads that nothing has asked about for KEEP_HOURS hours. */
async function sweep() {
  const before = Date.now() - settings.keepHours * 3_600_000;
  for (const upload of [...uploads.values()]) {
    if (upload.touched >= before || upload.busy) continue;
    console.log(`convert swept: ${upload.of} bytes, it was ${upload.state} and nothing asked about it for ${settings.keepHours} hours`);
    await drop(upload).catch(() => {});
  }
}

// Before it listens the program converts one second of video that it makes
// out of nothing. When that fails, ffmpeg is not there or lacks a part
// that a conversion needs, and the program ends here instead of failing
// every video.
await findUploads();
const first = `${settings.videoDir}/first-conversion.mp4`;
if (!(await canConvert(first))) {
  console.log(`convertsoftware cannot convert: ${settings.ffmpeg} is not there, or it lacks libx264 or zscale`);
  process.exit(1);
}
await rm(first, { force: true });
setInterval(() => sweep().catch(() => {}), 600_000).unref();

server.listen(settings.port, settings.host, () => {
  console.log(`convertsoftware listening on ${settings.host}:${settings.port}; videos in ${settings.videoDir}; a phone's file at most ${settings.maxFileBytes} bytes in parts of at most ${settings.maxPartBytes}, ${settings.uploadsInside} uploads inside; a video at most ${settings.maxSeconds} seconds, converted to ${settings.videoSide} pixels at ${settings.videoFrames} frames a second and ${settings.videoKilobits} kilobits a second at the most, ${settings.workers} at the same moment; ${uploads.size} uploads from before`);
  pump();
});

// A stop ends the conversions that are under way: their uploads wait again at the next start.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const upload of uploads.values()) if (upload.kill) upload.kill();
    server.close(() => process.exit(0));
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 2_000).unref();
  });
}
