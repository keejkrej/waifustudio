import type {
  GenerateImageInput,
  PollVideoInput,
  SubmitVideoInput,
} from "./openrouter";

export const DEFAULT_COMFYUI_URL = "http://127.0.0.1:8188";

export const MINIMAX_H3_MODELS = {
  imageUnet: "minimax_h3_image_pruned_int8_convrot.safetensors",
  imageClip: "qwen3vl_32b_minimax_h3_int8_convrot.safetensors",
  imageVae: "minimax_h3_image_vae_fp16.safetensors",
  fl2vaUnet: "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
  ref2vaUnet: "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
  fl2vaTurboLora: "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors",
  ref2vaTurboLora: "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors",
  videoClip: "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
  videoVae: "minimax_h3_video_vae_int8_convrot.safetensors",
  audioVae: "minimax_h3_audio_vae_fp32.safetensors",
} as const;

export function isComfyModel(model: string): boolean {
  return model.startsWith("comfyui/");
}

export function isComfyJobId(jobId: string): boolean {
  return jobId.startsWith("comfyui:");
}

export function resolveComfyUrl(input?: string): string {
  const raw =
    input?.trim() || process.env.COMFYUI_URL?.trim() || DEFAULT_COMFYUI_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid ComfyUI URL: ${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("ComfyUI URL must start with http:// or https://");
  }
  return parsed.toString().replace(/\/+$/, "");
}

function parseAspect(aspectRatio?: string): [number, number] {
  const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(
    aspectRatio?.trim() || "",
  );
  if (!m) return [16, 9];
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!(w > 0 && h > 0)) return [16, 9];
  return [w, h];
}

export function snapMult32(value: number): number {
  return Math.max(32, Math.round(value / 32) * 32);
}

function dimsForMegapixels(aspectRatio: string | undefined, megapixels: number) {
  const [rw, rh] = parseAspect(aspectRatio);
  const area = megapixels * 1_000_000;
  const h = Math.sqrt((area * rh) / rw);
  const w = (h * rw) / rh;
  return { width: snapMult32(w), height: snapMult32(h) };
}

export function computeMiniMaxImageDims(
  aspectRatio?: string,
  resolution?: string,
): { width: number; height: number } {
  const res = resolution?.toUpperCase();
  const mp = res === "4K" ? 16.0 : res === "2K" ? 8.0 : 4.0;
  return dimsForMegapixels(aspectRatio || "2:3", mp);
}

export function computeMiniMaxVideoDims(
  aspectRatio?: string,
  resolution?: string,
): { width: number; height: number } {
  const res = resolution?.toLowerCase();
  const mp = res === "480p" ? 0.4 : 0.98;
  return dimsForMegapixels(aspectRatio || "16:9", mp);
}

export function snapMiniMaxFrames(seconds = 5): number {
  const raw = Math.max(5, Math.round(seconds * 24));
  const rem = raw % 17;
  const add = (5 - rem + 17) % 17;
  return raw + add;
}

export function buildMiniMaxImageWorkflow(opts: {
  prompt: string;
  width: number;
  height: number;
  seed: number;
  refFilenames?: string[];
  prefix?: string;
}): Record<string, { class_type: string; inputs: Record<string, unknown> }> {
  const condInputs: Record<string, unknown> = {
    clip: ["2", 0],
    vae: ["3", 0],
    prompt: opts.prompt,
    width: opts.width,
    height: opts.height,
  };
  const workflow: Record<
    string,
    { class_type: string; inputs: Record<string, unknown> }
  > = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: MINIMAX_H3_MODELS.imageUnet, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: MINIMAX_H3_MODELS.imageClip,
        type: "minimax",
        device: "default",
      },
    },
    "3": {
      class_type: "VAELoader",
      inputs: { vae_name: MINIMAX_H3_MODELS.imageVae },
    },
    "5": {
      class_type: "MiniMaxH3ImageConditioning",
      inputs: condInputs,
    },
    "6": {
      class_type: "ConditioningZeroOut",
      inputs: { conditioning: ["5", 0] },
    },
    "7": {
      class_type: "KSampler",
      inputs: {
        model: ["1", 0],
        positive: ["5", 0],
        negative: ["6", 0],
        latent_image: ["5", 1],
        seed: opts.seed,
        steps: 6,
        cfg: 1.0,
        sampler_name: "euler",
        scheduler: "simple",
        denoise: 1.0,
      },
    },
    "8": {
      class_type: "VAEDecode",
      inputs: { samples: ["7", 0], vae: ["3", 0] },
    },
    "9": {
      class_type: "SaveImage",
      inputs: {
        images: ["8", 0],
        filename_prefix: opts.prefix || "waifustudio/still",
      },
    },
  };

  (opts.refFilenames ?? []).forEach((filename, i) => {
    const id = String(20 + i);
    workflow[id] = {
      class_type: "LoadImage",
      inputs: { image: filename },
    };
    condInputs[`images.image_${i}`] = [id, 0];
  });

  return workflow;
}

