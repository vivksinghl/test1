/** One detected body: 33 BlazePose landmarks, normalised image coordinates. */
export interface RawPose {
  /** x, y, visibility per landmark (33 * 3). x/y are 0..1 of the *unmirrored* image. */
  lm: Float32Array;
  /** Mean shirt colour, 0..1 rgb. Used to tell players apart. */
  color?: [number, number, number];
}

export interface PoseFrame {
  /** performance.now() (seconds) at which the camera frame reached the page. */
  arrival: number;
  inferMs: number;
  /** image width / height */
  aspect: number;
  poses: RawPose[];
  /** Mean image brightness 0..1, when sampled. */
  luma?: number;
}

export const J = {
  head: 0, shL: 1, shR: 2, elL: 3, elR: 4, haL: 5, haR: 6,
  hipL: 7, hipR: 8, knL: 9, knR: 10, anL: 11, anR: 12,
} as const;
export const JOINTS = 13;

export interface Vec { x: number; y: number }

/** A body in mirrored, aspect-corrected image space (y down, image height = 1). */
export interface Body {
  joints: Vec[];
  vis: number[];
  center: Vec;
  /** Shoulder-to-hip length. The yardstick that makes kids and adults equal. */
  torso: number;
  color?: [number, number, number];
}
