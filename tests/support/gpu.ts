// The graphics every test Chromium draws with (the Playwright projects' launchOptions, every launch in tests; lint rule
// arcane/gpu): the machine's GPU through ANGLE's Metal backend on macOS. Without
// it Playwright's headless Chromium draws WebGL with SwiftShader, the software renderer: several cores per browser,
// and on a loaded machine a 3D frame takes seconds. The game's frame-driven timers (a frame moves them by at most the
// engine's longest step) then run many times slower than the clock: the battle's VS view took over 30 s to go.
// ARCANE_E2E_GPU=0 keeps SwiftShader (a machine without a usable GPU); elsewhere than macOS the browser's default.

/** the browser arguments for the GPU (none: the browser's default renderer) */
export const GPU_ARGS: readonly string[] = process.env.ARCANE_E2E_GPU === "0" || process.platform !== "darwin" ? [] : ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"];

/** launch options with the GPU arguments added to `options`' own */
export function withGpu<T extends object>(options: T & { args?: string[] }): T & { args: string[] } {
  return { ...options, args: [...GPU_ARGS, ...(options.args ?? [])] };
}
