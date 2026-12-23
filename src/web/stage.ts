// Renderer, camera, light and the cutting mat. Scenes use CAD axes: millimetres, Z up.
import {
  ACESFilmicToneMapping,
  type BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Line,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const MAT = "#1f5a50";
const MAT_MINOR = "#2c6a5f";
const MAT_MAJOR = "#4a8578";
const MAT_TEXT = "#a9cdc2";

/** Stage height kept clear for the headline and the view buttons, pixels. */
const HEADROOM = 84;
const FOOTROOM = 48;

const TURN = Math.PI / 24;
const ZOOM = 0.9;
const KEYS: Readonly<Record<string, (controls: OrbitControls) => void>> = {
  ArrowLeft: (controls) => controls.rotateLeft(TURN),
  ArrowRight: (controls) => controls.rotateLeft(-TURN),
  ArrowUp: (controls) => controls.rotateUp(TURN),
  ArrowDown: (controls) => controls.rotateUp(-TURN),
  "+": (controls) => controls.dollyIn(ZOOM),
  "=": (controls) => controls.dollyIn(ZOOM),
  "-": (controls) => controls.dollyOut(ZOOM),
};

export interface View {
  /** Direction from the machine to the viewer. */
  from: readonly [number, number, number];
  /** Opposite corners of the box that must stay visible. */
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  /** Print travel numbers on the mat, for a viewer on the +Y side. */
  ruler: boolean;
}

export class Stage {
  readonly bench = new Group();
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 10, 6000);
  private readonly renderer: WebGLRenderer;
  private readonly controls: OrbitControls;
  private readonly canvas: HTMLCanvasElement;
  private readonly mats = new Map<boolean, Mesh>();
  private view: View | null = null;
  private moved = false;

  /** `keys` surrounds the canvas and takes the keyboard. */
  constructor(canvas: HTMLCanvasElement, keys: HTMLElement) {
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    this.scene.background = new Color(MAT);
    const environment = new PMREMGenerator(this.renderer);
    this.scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    environment.dispose();
    this.scene.add(new HemisphereLight("#ffffff", "#406a60", 0.7));
    const key = new DirectionalLight("#fff4e2", 2.6);
    key.position.set(-180, 420, 260);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -260, right: 260, top: 220, bottom: -220, near: 50, far: 900 });
    key.shadow.normalBias = 0.6;
    key.shadow.radius = 3;
    this.scene.add(key);

    this.bench.rotation.x = -Math.PI / 2;
    this.scene.add(this.bench);

    // A plain wheel scrolls the page. Ctrl and wheel, or a trackpad pinch, zooms.
    canvas.addEventListener(
      "wheel",
      (event) => {
        this.controls.enableZoom = event.ctrlKey;
      },
      { capture: true },
    );
    this.controls = new OrbitControls(this.camera, canvas);
    canvas.addEventListener("wheel", () => {
      this.controls.enableZoom = true;
    });
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 90;
    this.controls.maxDistance = 1500;
    // Leave vertical swipes to the page.
    canvas.style.touchAction = "pan-y";
    this.controls.addEventListener("start", () => {
      this.moved = true;
    });
    keys.tabIndex = 0;
    keys.addEventListener("keydown", (event) => {
      const act = KEYS[event.key];
      if (!act || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      this.moved = true;
      act(this.controls);
      this.settle();
    });
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  show(content: Group, matZ: number, view: View): void {
    this.bench.clear();
    let surface = this.mats.get(view.ruler);
    if (!surface) {
      surface = mat(view.ruler);
      this.mats.set(view.ruler, surface);
    }
    surface.position.z = matZ;
    this.bench.add(content, surface);
    this.view = view;
    this.moved = false;
    this.resize();
  }

  resetView(): void {
    this.moved = false;
    this.frame();
  }

  render(): void {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (!this.moved) this.frame();
  }

  /** Finish the turn in progress at once, instead of coasting on. */
  private settle(): void {
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
  }

  /** Back the camera off along its view direction until the box fits between headline and buttons. */
  private frame(): void {
    if (!this.view) return;
    const { from, min, max } = this.view;
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const back = toScene(from).normalize();
    const right = new Vector3(0, 1, 0).cross(back).normalize();
    const up = back.clone().cross(right);
    const at = toScene(min).add(toScene(max)).multiplyScalar(0.5);
    const tangent = Math.tan((this.camera.fov * Math.PI) / 360);
    const vertical = (tangent * (height - HEADROOM - FOOTROOM)) / height;
    const horizontal = tangent * this.camera.aspect * 0.97;
    let distance = 0;
    for (const x of [min[0], max[0]]) {
      for (const y of [min[1], max[1]]) {
        for (const z of [min[2], max[2]]) {
          const corner = toScene([x, y, z]).sub(at);
          const reach = Math.max(Math.abs(corner.dot(right)) / horizontal, Math.abs(corner.dot(up)) / vertical);
          distance = Math.max(distance, corner.dot(back) + reach);
        }
      }
    }
    this.settle();
    this.camera.setViewOffset(width, height, 0, (FOOTROOM - HEADROOM) / 2, width, height);
    this.controls.target.copy(at);
    this.camera.position.copy(at).addScaledVector(back, distance);
    this.controls.update();
  }
}

/** Free the GPU buffers of a scene that will not be shown again. Shared materials stay. */
export function release(root: Group): void {
  root.traverse((node) => {
    if (node instanceof Mesh || node instanceof Line) (node.geometry as BufferGeometry).dispose();
  });
}

/** CAD (x, y, z) to scene (x, z, -y). */
function toScene([x, y, z]: readonly [number, number, number]): Vector3 {
  return new Vector3(x, z, -y);
}

/** Cutting mat with a 10 mm grid. Numbers count millimetres from mid-travel, positive toward slot 1. */
function mat(ruler: boolean): Mesh {
  const width = 640;
  const depth = 420;
  const scale = 4;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = depth * scale;
  const g = canvas.getContext("2d")!;
  g.scale(scale, scale);
  g.fillStyle = MAT;
  g.fillRect(0, 0, width, depth);
  const lines = (step: number, color: string, thick: number): void => {
    g.strokeStyle = color;
    g.lineWidth = thick;
    g.beginPath();
    for (let x = (width / 2) % step; x <= width; x += step) {
      g.moveTo(x, 0);
      g.lineTo(x, depth);
    }
    for (let y = (depth / 2) % step; y <= depth; y += step) {
      g.moveTo(0, y);
      g.lineTo(width, y);
    }
    g.stroke();
  };
  lines(10, MAT_MINOR, 0.35);
  lines(50, MAT_MAJOR, 0.6);
  g.fillStyle = MAT_TEXT;
  g.font = "600 7px 'Archivo Variable', sans-serif";
  g.textAlign = "center";
  for (let x = -250; ruler && x <= 250; x += 50) {
    g.save();
    g.translate(width / 2 + x, depth / 2 - 72);
    g.rotate(Math.PI);
    g.fillText(String(-x).replace("-", "−"), 0, 0);
    g.restore();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const mesh = new Mesh(
    new PlaneGeometry(width, depth),
    new MeshStandardMaterial({ map: texture, roughness: 0.95, metalness: 0, envMapIntensity: 0.3 }),
  );
  mesh.receiveShadow = true;
  return mesh;
}
