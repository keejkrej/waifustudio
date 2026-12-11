import { isComfyModel, submitComfyVideo } from "@/lib/studio/comfyui";
import {
  jsonError,
  parseJson,
  submitVideo,
  type SubmitVideoInput,
} from "@/lib/studio/openrouter";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const data = await parseJson<SubmitVideoInput>(request);
    if (isComfyModel(data.model)) {
      return Response.json(await submitComfyVideo(data));
    }
    return Response.json(await submitVideo(data));
  } catch (err) {
    return jsonError(err);
  }
}
