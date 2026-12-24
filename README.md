# convertsoftware

The converting program: it takes the file of a video as a phone hands
it over, in parts, and converts it with ffmpeg into one MP4 file that
every major browser plays. It also takes pictures out of the converted
video.

It is the middle of a video's way into the anoSphere. A member picks a
video in the wallet, and the wallet sends the phone's file to the
masterpod in parts. The masterpod writes no part anywhere: it passes
each one on to this program, which runs on a small server of its own,
`convert1`. When the file is whole, the program converts it. The
masterpod then fetches the converted video and its pictures and
encrypts the video and its still picture, unless they belong to a post
on a business site, whose posts are not encrypted. Then it has this
program delete everything of the upload.

It has a second job: pictures from a video that is converted already.
When a member shares a video keeper with other members, the masterpod
has six pictures of that video checked first. It decrypts the keeper's
video, which this program converted when the keeper was saved, and
passes it on in parts, marked as converted. The program then converts
nothing: it reads what the file is, takes the pictures from it as it
is, and deletes the file as soon as they are taken.

Why it stands alone. Opening a video that a stranger sent is the risky
step: a decoder is a large program, and here it reads bytes that a
stranger chose. So that step has a machine of its own, with one job.
`convert1` holds no key and no database. The program knows nothing of
who sent a video: an upload is named by 32 random bytes that the
masterpod hands it. On the server it may talk to the masterpod's three
servers and to nothing else, whatever a video does to it. And the
conversion takes a processor's whole work for a while, which the
masterpod's servers are spared.

What lies on this machine. A phone's file lies on its disk, not
encrypted, from its first part until it is converted or refused, and
the converted video and the pictures until the masterpod has fetched
them and asked for the delete. That is minutes. A video that came as
converted lies there, not encrypted, from its first part until its
pictures are taken, and the pictures until the masterpod has fetched
them and asked for the delete. An upload that nothing has asked about
for 24 hours is deleted by the program itself.

What it does with a video:

- A file is taken in parts, each in a request of its own. A part has to
  begin where the file ends: a part that comes a second time is answered
  with where the file stands and is not written again.
- When the file is whole, ffprobe reads what it is. It has to be a video
  of the MP4 family, as an iPhone and an Android phone write it, with a
  picture of the kind H.264 or HEVC, at most 4,096 pixels a side. Any
  other file is refused as `not a video`. A video of five minutes and a
  second or more is refused as `too long`.
- The conversion: the shorter side of the picture at 720 pixels or less
  and never larger than the phone's, at most 30 frames a second, H.264
  at 2,500 kilobits a second at the most, the sound as AAC at 128
  kilobits in two channels. The picture is turned upright by the file's
  own note. A video in the wider range of brightness (HDR) is brought
  into the ordinary range, so that its colours are not washed out. What
  a player needs to begin stands at the file's start.
- Nothing else that the phone wrote into its file is carried over: not
  where the video was filmed, by what, or when.
- The pictures are taken from the converted video, as JPEGs with the
  longer side at 720 pixels or less: the still picture from the moment
  that the masterpod names with the upload, which is the moment that a
  member chose for a video keeper, or from the first second when it
  names none; and, when more are asked for, the others from moments that
  the program picks by chance. A moment in the video's last instant can
  lie behind its last picture, where the sound runs a little longer: it
  is moved back until a picture comes. A named moment behind the end of
  the video's pictures is taken as that end, so it gives one of the last
  pictures. Where no picture comes at a named moment even so, the still
  picture is taken from the first second, as when none is named: a named
  moment never makes a conversion fail.
- A file that came as converted is not converted: ffprobe reads what it
  is, by the same rules, and the pictures are taken from the file as it
  is, by the same rules. The file is deleted as soon as the pictures are
  taken, and the program hands out no byte of it.
- One video is converted at a time; the others wait, and so does a file
  whose pictures are taken. A conversion that runs for thirty minutes is
  ended.
- A new upload is refused as `full` when forty are inside, or when the
  disk could not hold it beside the ones that are inside.
- Before it listens, the program converts one second of video that it
  makes out of nothing. When that fails it ends, so a server whose ffmpeg
  is missing, or lacks what a conversion needs, never takes a part.

What the sandbox does not do. It keeps a decoder that a video has broken
away from the masterpod. It does not make this program's answer true: a
converting server that a video has broken can hand back a video of its
own choosing. The masterpod therefore believes nothing of an answer
beyond what it can read for itself, and holds a converted video to its
own limits of bytes, length and size.

