import type { MotionPreferenceLike } from './accessibility.mjs';
import type { Object3D } from 'three';
import type { Agent3DCamera, Agent3DDemo, Agent3DSettings } from './scene-3d.mjs';
import type { SplatFormat, SplatPreview, SplatUp, Splats } from './splat.mjs';
/** The two classes the stage uses from the optional `@sparkjsdev/spark` peer (2.4.0). */
export type SplatRuntime = {
  SparkRenderer: new (options: { renderer: InstanceType<typeof import('three').WebGLRenderer>; onDirty?: () => void }) => Object3D & { dispose(): void };
  /** `fileType` is Spark's `SplatFileType.SPLAT` (the string 'splat'), typed loosely so Spark's own enum is accepted. */
  SplatMesh: new (options: { fileBytes: Uint8Array; fileType?: any; fileName?: string }) => Object3D & { initialized: Promise<unknown>; dispose(): void };
};
export type Agent3DSplatImport = { name: string; count: number; shown: number; format: SplatFormat; shade: Splats['shade']; up: SplatUp };
export type Scene3DRuntime = {
  THREE: typeof import('three');
  OrbitControls: typeof import('three/addons/controls/OrbitControls.js').OrbitControls;
  GLTFLoader: typeof import('three/addons/loaders/GLTFLoader.js').GLTFLoader;
  RoomEnvironment: typeof import('three/addons/environments/RoomEnvironment.js').RoomEnvironment;
  /** Optional: a bundled Spark runtime for live splats; otherwise `importSplat` loads the peer on first use. */
  Spark?: SplatRuntime;
};
export type Agent3DController = {
  update(settings: Agent3DSettings): void;
  demo(demo: Agent3DDemo): void;
  camera(preset: Agent3DCamera): void;
  fit(): void;
  zoom(direction: 'in' | 'out'): void;
  importGLB(bytes: ArrayBuffer, filename: string): Promise<{ name: string; vertices: number }>;
  /** Show a Gaussian splat live on the GPU: bytes are read and budgeted by `prepareSplatPreview` (or pass a preview you already made), then drawn by Spark. Lighting does not apply; orbit, turntable and png do. */
  importSplat(source: ArrayBuffer | ArrayBufferView | SplatPreview, filename: string, options?: { budget?: number; up?: SplatUp; spark?: SplatRuntime }): Promise<Agent3DSplatImport>;
  /** Re-orient the current splat (which capture axis points up) and refit the camera. */
  splatUp(up: SplatUp): void;
  png(): Promise<Blob>;
  configuration(): Record<string, unknown>;
  dispose(): void;
};
export type Scene3DController = Agent3DController;
export function loadScene3DRuntime(): Promise<Scene3DRuntime>;
/** Load the optional `@sparkjsdev/spark@2.4.0` peer; throws a clear install message when it is absent. */
export function loadSplatRuntime(): Promise<SplatRuntime>;
/** Turn about x that brings each capture's up axis to +Y. */
export const SPLAT_UP_TURNS: Readonly<Record<SplatUp, number>>;
export function createScene3DStage(container: HTMLElement, initial: Agent3DSettings, options?: { runtime?: Scene3DRuntime; onError?: (message: string) => void; signal?: AbortSignal; /** Reduced-motion source; defaults to the device query. */ motion?: MotionPreferenceLike }): Promise<Scene3DController>;
/** Synchronous host adapter for already bundled/reviewed Three modules. */
export function createScene3DStageWithRuntime(container: HTMLElement, initial: Agent3DSettings, onError: ((message: string) => void) | undefined, runtime: Scene3DRuntime, options?: { motion?: MotionPreferenceLike }): Scene3DController;
export function disposeAgent3DObjects(objects: Object3D[]): void;
