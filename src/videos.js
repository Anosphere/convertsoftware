// What is done to one video, each step in a process of its own: ffprobe
// reads what the phone's file is, ffmpeg converts it, and ffmpeg takes
// the pictures out of the converted file.
//
// A video's file is the one risky thing here: ffmpeg is a large program,
// and it reads bytes that a stranger chose. So every call names the one
// kind of file that is read, a file of the MP4 family (-f mov: what a
// phone's camera writes, .mov and .mp4), lets ffmpeg open nothing but
// that file (-protocol_whitelist file), and has a time limit. A file of
// that family can name other files to read from; ffmpeg does not follow
// such a name unless it is told to, and no call here tells it to.
import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { settings } from './settings.js';

/** The kinds of picture and sound in a phone's file that are converted. A file whose picture is of another kind is refused. */
const VIDEO_KINDS = ['h264', 'hevc'];

/** The two ways in which a camera marks a video in the wider range of brightness (HDR): HLG and PQ. */
const WIDE_RANGE = ['arib-std-b67', 'smpte2084'];

/** How long ffprobe may take for one file, and ffmpeg for one picture, in milliseconds. */
const PROBE_MS = 20_000;
const PICTURE_MS = 30_000;

/** A moment at which no picture comes is moved back by this many seconds, and a picture is asked for this many times at the most. */
const PICTURE_STEP = 0.1;
const PICTURE_TRIES = 5;

/** The most bytes that are kept of what a process writes to its standard output and to its standard error. */
const OUT_MAX_BYTES = 262_144;
const ERR_MAX_CHARS = 2_000;

/**
 * Runs one program with its arguments, for `ms` milliseconds at the
 * most. Resolves { code, out, err }: its exit code, what it wrote to
 * standard output and the first characters of what it wrote to standard
 * error; or { failed } when it did not start, ran too long, wrote too
 * much, or was ended from outside. `job`, when given, gets a function
 * kill() that ends the process.
 */
function run(program, args, ms, job) {
  return new Promise((resolve) => {
    const out = [];
    let outBytes = 0;
    let err = '';
    let done = false;
    let timer;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (job) job.kill = null;
      resolve(result);
    };
    let child;
    try {
      child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '' } });
    } catch {
      finish({ failed: 'did not start' });
      return;
    }
    child.on('error', () => finish({ failed: 'did not start' }));
    timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ failed: 'took too long' });
    }, ms);
    if (!child.stdout || !child.stderr) return;
    if (job) {
      job.kill = () => {
        child.kill('SIGKILL');
        finish({ failed: 'was ended' });
      };
    }
    child.stdout.on('data', (piece) => {
      outBytes += piece.length;
      if (outBytes > OUT_MAX_BYTES) {
        child.kill('SIGKILL');
        finish({ failed: 'wrote too much' });
        return;
      }
      out.push(piece);
    });
    child.stderr.on('data', (piece) => {
      if (err.length < ERR_MAX_CHARS) err += piece.toString('latin1');
    });
    child.on('close', (code, signal) => {
      if (signal !== null) finish({ failed: `ended with ${signal}` });
      else finish({ code, out: Buffer.concat(out), err });
    });
  });
}

/** A whole number of 1 to `max` out of what ffprobe wrote, or null. */
function count(value, max) {
  return Number.isInteger(value) && value >= 1 && value <= max ? value : null;
}

/**
 * Reads what a file is. Resolves { seconds, pictureSeconds, width,
 * height, kind, wide, sound }: the video's length, the length of its
 * pictures alone, which can end before its sound, the width and the
 * height of its picture as a player shows it, the kind of its picture,
 * whether it is in the wider range of brightness, and whether it has
 * sound. Or { refused }:
 * `not a video` for a file that is not a video of the MP4 family whose
 * picture is one of VIDEO_KINDS within MAX_SIDE pixels a side, and `too
 * long` for a video that is MAX_SECONDS seconds and a second or more.
 * Or { failed } when ffprobe itself could not be run to its end.
 */
export async function readVideo(file, job = null) {
  const result = await run(
    settings.ffprobe,
    ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-print_format', 'json', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,color_transfer,duration:stream_side_data=rotation', file],
    PROBE_MS,
    job,
  );
  if (result.failed) return { failed: result.failed };
  if (result.code !== 0) return { refused: 'not a video' };
  let told;
  try {
    told = JSON.parse(result.out.toString('utf8'));
  } catch {
    return { refused: 'not a video' };
  }
  const streams = Array.isArray(told?.streams) ? told.streams : [];
  const picture = streams.find((stream) => stream?.codec_type === 'video');
  if (picture === undefined || !VIDEO_KINDS.includes(picture.codec_name)) return { refused: 'not a video' };
  const width = count(picture.width, settings.maxSide);
  const height = count(picture.height, settings.maxSide);
  const seconds = Number(told?.format?.duration);
  if (width === null || height === null || !Number.isFinite(seconds) || seconds <= 0) return { refused: 'not a video' };
  if (seconds >= settings.maxSeconds + 1) return { refused: 'too long' };
  // A phone held upright writes the picture lying on its side, with a note of how far to turn it: 90 or 270 degrees swap the width and the height.
  const turn = Array.isArray(picture.side_data_list) ? Number(picture.side_data_list.find((data) => data?.rotation !== undefined)?.rotation ?? 0) : 0;
  const upright = Math.abs(turn) % 180 === 90;
  // A file that does not say how long its pictures are is taken to have pictures to its end.
  const pictures = Number(picture.duration);
  return {
    seconds,
    pictureSeconds: Number.isFinite(pictures) && pictures > 0 ? Math.min(pictures, seconds) : seconds,
    width: upright ? height : width,
    height: upright ? width : height,
    kind: picture.codec_name,
    wide: WIDE_RANGE.includes(picture.color_transfer),
    sound: streams.some((stream) => stream?.codec_type === 'audio'),
  };
}