It is written with Node's own modules and has no package. The work is
done by ffmpeg 8 and ffprobe, as Ubuntu's own package installs them.

## What is in it

| File | What it is |
| --- | --- |
| `src/server.js` | the HTTP server, the uploads and their folders, the line of videos that wait |
| `src/videos.js` | what ffprobe and ffmpeg are asked: what a file is, the conversion, a picture |
| `src/settings.js` | the settings, each with a default |
| `network/convert.env` | the settings on `convert1`, committed, nothing secret |
| `deploy/convert.service` | the unit |
| `scripts/install-system-files.sh` | puts the unit in place and restarts the program |
| `scripts/private-network.sh` | this machine's side of the private network |
| `scripts/add-peer-on-a-database-server.sh` | prod1, prod2 and prod3's side of it |
| `scripts/time-one.js` | times one conversion on this machine |

## The routes

| Route | Who may call it | What it does |
| --- | --- | --- |
| `POST /add-part` | whoever reaches the port: on `convert1` the masterpod's three servers alone | Takes one part of a phone's file, or of a video that is converted already. |
| `GET /state` | the same | Says where an upload stands, and for a converted video what it is. |
| `GET /converted` | the same | Hands out a byte range of the converted video. |
| `GET /picture` | the same | Hands out one picture, a JPEG. |
| `POST /delete` | the same | Deletes everything of an upload. |
| `GET /health` | the same | Says that the program runs. |

The requests and the answers:

```text
POST /add-part?upload=<64 hex>&at=<byte>&of=<bytes>&pictures=<1 to 6>&still=<milliseconds>&converted=1
     body: one part of the phone's file, as bytes
     upload   the upload's 32 random bytes
     at       the byte of the file at which this part begins
     of       how many bytes the whole file has
     pictures how many pictures are taken from the converted video
     still    the moment of the still picture, in thousandths of a second
              from the video's start, 0 to 301000; left out when the
              still picture comes from the first second
     converted  1 for a file that this program converted before: it is
              not converted again, and the pictures are taken from it as
              it is; left out for a phone's file. Any other value is
              answered 400

200 { "received": <bytes> }                        how many bytes of the file have arrived
409 { "error": "wrong place", "received": <bytes> } the part does not begin where the file ends
409 { "error": "another file" }                    the upload is known with another length, number of pictures or moment of the still picture, or as the other kind of file
507 { "error": "full" }                            no room for one more upload

GET /state?upload=<64 hex>

200 { "state": "<state>", "received": <bytes>, "of": <bytes> }
    and for a converted video:
      "video": { "bytes": <bytes>, "seconds": <seconds>, "width": <pixels>, "height": <pixels> },
      "pictures": [<bytes of picture 1>, ...]
    and for a refused one:
      "reason": "not a video" or "too long"

GET /converted?upload=<64 hex>      with the header Range: bytes=<first>-<last>
206 that byte range of the converted video
409 { "error": "not converted" }    also for a file that came as converted, of which no byte is handed out
416 for a range that the file has not

GET /picture?upload=<64 hex>&number=<1 to 6>
200 the picture, Content-Type: image/jpeg

POST /delete?upload=<64 hex>
200 { "deleted": true }             also for an upload that it does not have

GET /health
200 { "status": "ok" }

404 { "error": "unknown upload" }   400 { "error": "bad request" }
413 { "error": "too large" }        404 { "error": "not found" }
```

| State | What it means |
| --- | --- |
| `receiving` | parts are arriving |
| `waiting` | the file is whole and waits for its turn |
| `converting` | ffmpeg is at work on it |
| `done` | the converted video and the pictures can be fetched; for a file that came as converted, the pictures |
| `refused` | the file is no video that is converted, or the video is too long |
| `failed` | the conversion failed in a way of its own |

The program has no login and no TLS. On the server it listens on the
private network's address alone, and the machine's firewall lets the
port in from the masterpod's three servers only.

## The settings

Each is read once at the start, from the environment. Every one has a
default, so this machine needs no env file. A wrong value stops the
start with a line that names the variable. On `convert1` they come from
the committed file `network/convert.env`, which the unit hands to node
with `--env-file`. Nothing in it is secret.

