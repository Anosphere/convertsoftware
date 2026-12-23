// The settings, read once at the start. A wrong one stops the start.
import net from 'node:net';
import { isAbsolute } from 'node:path';

function integer(name, fallback, min, max) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  if (!/^[1-9][0-9]*$/.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}, got "${value}"`);
  }
  return Number(value);
}

/** An IPv4 address to listen on. Never 0.0.0.0, which is every address of the machine. */
function address(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  if (!net.isIPv4(value) || value === '0.0.0.0') throw new Error(`${name} must be one IPv4 address of this machine, got "${value}"`);
  return value;
}

/** A folder or a program, named by its whole path from the root. */
function path(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  if (!isAbsolute(value) || /[\0\n]/.test(value)) throw new Error(`${name} must be a whole path that begins with a slash, got "${value}"`);
  return value;
}

/** One of the named words. */
function word(name, fallback, words) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  if (!words.includes(value)) throw new Error(`${name} must be one of ${words.join(', ')}, got "${value}"`);
  return value;
}

export const settings = Object.freeze({
  // Where the program listens: on the server its private address.
  host: address('LISTEN_HOST', '127.0.0.1'),
  port: integer('PORT', 8443, 1, 65535),
  // The folder that holds the uploads: one folder an upload, with the
  // phone's file, the converted file and the pictures.
  videoDir: path('VIDEO_DIR', `${process.cwd()}/videos`),
  // The two programs of ffmpeg that do the work.
  ffmpeg: path('FFMPEG', '/usr/bin/ffmpeg'),
  ffprobe: path('FFPROBE', '/usr/bin/ffprobe'),
  // The largest phone's file it takes, the largest part of one that one
  // request brings, and how many uploads may be inside at the same moment.
  maxFileBytes: integer('MAX_FILE_BYTES', 2_147_483_648, 1, 8_589_934_592),
  maxPartBytes: integer('MAX_PART_BYTES', 8_388_608, 1, 67_108_864),
  uploadsInside: integer('UPLOADS_INSIDE', 40, 1, 10_000),
  // The longest video it converts, in seconds. A video that is a second
  // or more longer is refused.
  maxSeconds: integer('MAX_SECONDS', 300, 1, 86_400),
  // The most pixels a side of a video it converts.
  maxSide: integer('MAX_SIDE', 4096, 16, 16_383),
  // The converted video: the shorter side in pixels at the most, the
  // frames a second at the most, the most kilobits a second of its
  // picture, the kilobits a second of its sound, x264's quality number
  // and x264's speed.
  videoSide: integer('VIDEO_SIDE', 720, 16, 4320),
  videoFrames: integer('VIDEO_FRAMES', 30, 1, 240),
  videoKilobits: integer('VIDEO_KILOBITS', 2500, 100, 100_000),
  audioKilobits: integer('AUDIO_KILOBITS', 128, 16, 512),
  videoQuality: integer('VIDEO_QUALITY', 23, 1, 51),
  videoSpeed: word('VIDEO_SPEED', 'medium', ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow']),
  // A picture taken from a video: the longer side in pixels at the most.
  pictureSide: integer('PICTURE_SIDE', 720, 16, 4096),
  // How many videos are converted at the same moment, and how long the
  // conversion of one may run, in milliseconds.
  workers: integer('WORKERS', 1, 1, 64),
  convertMs: integer('CONVERT_MS', 1_800_000, 1000, 86_400_000),
  // An upload that nothing has asked about for this many hours is deleted
  // by the program itself.
  keepHours: integer('KEEP_HOURS', 24, 1, 8760),
});
