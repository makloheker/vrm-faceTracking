import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";

import {
  FaceLandmarker,
  PoseLandmarker,
  FilesetResolver
} from "@mediapipe/tasks-vision";

const container = document.getElementById("canvas-container");
const statusEl = document.getElementById("status");
const avatarSelect = document.getElementById("avatarSelect");
const bodyToggle = document.getElementById("bodyToggle");
const webcamVideo = document.getElementById("webcam");

// ======================
// THREE + VRM setup
// ======================
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020617);

const camera = new THREE.PerspectiveCamera(
  35,
  container.clientWidth / container.clientHeight,
  0.1,
  100
);
camera.position.set(0, 1.6, 5);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(container.clientWidth, container.clientHeight);
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.4, 0);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0xffffff, 0x111827, 0.8));
const dirLight = new THREE.DirectionalLight(0xffffff, 1);
dirLight.position.set(1, 3, 2);
scene.add(dirLight);

const groundGeo = new THREE.CircleGeometry(6, 64);
const groundMat = new THREE.MeshStandardMaterial({
  color: 0x020617,
  roughness: 1,
  metalness: 0
});
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.y = 0;
scene.add(ground);

const clock = new THREE.Clock();

function createVRMLoader() {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  return loader;
}

let currentVRM = null;

// ======================
// MediaPipe Tasks-vision
// ======================
let faceLandmarker = null;
let poseLandmarker = null;
let trackingReady = false;
let lastVideoTime = -1;

async function initMediaPipe() {
  try {
    statusEl.textContent = "Loading MediaPipe (Tasks Vision)...";

    // path wasm resmi dari docs Google (CDN) :contentReference[oaicite:1]{index=1}
    const wasmRoot =
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";

    const vision = await FilesetResolver.forVisionTasks(wasmRoot);

    // model face & pose pakai URL resmi Google (boleh kamu ganti ke lokal nanti)
    const FACE_MODEL_URL =
      "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task";
    const POSE_MODEL_URL =
      "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task";

    faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: FACE_MODEL_URL
      },
      runningMode: "VIDEO",
      numFaces: 1
    });

    poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: POSE_MODEL_URL
      },
      runningMode: "VIDEO"
    });

    statusEl.textContent = "MediaPipe siap. Mengaktifkan kamera...";
    await startCamera();

    trackingReady = true;
    statusEl.textContent =
      "Kamera aktif. Face tracking ON, body tracking opsional.";
    trackingLoop();
  } catch (err) {
    console.error("initMediaPipe error:", err);
    statusEl.textContent = "Gagal load MediaPipe. Cek koneksi/model.";
  }
}

async function startCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user" },
    audio: false
  });
  webcamVideo.srcObject = stream;

  return new Promise((resolve) => {
    webcamVideo.onloadedmetadata = () => {
      webcamVideo.play();
      resolve();
    };
  });
}

// ======================
// Apply tracking ke VRM
// ======================
function applyFaceToVRM(face) {
  if (!currentVRM) return;

  const head = currentVRM.humanoid.getNormalizedBoneNode("head");
  if (!head) return;

  const leftEye = face[33];
  const rightEye = face[263];
  const nose = face[1];

  const dx = rightEye.x - leftEye.x;   // yaw
  const dy = nose.y - leftEye.y;       // pitch

  // skala biar tracking halus
  const yaw  = -dx * 1.8;  
  const pitch = (dy - 0.02) * 2.2;

  // quaternion baru
  const q = new THREE.Quaternion();

  // rotasi head VRM adalah (pitch, yaw, roll)
  q.setFromEuler(new THREE.Euler(
    pitch,
    yaw,
    0,     // roll tidak kita pakai dulu
    "XYZ"
  ));

  head.quaternion.slerp(q, 0.45); // smoothing biar halus
}