| Variable | Default | On `convert1` | What it is |
| --- | --- | --- | --- |
| `LISTEN_HOST` | `127.0.0.1` | `10.11.0.52` | the one IPv4 address the program listens on; never `0.0.0.0`, which is every address of the machine |
| `PORT` | `8443` | `8443` | the port, 1 to 65535 |
| `VIDEO_DIR` | `videos` in the folder it is started in | `/var/lib/convert/videos` | the folder of the uploads, as a whole path |
| `FFMPEG` | `/usr/bin/ffmpeg` | `/usr/bin/ffmpeg` | the program ffmpeg, as a whole path |
| `FFPROBE` | `/usr/bin/ffprobe` | `/usr/bin/ffprobe` | the program ffprobe, as a whole path |
| `MAX_FILE_BYTES` | `2147483648` | `2147483648` | the largest phone's file it takes, in bytes, 1 to 8589934592 |
| `MAX_PART_BYTES` | `8388608` | `8388608` | the largest part that one request brings, in bytes, 1 to 67108864 |
| `UPLOADS_INSIDE` | `40` | `40` | how many uploads may be inside at the same moment, 1 to 10000 |
| `MAX_SECONDS` | `300` | `300` | the longest video in seconds, 1 to 86400; a video that is a second or more longer is refused |
| `MAX_SIDE` | `4096` | `4096` | the most pixels a side of a phone's video, 16 to 16383 |
| `VIDEO_SIDE` | `720` | `720` | the shorter side of the converted picture in pixels at the most, 16 to 4320 |
| `VIDEO_FRAMES` | `30` | `30` | the frames a second of the converted video at the most, 1 to 240 |
| `VIDEO_KILOBITS` | `2500` | `2500` | the most kilobits a second of the converted picture, 100 to 100000 |
| `AUDIO_KILOBITS` | `128` | `128` | the kilobits a second of the converted sound, 16 to 512 |
| `VIDEO_QUALITY` | `23` | `23` | x264's quality number, 1 to 51; a lower number is a finer picture and more bytes, up to `VIDEO_KILOBITS` |
| `VIDEO_SPEED` | `medium` | `medium` | x264's speed, one of its words from `ultrafast` to `veryslow`; a slower one takes longer and gives a finer picture at the same bytes |
| `PICTURE_SIDE` | `720` | `720` | the longer side of a taken picture in pixels at the most, 16 to 4096 |
| `WORKERS` | `1` | `1` | how many videos are converted at the same moment, 1 to 64 |
| `CONVERT_MS` | `1800000` | `1800000` | how long one conversion may run, in milliseconds, 1000 to 86400000 |
| `KEEP_HOURS` | `24` | `24` | after how many hours in which nothing asked about it an upload is deleted, 1 to 8760 |

A whole number is written in digits alone: no sign, no space, no zero in
front.

## Running it on this machine

Node.js 24, and ffmpeg and ffprobe of version 8 that were built with
libx264 and zimg. When they are not at `/usr/bin`, `FFMPEG` and `FFPROBE`
name them. From this folder:

```bash
npm start
```

After two lines of npm's own, the window prints the program's line, and
the program then listens on this machine alone, with the uploads in the
folder `videos` here:

```text
convertsoftware listening on 127.0.0.1:8443; videos in <this folder>/videos; ...
```

`npm run dev` starts it the same way and starts it again at every change
of a file. Ctrl-C ends it.

```bash
curl -s http://127.0.0.1:8443/health; echo
```

answers `{"status":"ok"}`.

## The server

The program runs on a server of its own at Hetzner, `convert1`: a cloud
server of the type CPX22 with Ubuntu 26.04, in Falkenstein. It has the
base that `redraw1` has: logins by key alone, and a firewall. It is on
the private WireGuard network `wg0` of the masterpod's three servers,
prod1, prod2 and prod3, with the address 10.11.0.52. On the server:

- The code is the clone of this repository at
  `/opt/convert/convertsoftware`, owned by the system user `convert`,
  whose home is `/opt/convert` and who cannot log in.
- ffmpeg and ffprobe are Ubuntu's own package `ffmpeg`, version 8.0.1.
  It comes from the part of Ubuntu's archive that is named `universe`,
  for which Canonical promises no security updates without its paid
  service Ubuntu Pro. The decoder is the part that reads strangers'
  files: that is why this machine holds nothing and reaches nothing.
- The settings are the committed file `network/convert.env`. Nothing in
  it is secret, and no `.env` exists on the server.