export function buildMiniMaxVideoWorkflow(opts: {
  model: string;
  prompt: string;
  width: number;
  height: number;
  durationSeconds: number;
  seed: number;
  firstFrameName?: string;
  lastFrameName?: string;
  refFilenames?: string[];
  prefix?: string;
}): Record<string, { class_type: string; inputs: Record<string, unknown> }> {
  const isRef2va = opts.model.includes("ref2va");
  const isTurbo = opts.model.includes("turbo");
  const unet = isRef2va
    ? MINIMAX_H3_MODELS.ref2vaUnet
    : MINIMAX_H3_MODELS.fl2vaUnet;
  const lora = isRef2va
    ? MINIMAX_H3_MODELS.ref2vaTurboLora
    : MINIMAX_H3_MODELS.fl2vaTurboLora;
  const steps = isTurbo ? (isRef2va ? 4 : 8) : 20;
  const length = snapMiniMaxFrames(opts.durationSeconds);

  const workflow: Record<
    string,
    { class_type: string; inputs: Record<string, unknown> }
  > = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: unet, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: MINIMAX_H3_MODELS.videoClip,
        type: "minimax",
        device: "default",
      },
    },
    "3": {
      class_type: "VAELoader",
      inputs: { vae_name: MINIMAX_H3_MODELS.videoVae },
    },
    "4": {
      class_type: "VAELoader",
      inputs: { vae_name: MINIMAX_H3_MODELS.audioVae },
    },
  };

  let modelRef: [string, number] = ["1", 0];
  if (isTurbo) {
    workflow["5"] = {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["1", 0],
        lora_name: lora,
        strength_model: 1.0,
      },
    };
    modelRef = ["5", 0];
  }

  if (isRef2va) {
    const condInputs: Record<string, unknown> = {
      clip: ["2", 0],
      vae: ["3", 0],
      audio_vae: ["4", 0],
      prompt: opts.prompt,
      width: opts.width,
      height: opts.height,
      length,
      ref_image_size: "match",
    };
    const refs =
      opts.refFilenames && opts.refFilenames.length > 0
        ? opts.refFilenames
        : opts.firstFrameName
          ? [opts.firstFrameName]
          : [];
    refs.slice(0, 9).forEach((filename, i) => {
      const id = String(30 + i);
      workflow[id] = {
        class_type: "LoadImage",
        inputs: { image: filename },
      };
      condInputs[`ref_images.ref_image_${i}`] = [id, 0];
    });
    workflow["6"] = {
      class_type: "MiniMaxH3ReferenceToVideo",
      inputs: condInputs,
    };
  } else {
    const condInputs: Record<string, unknown> = {
      clip: ["2", 0],
      vae: ["3", 0],
      prompt: opts.prompt,
      width: opts.width,
      height: opts.height,
      length,
    };
    if (opts.firstFrameName) {
      workflow["30"] = {
        class_type: "LoadImage",
        inputs: { image: opts.firstFrameName },
      };
      condInputs.first_frame = ["30", 0];
    }
    if (opts.lastFrameName) {
      workflow["31"] = {
        class_type: "LoadImage",
        inputs: { image: opts.lastFrameName },
      };
      condInputs.last_frame = ["31", 0];
    }
    workflow["6"] = {
      class_type: "MiniMaxH3ImageToVideo",
      inputs: condInputs,
    };
  }

  workflow["7"] = {
    class_type: "BasicGuider",
    inputs: { model: modelRef, conditioning: ["6", 0] },
  };
  workflow["8"] = {
    class_type: "RandomNoise",
    inputs: { noise_seed: opts.seed },
  };
  workflow["9"] = {
    class_type: "KSamplerSelect",
    inputs: { sampler_name: "res_multistep" },
  };
  workflow["10"] = {
    class_type: "BasicScheduler",
    inputs: {
      model: modelRef,
      scheduler: "simple",
      steps,
      denoise: 1.0,
    },
  };
  workflow["11"] = {
    class_type: "SamplerCustomAdvanced",
    inputs: {
      noise: ["8", 0],
      guider: ["7", 0],
      sampler: ["9", 0],
      sigmas: ["10", 0],
      latent_image: ["6", 1],
    },
  };
  workflow["12"] = {
    class_type: "VAEDecode",
    inputs: { samples: ["11", 0], vae: ["3", 0] },
  };
  workflow["13"] = {
    class_type: "VAEDecodeAudio",
    inputs: { samples: ["11", 0], vae: ["4", 0] },
  };
  workflow["14"] = {
    class_type: "CreateVideo",
    inputs: { images: ["12", 0], audio: ["13", 0], fps: 24.0 },
  };
  workflow["15"] = {
    class_type: "SaveVideo",
    inputs: {
      video: ["14", 0],
      filename_prefix: opts.prefix || "waifustudio/video",
      format: "mp4",
      "format.codec": "auto",
    },
  };

  return workflow;
}

