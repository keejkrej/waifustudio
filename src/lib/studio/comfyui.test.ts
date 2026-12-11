import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MINIMAX_H3_MODELS,
  buildMiniMaxImageWorkflow,
  buildMiniMaxVideoWorkflow,
  computeMiniMaxImageDims,
  computeMiniMaxVideoDims,
  extractComfyOutputFile,
  isComfyJobId,
  isComfyModel,
  resolveComfyUrl,
  snapMiniMaxFrames,
} from "./comfyui.ts";

describe("ComfyUI MiniMax H3 helpers", () => {
  it("recognizes comfyui model ids and job ids", () => {
    assert.equal(isComfyModel("comfyui/minimax-h3-image"), true);
    assert.equal(isComfyModel("google/gemini-3.1-flash-image"), false);
    assert.equal(isComfyJobId("comfyui:abc-123"), true);
    assert.equal(isComfyJobId("vid_123"), false);
  });

  it("validates ComfyUI URLs", () => {
    assert.equal(resolveComfyUrl("http://100.89.37.10:8188/"), "http://100.89.37.10:8188");
    assert.throws(() => resolveComfyUrl("ftp://bad-host"), /http/);
  });

  it("snaps MiniMax video frames to the 17k+5 grid at 24fps", () => {
    assert.equal(snapMiniMaxFrames(5), 124);
    assert.equal(snapMiniMaxFrames(8), 192);
    assert.equal(snapMiniMaxFrames(10), 243);
    assert.equal(snapMiniMaxFrames(0.1), 5);
    for (const s of [4, 5, 6, 8, 10, 12, 15]) {
      const f = snapMiniMaxFrames(s);
      assert.equal((f - 5) % 17, 0);
      assert.ok(f >= Math.round(s * 24));
    }
  });

  it("computes multiple-of-32 image and video dimensions", () => {
    const img1k = computeMiniMaxImageDims("16:9", "1K");
    assert.equal(img1k.width % 32, 0);
    assert.equal(img1k.height % 32, 0);
    assert.ok(img1k.width > img1k.height);

    const img4k = computeMiniMaxImageDims("1:1", "4K");
    assert.equal(img4k.width, 4000);
    assert.equal(img4k.height, 4000);

    const vid768 = computeMiniMaxVideoDims("16:9", "768p");
    assert.equal(vid768.width, 1312);
    assert.equal(vid768.height, 736);

    const vid480 = computeMiniMaxVideoDims("16:9", "480p");
    assert.equal(vid480.width, 832);
    assert.equal(vid480.height, 480);
  });

  it("builds MiniMax H3 T2I and reference-edit workflows with dotted autogrow keys", () => {
    const t2i = buildMiniMaxImageWorkflow({
      prompt: "Anime portrait",
      width: 1728,
      height: 2304,
      seed: 42,
    });
    assert.equal(t2i["1"]?.inputs.unet_name, MINIMAX_H3_MODELS.imageUnet);
    assert.equal(t2i["2"]?.inputs.clip_name, MINIMAX_H3_MODELS.imageClip);
    assert.equal(t2i["7"]?.inputs.steps, 6);
    assert.equal(t2i["7"]?.inputs.cfg, 1);
    assert.equal(t2i["7"]?.inputs.sampler_name, "euler");
    assert.equal(t2i["20"], undefined);

    const edit = buildMiniMaxImageWorkflow({
      prompt: "<Picture 1> girl in rain",
      width: 1728,
      height: 2304,
      seed: 99,
      refFilenames: ["lily_01.png", "lily_02.png"],
    });
    assert.equal(edit["20"]?.class_type, "LoadImage");
    assert.equal(edit["20"]?.inputs.image, "lily_01.png");
    assert.equal(edit["21"]?.inputs.image, "lily_02.png");
    assert.deepEqual(edit["5"]?.inputs["images.image_0"], ["20", 0]);
    assert.deepEqual(edit["5"]?.inputs["images.image_1"], ["21", 0]);
  });

  it("builds MiniMax H3 FL2VA and Ref2VA turbo/full workflows", () => {
    const fl2vaTurbo = buildMiniMaxVideoWorkflow({
      model: "comfyui/minimax-h3-fl2va-turbo",
      prompt: "Hair in breeze",
      width: 1344,
      height: 768,
      durationSeconds: 5,
      seed: 7,
      firstFrameName: "still.png",
    });
    assert.equal(fl2vaTurbo["1"]?.inputs.unet_name, MINIMAX_H3_MODELS.fl2vaUnet);
    assert.equal(fl2vaTurbo["5"]?.inputs.lora_name, MINIMAX_H3_MODELS.fl2vaTurboLora);
    assert.equal(fl2vaTurbo["10"]?.inputs.steps, 8);
    assert.equal(fl2vaTurbo["6"]?.class_type, "MiniMaxH3ImageToVideo");
    assert.equal(fl2vaTurbo["6"]?.inputs.length, 124);
    assert.deepEqual(fl2vaTurbo["6"]?.inputs.first_frame, ["30", 0]);
    assert.equal(fl2vaTurbo["15"]?.inputs["format.codec"], "auto");

    const ref2vaFull = buildMiniMaxVideoWorkflow({
      model: "comfyui/minimax-h3-ref2va",
      prompt: "Character <Picture 1> spins",
      width: 1344,
      height: 768,
      durationSeconds: 8,
      seed: 12,
      refFilenames: ["ref_a.png", "ref_b.png"],
    });
    assert.equal(ref2vaFull["1"]?.inputs.unet_name, MINIMAX_H3_MODELS.ref2vaUnet);
    assert.equal(ref2vaFull["5"], undefined);
    assert.equal(ref2vaFull["10"]?.inputs.steps, 20);
    assert.equal(ref2vaFull["6"]?.class_type, "MiniMaxH3ReferenceToVideo");
    assert.equal(ref2vaFull["6"]?.inputs.length, 192);
    assert.deepEqual(ref2vaFull["6"]?.inputs["ref_images.ref_image_0"], ["30", 0]);
    assert.deepEqual(ref2vaFull["6"]?.inputs["ref_images.ref_image_1"], ["31", 0]);
  });

  it("extracts video or image outputs from ComfyUI history entries", () => {
    const vid = extractComfyOutputFile({
      "15": {
        videos: [{ filename: "clip_00001.mp4", subfolder: "waifustudio", type: "output" }],
      },
    });
    assert.deepEqual(vid, {
      filename: "clip_00001.mp4",
      subfolder: "waifustudio",
      type: "output",
    });

    const img = extractComfyOutputFile({
      "9": {
        images: [{ filename: "still_00001.png", subfolder: "", type: "output" }],
      },
    });
    assert.deepEqual(img, {
      filename: "still_00001.png",
      subfolder: "",
      type: "output",
    });
  });
});