- One unit, `deploy/convert.service`. It runs
  `node --env-file=network/convert.env src/server.js` as the user
  `convert` and starts it again five seconds after it ends. The program
  may take three gigabytes of the machine's 3.8 GB of memory, none of
  the swap and 256 tasks. It sees the system's folders as read-only, and
  the one place it can write is `/var/lib/convert`, which the unit makes.
  It may talk to 10.11.0.11, 10.11.0.12 and 10.11.0.13 and to nothing
  else.
- The program listens on 10.11.0.52, port 8443, plain HTTP. The firewall
  lets that port in on `wg0` from those three addresses only. From
  outside, the machine answers SSH, by key, and the private network's
  own port, 51820.
- `convert1` is a peer of prod1, prod2 and prod3 and of nobody else.
  `scripts/private-network.sh` is this machine's side of that.
  `scripts/add-peer-on-a-database-server.sh` runs on each of the three:
  it adds this machine to the running network and restarts nothing.
- `scripts/install-system-files.sh`, run as root, puts the unit in place
  and restarts the program. It runs at the set-up and again after every
  pull.
- The log holds one line a video, with its bytes, its size and its
  length, and nothing of who sent it.

The set-up is thirteen steps, from a new server to the look from prod1.
The user runs every line, from a Terminal window on the Mac that holds
the SSH key, and reads what it prints before the next one. Nothing runs
against a server from a chat. No line holds a dollar sign.

Three kinds of mark stand in the lines, in capitals: `ADDRESS` is the
new machine's public address and `KEY` its public key on the private
network; `PROD1ADDRESS` and `PROD1KEY` (and the same for prod2 and
prod3) are that server's public address and public key; `SHA256` is the
check number of `scripts/add-peer-on-a-database-server.sh` as GitHub's
`main` holds it. In a clone of this repository on a Mac,
`shasum -a 256 scripts/add-peer-on-a-database-server.sh` prints it. A
public key is no secret.

A line that is typed on prod1, prod2 or prod3 asks for that server's
admin password. Paste back only when a step prints something else than
its "Right".

Steps 1 to 4 and 8 to 13 are the steps of `redraw1`'s set-up with this
machine's names, and every one of those ran on the real machines when
`redraw1` was set up. Steps 5, 6 and 7 are new with this machine.

Before the first line: this repository is on GitHub's `main`, at
`https://github.com/Anosphere/convertsoftware.git`, and the server is
made in Hetzner's cloud console: the type CPX22, the location
Falkenstein, the image Ubuntu 26.04, the SSH key ticked, the name
`convert1`. The form picks three of these wrongly by itself: the image,
the key and the name.

1. Log in. It asks whether to trust the server: type yes.

```text
ssh -o ServerAliveInterval=20 -i ~/.ssh/estate-bootstrap root@ADDRESS
```

2. A look. Right: `convert1`; a line with `Ubuntu 26.04`; `2`; a line `Mem:` with
   about 3,800; `Status: inactive`; `1`.

```text
hostname; grep PRETTY_NAME /etc/os-release; nproc; free -m | sed -n 2p; ufw status | sed -n 1p; grep -c . /root/.ssh/authorized_keys
```

3. The name, the updates, the restart. Right: `UPDATED` as the last line, then the
   window says the connection was closed. Wait a minute and log in again.

```text
hostnamectl set-hostname convert1 && echo 'preserve_hostname: true' > /etc/cloud/cloud.cfg.d/99-hostname.cfg && export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a && apt-get update && apt-get -y -o Dpkg::Options::=--force-confold full-upgrade && apt-get -y autoremove && echo UPDATED && reboot
```

4. Logins by key alone, and the firewall. Right: `passwordauthentication no`,
   `kbdinteractiveauthentication no`, a line `permitrootlogin` that ends in
   `without-password` or `prohibit-password` (the same thing); then `Status:
   active` and four rules, port 22 and port 51820, each for IPv4 and IPv6. Keep
   this window open and log in from a second window before you close it.

```text
{ echo 'PasswordAuthentication no'; echo 'KbdInteractiveAuthentication no'; echo 'PermitRootLogin prohibit-password'; } > /etc/ssh/sshd_config.d/10-key-only.conf && sshd -t && systemctl reload ssh && sshd -T | grep -E '^(passwordauthentication|kbdinteractiveauthentication|permitrootlogin) ' && ufw default deny incoming && ufw default allow outgoing && ufw allow 22/tcp && ufw allow 51820/udp && ufw --force enable && ufw status
```

5. Node.js 24, git and ffmpeg. Right: `nodejs set on hold.`, a version that
   begins `v24.`, and a line that begins `ffmpeg version 8.`.

