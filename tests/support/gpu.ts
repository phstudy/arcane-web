// The graphics every test Chromium draws with (the Playwright projects' launchOptions, every launch in tests, the
// verification CLI's browser; lint rule arcane/gpu): the machine's GPU through ANGLE's Metal backend on macOS, its
// Vulkan backend on Linux (headless Chromium there reaches an NVIDIA card through Vulkan; its GL-EGL backend picked the
// integrated GPU instead, measured on a machine with both). Without
// it Playwright's headless Chromium draws WebGL with SwiftShader, the software renderer: several cores per browser,
// and on a loaded machine a 3D frame takes seconds. The game's frame-driven timers (a frame moves them by at most the
// engine's longest step) then run many times slower than the clock: the battle's VS view took over 30 s to go.
// ARCANE_E2E_GPU=0 keeps SwiftShader (a machine without a usable GPU); elsewhere than macOS and Linux the browser's
// default.

const BACKEND: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: ["--use-angle=metal"],
  linux: ["--use-angle=vulkan", "--enable-features=Vulkan"],
};

/** the browser arguments for the GPU (none: the browser's default renderer) */
export const GPU_ARGS: readonly string[] = process.env.ARCANE_E2E_GPU === "0" || !BACKEND[process.platform] ? [] : [...BACKEND[process.platform]!, "--enable-gpu", "--ignore-gpu-blocklist"];

/** launch options with the GPU arguments added to `options`' own */
export function withGpu<T extends object>(options: T & { args?: string[] }): T & { args: string[] } {
  return { ...options, args: [...GPU_ARGS, ...(options.args ?? [])] };
}