async function comfyFetch(
  baseUrl: string,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 30_000, ...rest } = init;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(`${baseUrl}${path}`, { ...rest, signal: ctrl.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("ComfyUI request timed out");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function comfyJson<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<T> {
  const res = await comfyFetch(baseUrl, path, init);
  const text = await res.text();
  if (!res.ok) {
    throw new Error(text.slice(0, 280) || `ComfyUI HTTP ${res.status}`);
  }
  return JSON.parse(text) as T;
}

function decodeDataUrl(dataUrl: string): {
  bytes: Uint8Array<ArrayBuffer>;
  mime: string;
  ext: string;
} {
  const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!m) {
    throw new Error("Expected base64 data URL for ComfyUI image upload");
  }
  const mime = m[1] || "image/png";
  const ext = mime.includes("jpeg") || mime.includes("jpg")
    ? "jpg"
    : mime.includes("webp")
      ? "webp"
      : "png";
  const buf = Buffer.from(m[2]!, "base64");
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return { bytes: copy, mime, ext };
}

async function uploadDataUrlToComfy(
  baseUrl: string,
  dataUrl: string,
  stem: string,
): Promise<string> {
  const { bytes, mime, ext } = decodeDataUrl(dataUrl);
  const form = new FormData();
  const filename = `${stem}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
  form.append("image", new Blob([bytes], { type: mime }), filename);
  form.append("overwrite", "true");
  const res = await comfyJson<{ name: string; subfolder?: string }>(
    baseUrl,
    "/upload/image",
    { method: "POST", body: form, timeoutMs: 60_000 },
  );
  return res.subfolder ? `${res.subfolder}/${res.name}` : res.name;
}

async function queueComfyPrompt(
  baseUrl: string,
  workflow: Record<string, unknown>,
): Promise<string> {
  const res = await comfyJson<{ prompt_id?: string; error?: unknown }>(
    baseUrl,
    "/prompt",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: workflow }),
      timeoutMs: 30_000,
    },
  );
  if (!res.prompt_id) {
    throw new Error(
      `ComfyUI did not return a prompt_id${res.error ? `: ${JSON.stringify(res.error)}` : ""}`,
    );
  }
  return res.prompt_id;
}

type ComfyOutputFile = { filename: string; subfolder?: string; type?: string };

type ComfyHistoryEntry = {
  status?: {
    status_str?: string;
    completed?: boolean;
    messages?: unknown[];
  };
  outputs?: Record<string, Record<string, unknown>>;
};

export function extractComfyOutputFile(
  outputs: Record<string, Record<string, unknown>> | undefined,
): ComfyOutputFile | null {
  if (!outputs) return null;
  for (const nodeOut of Object.values(outputs)) {
    if (!nodeOut || typeof nodeOut !== "object") continue;
    for (const key of ["videos", "gifs", "images"]) {
      const arr = nodeOut[key];
      if (Array.isArray(arr) && arr.length > 0) {
        const item = arr[0] as Partial<ComfyOutputFile>;
        if (item?.filename) {
          return {
            filename: item.filename,
            subfolder: item.subfolder ?? "",
            type: item.type ?? "output",
          };
        }
      }
    }
  }
  return null;
}

function formatComfyError(entry: ComfyHistoryEntry): string {
  const msgs = entry.status?.messages;
  if (Array.isArray(msgs)) {
    for (const m of msgs) {
      if (Array.isArray(m) && m[0] === "execution_error" && m[1] && typeof m[1] === "object") {
        const detail = m[1] as { exception_message?: string; node_type?: string };
        if (detail.exception_message) {
          return `${detail.node_type ? `${detail.node_type}: ` : ""}${detail.exception_message.trim()}`;
        }
      }
    }
  }
  return "ComfyUI workflow failed";
}

async function fetchComfyViewBytes(baseUrl: string, file: ComfyOutputFile) {
  const qs = new URLSearchParams({
    filename: file.filename,
    subfolder: file.subfolder ?? "",
    type: file.type ?? "output",
  });
  const res = await comfyFetch(baseUrl, `/view?${qs.toString()}`, {
    method: "GET",
    timeoutMs: 120_000,
  });
  if (!res.ok) {
    throw new Error(`ComfyUI /view HTTP ${res.status}`);
  }
  const mime =
    res.headers.get("content-type") ||
    (file.filename.endsWith(".mp4") ? "video/mp4" : "image/png");
  const buf = Buffer.from(await res.arrayBuffer());
  return { b64: buf.toString("base64"), mime };
}

export async function pingComfyUI(comfyuiUrl?: string) {
  const baseUrl = resolveComfyUrl(comfyuiUrl);
  const stats = await comfyJson<{
    system?: { comfyui_version?: string; pytorch_version?: string };
    devices?: Array<{ name?: string; vram_total?: number }>;
  }>(baseUrl, "/system_stats", { timeoutMs: 10_000 });
  const diffusionModels = await comfyJson<string[]>(
    baseUrl,
    "/models/diffusion_models",
    { timeoutMs: 10_000 },
  ).catch(() => []);
  const gpu = stats.devices?.[0];
  return {
    ok: true as const,
    url: baseUrl,
    comfyuiVersion: stats.system?.comfyui_version ?? null,
    pytorchVersion: stats.system?.pytorch_version ?? null,
    gpu: gpu?.name ?? null,
    vramTotalMb: gpu?.vram_total ? Math.round(gpu.vram_total / (1024 * 1024)) : null,
    minimaxModels: diffusionModels.filter((m) => m.toLowerCase().includes("minimax")),
  };
}

export async function generateComfyImage(
  data: GenerateImageInput & { comfyuiUrl?: string },
) {
  const baseUrl = resolveComfyUrl(data.comfyuiUrl);
  const refNames: string[] = [];
  for (let i = 0; i < (data.references?.length ?? 0); i++) {
    refNames.push(await uploadDataUrlToComfy(baseUrl, data.references![i]!, `ref_${i}`));
  }
  const { width, height } = computeMiniMaxImageDims(data.aspectRatio, data.resolution);
  const seed =
    data.seed != null && Number.isFinite(data.seed)
      ? Math.floor(data.seed)
      : Math.floor(Math.random() * 2_000_000_000);
  const workflow = buildMiniMaxImageWorkflow({
    prompt: data.prompt,
    width,
    height,
    seed,
    refFilenames: refNames,
  });
  const promptId = await queueComfyPrompt(baseUrl, workflow);

  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    const hist = await comfyJson<Record<string, ComfyHistoryEntry>>(
      baseUrl,
      `/history/${encodeURIComponent(promptId)}`,
      { timeoutMs: 15_000 },
    );
    const entry = hist[promptId];
    if (entry) {
      if (entry.status?.status_str === "error") {
        throw new Error(formatComfyError(entry));
      }
      const file = extractComfyOutputFile(entry.outputs);
      if (file) {
        const view = await fetchComfyViewBytes(baseUrl, file);
        return { b64: view.b64, mime: view.mime, cost: 0 as number | null };
      }
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("ComfyUI image generation timed out");
}

export async function submitComfyVideo(
  data: SubmitVideoInput & { comfyuiUrl?: string },
) {
  const baseUrl = resolveComfyUrl(data.comfyuiUrl);
  const firstFrameName = data.firstFrame
    ? await uploadDataUrlToComfy(baseUrl, data.firstFrame, "first")
    : undefined;
  const lastFrameName = data.lastFrame
    ? await uploadDataUrlToComfy(baseUrl, data.lastFrame, "last")
    : undefined;
  const refFilenames: string[] = [];
  for (let i = 0; i < (data.references?.length ?? 0); i++) {
    refFilenames.push(
      await uploadDataUrlToComfy(baseUrl, data.references![i]!, `vref_${i}`),
    );
  }
  const { width, height } = computeMiniMaxVideoDims(data.aspectRatio, data.resolution);
  const seed = Math.floor(Math.random() * 2_000_000_000);
  const workflow = buildMiniMaxVideoWorkflow({
    model: data.model,
    prompt: data.prompt,
    width,
    height,
    durationSeconds: data.duration ?? 5,
    seed,
    firstFrameName,
    lastFrameName,
    refFilenames,
  });
  const promptId = await queueComfyPrompt(baseUrl, workflow);
  return { jobId: `comfyui:${promptId}`, status: "pending" };
}

export async function pollComfyVideo(
  data: PollVideoInput & { comfyuiUrl?: string },
) {
  const baseUrl = resolveComfyUrl(data.comfyuiUrl);
  const promptId = data.jobId.replace(/^comfyui:/, "");
  const hist = await comfyJson<Record<string, ComfyHistoryEntry>>(
    baseUrl,
    `/history/${encodeURIComponent(promptId)}`,
    { timeoutMs: 15_000 },
  );
  const entry = hist[promptId];
  if (entry) {
    if (entry.status?.status_str === "error") {
      return {
        jobId: data.jobId,
        status: "failed",
        error: formatComfyError(entry),
        cost: 0 as number | null,
      };
    }
    if (extractComfyOutputFile(entry.outputs)) {
      return {
        jobId: data.jobId,
        status: "completed",
        error: null,
        cost: 0 as number | null,
      };
    }
  }
  const queue = await comfyJson<{
    queue_running?: Array<[number, string]>;
    queue_pending?: Array<[number, string]>;
  }>(baseUrl, "/queue", { timeoutMs: 10_000 }).catch(() => null);
  const isRunning = queue?.queue_running?.some((item) => item?.[1] === promptId);
  return {
    jobId: data.jobId,
    status: isRunning ? "running" : "pending",
    error: null,
    cost: 0 as number | null,
  };
}

export async function fetchComfyVideoContent(
  data: PollVideoInput & { comfyuiUrl?: string },
) {
  const baseUrl = resolveComfyUrl(data.comfyuiUrl);
  const promptId = data.jobId.replace(/^comfyui:/, "");
  const hist = await comfyJson<Record<string, ComfyHistoryEntry>>(
    baseUrl,
    `/history/${encodeURIComponent(promptId)}`,
    { timeoutMs: 15_000 },
  );
  const file = extractComfyOutputFile(hist[promptId]?.outputs);
  if (!file) {
    throw new Error("ComfyUI video output is not ready yet");
  }
  return fetchComfyViewBytes(baseUrl, file);
}
