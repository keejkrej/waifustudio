import { pingComfyUI } from "@/lib/studio/comfyui";
import { jsonError, parseJson, pingKey } from "@/lib/studio/openrouter";

export const maxDuration = 20;

export async function POST(request: Request) {
  try {
    const data = await parseJson<{
      provider?: "openrouter" | "comfyui";
      apiKey?: string;
      comfyuiUrl?: string;
    }>(request);
    if (data.provider === "comfyui") {
      return Response.json(await pingComfyUI(data.comfyuiUrl));
    }
    return Response.json(await pingKey(data.apiKey ?? ""));
  } catch (err) {
    return jsonError(err);
  }
}
