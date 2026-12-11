import { generateComfyImage, isComfyModel } from "@/lib/studio/comfyui";
import {
  generateImage,
  jsonError,
  parseJson,
  type GenerateImageInput,
} from "@/lib/studio/openrouter";

export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const data = await parseJson<GenerateImageInput>(request);
    if (isComfyModel(data.model)) {
      return Response.json(await generateComfyImage(data));
    }
    return Response.json(await generateImage(data));
  } catch (err) {
    return jsonError(err);
  }
}