function applyBodyToVRM(poseLandmarks) {
  if (!currentVRM || !poseLandmarks) return;

  const humanoid = currentVRM.humanoid;
  const spine = humanoid.getBoneNode("spine");
  const leftUpperArm = humanoid.getBoneNode("leftUpperArm");
  const rightUpperArm = humanoid.getBoneNode("rightUpperArm");
  if (!spine || !leftUpperArm || !rightUpperArm) return;

  const lShoulder = poseLandmarks[11];
  const rShoulder = poseLandmarks[12];
  const lElbow = poseLandmarks[13];
  const rElbow = poseLandmarks[14];

  const shoulderDiffY = lShoulder.y - rShoulder.y;
  spine.rotation.z = shoulderDiffY * 2.0;

  const leftArmLift = lShoulder.y - lElbow.y;
  const rightArmLift = rShoulder.y - rElbow.y;

  leftUpperArm.rotation.x = leftArmLift * 4.0;
  rightUpperArm.rotation.x = rightArmLift * 4.0;
}

async function trackingLoop() {
  if (!trackingReady) return;

  const videoTime = webcamVideo.currentTime;
  const nowMs = performance.now();

  if (videoTime > 0 && videoTime !== lastVideoTime) {
    lastVideoTime = videoTime;

    if (faceLandmarker) {
      const faceResult = await faceLandmarker.detectForVideo(
        webcamVideo,
        nowMs
      );
      if (faceResult.faceLandmarks && faceResult.faceLandmarks.length > 0) {
        applyFaceToVRM(faceResult.faceLandmarks[0]);
      }
    }

    if (bodyToggle.checked && poseLandmarker) {
      const poseResult = await poseLandmarker.detectForVideo(
        webcamVideo,
        nowMs
      );
      if (poseResult.poseLandmarks && poseResult.poseLandmarks.length > 0) {
        applyBodyToVRM(poseResult.poseLandmarks[0]);
      }
    }
  }

  requestAnimationFrame(trackingLoop);
}

// ======================
// Load VRM avatar
// ======================
async function loadAvatar(path) {
  

  if (!path) return;
  try {
    statusEl.textContent = "Loading avatar: " + path;

    if (currentVRM) {
      const head = currentVRM.humanoid.getNormalizedBoneNode("head");
      head.rotation.order = "YXZ";
      head.rotation.x += Math.PI * 0.02;   // kalibrasi kecil

      scene.remove(currentVRM.scene);
      currentVRM.dispose();
      currentVRM = null;
    }

    const loader = createVRMLoader();
    const gltf = await loader.loadAsync(path);
    const vrm = gltf.userData.vrm;
    currentVRM = vrm;

    VRMUtils.removeUnnecessaryJoints(vrm.scene);
    VRMUtils.removeUnnecessaryVertices(vrm.scene);

    vrm.scene.position.set(0, 0, 0);
    scene.add(vrm.scene);

    statusEl.textContent =
      "Avatar siap. Pastikan kamera diizinkan. Body tracking opsional.";
  } catch (err) {
    console.error("loadAvatar error:", err);
    statusEl.textContent = "Gagal load avatar. Cek path file .vrm.";
  }
}

// ======================
// Render loop
// ======================
function animate() {
  requestAnimationFrame(animate);
  const delta = clock.getDelta();

  if (currentVRM) currentVRM.update(delta);
  controls.update();
  renderer.render(scene, camera);
}
animate();

window.addEventListener("resize", () => {
  const w = container.clientWidth;
  const h = container.clientHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
});

// ======================
// Inisialisasi avatar list
// ======================
function initAvatarList() {
  // kamu bisa ganti hardcode ini jadi fetch JSON, dsb
  const avatars = ["ava1.vrm", "ava2.vrm"];

  avatars.forEach((file) => {
    const opt = document.createElement("option");
    opt.value = `/avatars/${file}`;
    opt.textContent = file;
    avatarSelect.appendChild(opt);
  });

  if (avatars.length > 0) {
    avatarSelect.value = `/avatars/${avatars[0]}`;
    loadAvatar(avatarSelect.value);
  }
}

avatarSelect.addEventListener("change", () => {
  loadAvatar(avatarSelect.value);
});

// ======================
// Start semuanya
// ======================
initAvatarList();
initMediaPipe();