```text
curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource-setup.sh && bash /tmp/nodesource-setup.sh && apt-get install -y nodejs git && apt-mark hold nodejs && apt-get install -y --no-install-recommends ffmpeg && node -v && ffmpeg -version | sed -n 1p
```

6. The program's user and the code. Right: `Cloning into`, and the commit of
   `main`. The program has no package to install.

```text
useradd --system --create-home --home-dir /opt/convert --shell /usr/sbin/nologin convert && chmod 755 /opt/convert && runuser -l convert -s /bin/bash -c 'git clone https://github.com/Anosphere/convertsoftware.git /opt/convert/convertsoftware && cd /opt/convert/convertsoftware && git log --oneline -1'
```

7. One conversion, timed. The line makes a minute of video out of nothing, which
   takes a few minutes, converts it, and prints one line. Right: a line that
   begins `timed: 60.0 s of video` and names a number of seconds below 180
   after `converted in`, and a number of MB below 2,000 after `ffmpeg held`.
   The first number is what a hard minute takes here: a video of five minutes
   takes five times that at the most, and one video is converted at a time. A
   higher number of either kind means that the machine is too small, and the
   remedy is the next larger type in Hetzner's console: paste the line. The
   made-up minute is harder to convert than what a camera films.

```text
cd /opt/convert/convertsoftware && node --env-file=network/convert.env scripts/time-one.js
```

8. This machine's key for the private network. Right: `convert1 public key:` and
   44 characters that end in `=`. That is `KEY` for step 10.

```text
cd /opt/convert/convertsoftware && sh scripts/private-network.sh key
```

9. The Mac's own window. A look at the set of the three database servers. Right:
   one `Leader`, and the two others running.

```text
ssh -t prod2 'sudo patronictl -c /etc/patroni/patroni.yml list'
```

10. The Mac's own window, three times: this line as it stands for prod1, then with
    `prod2` in the place of `prod1`, then with `prod3`. The first printed line is
    that server's public address, the second its public key: keep both for step 11.
    Right after them: `/tmp/add-peer.sh: OK`, a line `peers before:` with two
    numbers, the second one higher than the first, a line with `KEY` and
    `10.11.0.52/32`, and `added: convert1 as 10.11.0.52`. A line that begins
    `STOP:` means nothing was changed: paste it.

```text
ssh -G prod1 | grep -i '^hostname '; ssh -t prod1 'sudo wg show wg0 public-key; curl -fsSL -o /tmp/add-peer.sh https://raw.githubusercontent.com/Anosphere/convertsoftware/main/scripts/add-peer-on-a-database-server.sh && echo "SHA256  /tmp/add-peer.sh" | sha256sum -c && sudo sh /tmp/add-peer.sh convert1 10.11.0.52 ADDRESS KEY'
```

11. The window of `convert1`. It joins the network. Right: its settings, with no
    private key among them; then `prod1: reached`, `prod2: reached`, `prod3:
    reached` and `reached 3 of 3`.

```text
cd /opt/convert/convertsoftware && sh scripts/private-network.sh join 10.11.0.52 PROD1ADDRESS PROD1KEY PROD2ADDRESS PROD2KEY PROD3ADDRESS PROD3KEY
```

12. The program. Right: `active`, and a line that begins `convertsoftware
    listening on 10.11.0.52:8443`.

```text
cd /opt/convert/convertsoftware && sh scripts/install-system-files.sh
```

13. The Mac's own window. The look from prod1, and the look from outside. Right:
    `{"status":"ok"}`, then `closed`.

```text
ssh prod1 'curl -s -m 5 http://10.11.0.52:8443/health; echo'; nc -z -G 3 ADDRESS 8443 && echo OPEN || echo closed
```

The masterpod is told of the machine by one line in its `.env` on prod1,
prod2 and prod3, `VIDEO_CONVERT_URL=http://10.11.0.52:8443`, and a
restart of each (the masterpod's README, "The settings"). Without that
line videos are off there, and this machine is asked nothing.

## After a pull

On `convert1`, as root. The line pulls as the user `convert` and runs
the install script again, which restarts the program. Right at its end:
`active`, and a line that begins `convertsoftware listening on
10.11.0.52:8443`. A video that was being converted at that moment is
converted again from its start; the uploads that lie in the folder are
found again.

```text
runuser -l convert -s /bin/bash -c 'cd /opt/convert/convertsoftware && git pull --ff-only' && cd /opt/convert/convertsoftware && sh scripts/install-system-files.sh
```
