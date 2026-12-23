// Times one conversion on this machine, with the program's own settings
// and its own functions, and prints what it took. The set-up of the
// server runs it once, to see whether the machine is large enough.
//
//   node --env-file=network/convert.env scripts/time-one.js
//       makes a minute of video out of nothing, 1,920 by 1,080 pixels at
//       60 frames a second with noise over the whole picture, which is
//       harder to convert than what a camera films, and converts it
//
//   node --env-file=network/convert.env scripts/time-one.js <a video>
//       converts that file
//
// It prints one line: how long the video is, how long the conversion
// took, how many bytes came out, and the most memory that ffmpeg held
// (read from the system's list of processes twice a second; on a system
// whose `ps` cannot be asked that way the memory is left out). Its files
// lie in a folder of their own under the system's folder for temporary
// files, which it deletes at its end. The running program is not asked
// and not touched.
import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { settings } from '../src/settings.js';
import { convertVideo, readVideo } from '../src/videos.js';

const run = (program, args) => new Promise((done) => execFile(program, args, { maxBuffer: 1_048_576 }, (err, out) => done(err ? null : out)));

const dir = await mkdtemp(join(tmpdir(), 'convert-time-'));
let file = process.argv[2];
try {
  if (file === undefined) {
    file = join(dir, 'made-up.mov');
    console.log('making a minute of video out of nothing: this takes a few minutes');
    const made = await run(settings.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=60', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '60', '-vf', 'noise=alls=12:allf=t+u,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-c:a', 'aac', '-b:a', '128k', file]);
    if (made === null) throw new Error('ffmpeg could not make the video');
  }
  const facts = await readVideo(file);
  if (facts.refused !== undefined || facts.failed !== undefined) throw new Error(`the file is not converted: ${facts.refused ?? `ffprobe ${facts.failed}`}`);

  // The most memory of a process named ffmpeg, in kilobytes, while the conversion runs.
  let most = null;
  const look = setInterval(async () => {
    const listed = await run('ps', ['-C', 'ffmpeg', '-o', 'rss=']);
    if (listed === null) return;
    for (const line of listed.split('\n')) if (/^\s*[0-9]+\s*$/.test(line)) most = Math.max(most ?? 0, Number(line));
  }, 500);

  const out = join(dir, 'converted.mp4');
  const started = Date.now();
  const converted = await convertVideo(file, out, facts);
  const seconds = (Date.now() - started) / 1000;
  clearInterval(look);
  if (!converted.ok) throw new Error(`ffmpeg failed: ${converted.failed}`);
  const bytes = (await stat(out)).size;
  console.log(
    `timed: ${facts.seconds.toFixed(1)} s of video, ${facts.kind} ${facts.width}x${facts.height}, converted in ${seconds.toFixed(1)} s to ${bytes} bytes` +
      `${most === null ? '' : `; ffmpeg held ${Math.round(most / 1024)} MB at the most`}`,
  );
} catch (err) {
  console.log(`not timed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
