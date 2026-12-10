import { isComfyJobId, pollComfyVideo } from "@/lib/studio/comfyui";
import {
  jsonError,
  parseJson,
  pollVideo,
  type PollVideoInput,
} from "@/lib/studio/openrouter";

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const data = await parseJson<PollVideoInput>(request);
    if (isComfyJobId(data.jobId)) {
      return Response.json(await pollComfyVideo(data));
    }
    return Response.json(await pollVideo(data));
  } catch (err) {
    return jsonError(err);
  }
}
