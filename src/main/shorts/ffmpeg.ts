import { spawn } from "node:child_process";
import { CoreError } from "../../shared/contracts";
import type { Clip } from "../../shared/shorts";
export function demuxer(path: string) {
  return /\.(mp4|mov|m4v)$/i.test(path)
    ? "mov"
    : /\.webm$/i.test(path)
      ? "matroska"
      : (() => {
          throw new CoreError(
            "INVALID_INPUT",
            "Choose MP4, MOV, M4V, or WebM video.",
          );
        })();
}
export function filters(value: Clip) {
  const base = value.fit === "blur"
    // The whole picture, over a dimmed and blurred copy of itself that fills the frame.
    ? "split[back][front];[back]scale=180:320:force_original_aspect_ratio=increase,crop=180:320,gblur=sigma=9,eq=brightness=-0.08,scale=720:1280[fill];[front]scale=720:1280:force_original_aspect_ratio=decrease[whole];[fill][whole]overlay=(W-w)/2:(H-h)/2"
    : value.fit === "fit"
      ? "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black"
      : `scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280:(iw-ow)*${value.focus}:(ih-oh)/2`;
  return `${base},setsar=1${value.captions ? `${value.captionStyle === "words" ? ",subtitles=captions.ass"
    : ",subtitles=captions.srt:force_style='Fontsize=18,Alignment=2,MarginV=55,Outline=2'"}` : ""}`;
}
/** One graph for picture and sound, so both lose exactly the same moments. */
export function cutFilters(value: Clip, parts: { start: number; end: number }[]) {
  const each = (make: (i: number, range: string) => string) =>
    parts.map((part, i) => make(i, `start=${part.start.toFixed(6)}:end=${part.end.toFixed(6)}`)).join(";");
  const names = (prefix: string) => parts.map((_, i) => `[${prefix}${i}]`).join("");
  const n = parts.length;
  return [
    `[0:v:0]setpts=PTS-STARTPTS,fps=30,split=${n}${names("a")}`,
    each((i, range) => `[a${i}]trim=${range},setpts=PTS-STARTPTS[v${i}]`),
    `[0:a:0]asetpts=PTS-STARTPTS,aresample=48000:async=1:first_pts=0,asplit=${n}${names("b")}`,
    each((i, range) => `[b${i}]atrim=${range},asetpts=PTS-STARTPTS[s${i}]`),
    `${parts.map((_, i) => `[v${i}][s${i}]`).join("")}concat=n=${n}:v=1:a=1[joined][sound]`,
    `[joined]${filters(value)}[picture]`,
  ].join(";");
}
export async function runFFmpeg(
  executable: string,
  args: string[],
  signal: AbortSignal,
  cwd?: string,
  timeout = 1800000,
  allowFailure = false,
): Promise<string> {
  if (signal.aborted) throw new CoreError("CANCELLED", "Media job cancelled.");
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      shell: false,
      windowsHide: true,
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let overflow = false;
    let expired = false;
    const collect = (data: Buffer) => {
      if (output.length + data.length > 256000) {
        overflow = true;
        terminate();
      } else output += data.toString();
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    let force: ReturnType<typeof setTimeout> | undefined;
    const terminate = () => {
      if (force) return;
      child.kill();
      force = setTimeout(() => child.kill("SIGKILL"), 2000);
    };
    const abort = () => terminate();
    signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => {
      expired = true;
      terminate();
    }, timeout);

    child.once("error", () => {
      clearTimeout(timer);
      clearTimeout(force);
      signal.removeEventListener("abort", abort);
      reject(
        new CoreError(
          "INVALID_INPUT",
          "FFmpeg could not start. Choose an installed FFmpeg executable.",
        ),
      );
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      clearTimeout(force);
      signal.removeEventListener("abort", abort);
      if (signal.aborted)
        reject(new CoreError("CANCELLED", "Media job cancelled."));
      else if (overflow || expired || (!allowFailure && code !== 0))
        reject(
          new CoreError(
            "INVALID_INPUT",
            "FFmpeg could not process this video. Check its format, available disk space, and FFmpeg codec/subtitle support.",
          ),
        );
      else resolve(output);
    });
  });
}
export function durationFromProbe(output: string) {
  const match = output.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  const duration = match
    ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
    : 0;
  if (!output.includes("Video:") || duration < 1 || duration > 21600)
    throw new CoreError(
      "INVALID_INPUT",
      "Choose a readable video with a known duration up to six hours.",
    );
  return duration;
}