/**
 * Converts the phone's file `file` into the converted file `out`: one
 * MP4 that every major browser plays, H.264 with AAC, the shorter side
 * of its picture at VIDEO_SIDE pixels or less and never larger than the
 * phone's, at VIDEO_FRAMES frames a second at the most, the picture at
 * VIDEO_KILOBITS kilobits a second at the most, with what a player needs
 * to begin at the file's start (faststart). ffmpeg turns the picture
 * upright by the file's own note. A video in the wider range of
 * brightness (`wide`) is brought into the ordinary range first. Nothing
 * else that the phone wrote into its file is carried over: not where the
 * video was filmed, by what, or when. Resolves { ok: true } or
 * { failed }, with the first line that ffmpeg wrote.
 */
export async function convertVideo(file, out, { wide, sound }, job = null) {
  const side = settings.videoSide;
  const tone = wide ? 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,' : '';
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-protocol_whitelist', 'file', '-f', 'mov', '-i', file,
    '-map', '0:v:0', ...(sound ? ['-map', '0:a:0'] : []),
    '-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn',
    '-fpsmax', String(settings.videoFrames),
    '-vf', `scale=w='if(gt(iw,ih),-2,min(${side},iw))':h='if(gt(iw,ih),min(${side},ih),-2)',${tone}format=yuv420p`,
    '-c:v', 'libx264', '-profile:v', 'high', '-preset', settings.videoSpeed, '-crf', String(settings.videoQuality),
    '-maxrate', `${settings.videoKilobits}k`, '-bufsize', `${settings.videoKilobits * 2}k`,
    ...(sound ? ['-c:a', 'aac', '-b:a', `${settings.audioKilobits}k`, '-ac', '2', '-ar', '48000'] : []),
    '-t', String(settings.maxSeconds + 1),
    '-movflags', '+faststart', '-f', 'mp4', out,
  ];
  const result = await run(settings.ffmpeg, args, settings.convertMs, job);
  if (result.failed) return { failed: result.failed };
  if (result.code !== 0) return { failed: `ffmpeg ended with ${result.code}`, said: result.err.split('\n')[0].replace(/[^\x20-\x7e]/g, '?').slice(0, 200) };
  return { ok: true };
}

/**
 * Takes one picture out of the converted file `file`, from the moment
 * `at` in seconds, and writes it to `out` as a JPEG whose longer side is
 * PICTURE_SIDE pixels at the most. Resolves { ok: true } or { failed }.
 *
 * A video's sound can run a little longer than its pictures, so a moment
 * in the video's last instant can lie behind its last picture. ffmpeg
 * then ends well and writes an empty file. Such a moment is moved back by
 * PICTURE_STEP seconds and the picture is asked for again, PICTURE_TRIES
 * times in all at the most: the picture is then one of the video's last.
 */
export async function takePicture(file, out, at, job = null) {
  const side = settings.pictureSide;
  for (let tries = 1, moment = at; ; tries += 1, moment = Math.max(0, moment - PICTURE_STEP)) {
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-ss', moment.toFixed(3), '-protocol_whitelist', 'file', '-f', 'mov', '-i', file,
      '-frames:v', '1', '-an', '-map_metadata', '-1',
      '-vf', `scale=w='if(gt(iw,ih),min(${side},iw),-2)':h='if(gt(iw,ih),-2,min(${side},ih))':out_range=pc,format=yuvj420p`,
      '-c:v', 'mjpeg', '-q:v', '3', '-f', 'mjpeg', out,
    ];
    const result = await run(settings.ffmpeg, args, PICTURE_MS, job);
    if (result.failed) return { failed: result.failed };
    if (result.code !== 0) return { failed: `ffmpeg ended with ${result.code}` };
    if (((await stat(out).catch(() => null))?.size ?? 0) > 0) return { ok: true };
    if (tries >= PICTURE_TRIES || moment === 0) return { failed: 'no picture at that moment' };
  }
}

/**
 * Makes one second of video out of nothing and converts it, into the
 * file `out`, with the two things of ffmpeg that a conversion needs and
 * that not every build of ffmpeg has: the H.264 writer libx264 and the
 * filter zscale. Resolves true when the file was written.
 */
export async function canConvert(out) {
  const result = await run(
    settings.ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=5,format=yuv420p', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '1',
      '-vf', 'zscale=w=32:h=32,format=yuv420p', '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', '-f', 'mp4', out],
    PROBE_MS,
  );
  return result.code === 0;
}
