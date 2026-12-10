import { fetchComfyVideoContent, isComfyJobId } from "@/lib/studio/comfyui";
import {
  fetchVideoContent,
  jsonError,
  parseJson,
  type PollVideoInput,
} from "@/lib/studio/openrouter";

export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const data = await parseJson<PollVideoInput>(request);
    if (isComfyJobId(data.jobId)) {
      return Response.json(await fetchComfyVideoContent(data));
    }
    return Response.json(await fetchVideoContent(data));
  } catch (err) {
    return jsonError(err);
  }
}
