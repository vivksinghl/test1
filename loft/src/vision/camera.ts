/** Opens a camera with the least delay we can ask for. */
export interface Camera {
  video: HTMLVideoElement;
  id: string;
  label: string;
  stop(): void;
}

function attach(stream: MediaStream): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.srcObject = stream;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The camera opened but sent no picture.")), 12000);
    video.onloadeddata = () => { clearTimeout(timer); resolve(video); };
    video.play().catch(reject);
  });
}

export async function openWebcam(deviceId?: string): Promise<Camera> {
  const device = deviceId ? { deviceId: { exact: deviceId } } : {};
  // Frame rate matters far more than resolution: the model only looks at 256x256 crops,
  // but every extra frame is fresher information. Many webcams hide 60 fps unless you insist.
  const tries: MediaTrackConstraints[] = [
    { ...device, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { min: 50, ideal: 60 } },
    { ...device, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    { ...device },
  ];
  let stream: MediaStream | null = null, error: unknown;
  for (const video of tries) {
    try { stream = await navigator.mediaDevices.getUserMedia({ video, audio: false }); break; }
    catch (e) {
      error = e;
      if ((e as Error).name === "NotAllowedError") break;
    }
  }
  if (!stream) throw error;
  const track = stream.getVideoTracks()[0];
  return {
    video: await attach(stream), id: track.getSettings().deviceId ?? "default", label: track.label,
    stop: () => stream.getTracks().forEach((t) => t.stop()),
  };
}

/** Wi-Fi cameras (Tapo and friends) through a local go2rtc, over WebRTC. */
export async function openNetworkCamera(base: string, name: string): Promise<Camera> {
  const pc = new RTCPeerConnection();
  try {
    const rx = pc.addTransceiver("video", { direction: "recvonly" }).receiver;
    // Show frames as they land instead of buffering for smoothness.
    if ("jitterBufferTarget" in rx) (rx as { jitterBufferTarget: number }).jitterBufferTarget = 0;
    const stream = new Promise<MediaStream>((ok) => { pc.ontrack = (e) => ok(new MediaStream([e.track])); });
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise<void>((ok) => {
      if (pc.iceGatheringState === "complete") return ok();
      pc.onicegatheringstatechange = () => pc.iceGatheringState === "complete" && ok();
      setTimeout(ok, 1500);
    });
    const res = await fetch(`${base.replace(/\/$/, "")}/api/webrtc?src=${encodeURIComponent(name)}`, {
      method: "POST", headers: { "Content-Type": "application/sdp" }, body: pc.localDescription!.sdp,
    }).catch(() => { throw new Error(`Can't reach go2rtc at ${base}. Is it running?`); });
    if (!res.ok) throw new Error(`go2rtc couldn't open "${name}": ${(await res.text()).slice(0, 160)}`);
    await pc.setRemoteDescription({ type: "answer", sdp: await res.text() });
    return { video: await attach(await stream), id: "net:" + name, label: `${name} (Wi-Fi camera)`, stop: () => pc.close() };
  } catch (e) { pc.close(); throw e; }
}

type Exposure = MediaTrackCapabilities & { exposureMode?: string[]; exposureTime?: { min: number; max: number } };
/** Short exposure: fast hands stop smearing, and the camera can't slow down in dim light. */
export async function setSharpMotion(cam: Camera, on: boolean): Promise<boolean> {
  const track = (cam.video.srcObject as MediaStream).getVideoTracks()[0];
  const caps = (track.getCapabilities?.() ?? {}) as Exposure;
  if (!caps.exposureMode?.includes("manual") || !caps.exposureTime) return false;
  // exposureTime is in units of 100 microseconds: 80 = 8 ms = 1/125 s.
  const exposureTime = Math.min(caps.exposureTime.max, Math.max(caps.exposureTime.min, 80));
  const set = on ? { exposureMode: "manual", exposureTime } : { exposureMode: "continuous" };
  await track.applyConstraints({ advanced: [set as MediaTrackConstraintSet] });
  return true;
}
