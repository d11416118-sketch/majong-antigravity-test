// The table and the local player's portrait share a WebGL renderer.
// three.js is loaded only when the player switches the table to 3D.
import { createTileAtlas, createTileBodyGeometry, createTileFaceGeometry } from "./tile-models.js";
import { createHandRig, createImpactBursts } from "./discard-hand.js";

let THREE = null;
let GLTFLoaderClass = null;
// Set once three.js has loaded.
let WORLD_UP = null;
let X_AXIS = null;

async function loadThree() {
    if (!THREE) {
        const [threeModule, loaderModule] = await Promise.all([
            import("three"),
            import("three/addons/loaders/GLTFLoader.js"),
        ]);
        THREE = threeModule;
        GLTFLoaderClass = loaderModule.GLTFLoader;
    }
    return THREE;
}

// Phones and tablets: no shadows, smaller tile texture, lower pixel ratio.
const LOW_POWER = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
const CAN_HOVER = Boolean(window.matchMedia?.("(hover: hover)")?.matches);
// With reduced motion the tile just slides to the table: no hand, no burst.
const REDUCED_MOTION = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

const POSITIONS = ["bottom", "right", "top", "left"];
// Each seat has its own frame: local +z points from the table centre towards that player,
// local +x is that player's right hand.
const SEAT_ANGLES = { bottom: 0, right: Math.PI / 2, top: Math.PI, left: -Math.PI / 2 };

// Table units are about 1 cm.
const TILE = { w: 2.6, h: 3.5, d: 2.0 };
const TILE_GAP = 0.08;
const TABLE_HALF = 46;
const RIM = 4;
const RIM_HEIGHT = 1.8;
const HAND_Z = 38;
// Your own hand leans back this much (radians) so the tops of the tiles show.
const HELD_HAND_LEAN = -0.38;
const MELD_Z = 32.5;
const MELD_RIGHT = 21;
const MELD_GAP = 0.9;
const DISCARD_START = 11.5;
const DISCARD_COLS = 8;
// Flowers: left of the discards. Kept clear of the near edge, where your big hand is.
const FLOWER_LEFT = -33.2;
const FLOWER_START = 22.5;
const FLOWER_COLS = 4;
const MAX_TILES = 200;

// Characters stand behind the table edge with their heads this high above the table, so a
// standing model reads as a player seated at the table. Below the table top they fade out
// (to transparent, so any page background shows through), then are not drawn at all:
// no legs or coat tails beside the table.
const CHARACTER_HEIGHT = 128;
const CHARACTER_HEAD_ABOVE_TABLE = 40;
// Distance from the table centre to the model's centre. At rim height the body sticks out
// 17.7 units in front of its centre (the head leans further, but above the table) and the
// rim's outer edge is at 50: 69 leaves about one unit, less would push the body into the rim.
const CHARACTER_DISTANCE = 69;
// The GLB's shoulder line runs about 21 degrees towards +Z across the chest.
const TORSO_CORRECTION = 21 * Math.PI / 180;
// Fade band, in world height (table top = 0): fully drawn above FADE_TOP, invisible at
// FADE_BOTTOM, not drawn below it.
const CHARACTER_FADE_TOP = 14;
const CHARACTER_FADE_BOTTOM = -10;

const DISCARD_ANIMATION_MS = 380;
// A discard played by hand: reach for the tile, pinch it, carry it over, slap it down,
// hold it a moment, let go and pull back. Times in ms from the start.
const HAND_STEPS = { grab: 80, carry: 290, slam: 85, press: 100, retract: 340 };
const HAND_REACH_MS = 230;
// Your own hand starts just below the screen, so it needs less time to get there.
const MY_HAND_REACH_MS = 150;
// Fingers point a little down towards the table; the wrist flicks further on the slap.
const HAND_PITCH = 0.32;
const HAND_SNAP = 0.2;
// Turned a little towards the player's left, as a right hand reaching forward is.
const HAND_YAW = 0.45;
const HAND_COLORS = {
    // Others: the characters' pale suit, navy trim, white shirt cuff.
    other: { skin: 0xf2cfb8, sleeve: 0xd8dae2, band: 0x2c3654, cuff: 0xf6f4ee },
    // You: a dark sleeve with a gold band, so your hand reads as yours.
    me: { skin: 0xf0c9ae, sleeve: 0x27314b, band: 0xc9a24a, cuff: 0xf3f0e8 },
};
const WIND_NAMES = ["東", "南", "西", "北"];

export class Table3D {
    constructor({ canvas, stage, onTileClick, getSelection, onLook }) {
        this.onLook = onLook;
        this.looks = new Map();
        this.yaw = 0;
        this.pitch = 0;
        this.canvas = canvas;
        this.stage = stage;
        this.onTileClick = onTileClick;
        this.getSelection = getSelection;
        // At table size the light model (a tenth of the triangles, a quarter of the texture)
        // looks the same as the full one, so every device uses it.
        this.modelUrl = canvas?.dataset.modelLite || canvas?.dataset.modelUrl;

        this.renderer = null;
        this.scene = null;
        this.camera = null;
        this.state = null;
        this.myUid = null;
        this.enabled = false;
        this.started = false;
        this.sceneReady = false;
        this.needsRender = false;
        this.frameRequest = 0;
        this.viewport = { width: 1, height: 1 };

        this.hoverIndex = null;
        this.handPicks = [];
        this.previousHand = null;
        this.discardCounts = new Map();
        this.animations = new Map();
        this.characters = new Map();
        this.characterPrototype = null;
        this.centerKey = "";
        this.feltColor = "";

        document.addEventListener("visibilitychange", () => this.invalidate());
    }

    // game.js calls this after every state update: only act when the mode really changes.
    setEnabled(enabled) {
        const next = Boolean(enabled);
        if (!this.canvas || next === this.enabled) {
            return;
        }
        if (next) {
            // Do not animate discards that happened while the 3D view was off.
            this.discardCounts.clear();
        }
        this.enabled = next;
        if (!next) this.changeView(0, 0);
        this.syncActiveClass();
        if (this.enabled) {
            this.start();
            this.resize();
            this.layout();
        }
    }

    updateState(state, myUid) {
        this.state = state;
        this.myUid = myUid;
        // While the 2D view is on nothing is laid out; switching to 3D lays out the latest state.
        this.layout();
    }

    // Called when the selected or recommended hand tile changes.
    refreshSelection() {
        if (this.enabled) {
            this.layout();
        }
    }

    start() {
        if (this.started || !this.canvas || !this.stage) {
            return;
        }
        this.started = true;
        loadThree()
            .then(() => this.initScene())
            .catch((error) => this.showError(error));
    }

    initScene() {
        try {
            this.renderer = new THREE.WebGLRenderer({
                canvas: this.canvas,
                alpha: true,
                antialias: true,
                powerPreference: LOW_POWER ? "low-power" : "high-performance",
            });
        } catch (error) {
            this.showError(error);
            return;
        }

        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, LOW_POWER ? 1.5 : 2));
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.0;
        this.renderer.shadowMap.enabled = !LOW_POWER;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

        WORLD_UP = new THREE.Vector3(0, 1, 0);
        X_AXIS = new THREE.Vector3(1, 0, 0);
        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(45, 1, 1, 800);
        this.tmpObject = new THREE.Object3D();
        this.tmpMatrix = new THREE.Matrix4();
        this.tmpVector = new THREE.Vector3();
        this.white = new THREE.Color(1, 1, 1);
        this.tints = {
            recommended: new THREE.Color().setStyle("#9df2d6", THREE.SRGBColorSpace),
            latest: new THREE.Color().setStyle("#ffe3a1", THREE.SRGBColorSpace),
            hover: new THREE.Color().setStyle("#fff6dc", THREE.SRGBColorSpace),
        };
        this.characterFade = {
            top: { value: CHARACTER_FADE_TOP },
            bottom: { value: CHARACTER_FADE_BOTTOM },
        };
        this.seatMatrices = {};
        POSITIONS.forEach((position) => {
            this.seatMatrices[position] = new THREE.Matrix4().makeRotationY(SEAT_ANGLES[position]);
        });

        this.addLights();
        this.addTable();
        this.addTiles();
        this.addCenterPanel();
        this.addTurnMarker();
        this.handRigs = new Map();
        this.bursts = createImpactBursts(THREE, { lowPower: LOW_POWER });
        this.scene.add(this.bursts.group);
        this.fitPoints = buildFitPoints();
        this.bindPointer();

        new ResizeObserver(() => this.resize()).observe(this.stage);
        this.sceneReady = true;
        this.syncActiveClass();
        this.resize();
        this.layout();

        if (this.modelUrl) {
            new GLTFLoaderClass().load(
                this.modelUrl,
                (gltf) => this.handleModelLoaded(gltf.scene),
                undefined,
                (error) => console.warn("Game character model failed to load", error)
            );
        }
    }

    addLights() {
        this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x1d2b26, 1.9));

        const key = new THREE.DirectionalLight(0xfff0d8, 2.1);
        key.position.set(28, 120, 70);
        key.castShadow = !LOW_POWER;
        key.shadow.mapSize.set(1024, 1024);
        key.shadow.camera.left = -56;
        key.shadow.camera.right = 56;
        key.shadow.camera.top = 56;
        key.shadow.camera.bottom = -56;
        key.shadow.camera.near = 40;
        key.shadow.camera.far = 220;
        key.shadow.bias = -0.0006;
        key.shadow.normalBias = 0.03;
        this.scene.add(key);

        const rim = new THREE.DirectionalLight(0x9cc8ff, 0.7);
        rim.position.set(-70, 60, -50);
        this.scene.add(rim);
    }

    addTable() {
        const feltCanvas = document.createElement("canvas");
        feltCanvas.width = 256;
        feltCanvas.height = 256;
        this.feltCanvas = feltCanvas;
        this.feltTexture = new THREE.CanvasTexture(feltCanvas);
        this.feltTexture.colorSpace = THREE.SRGBColorSpace;
        this.drawFelt();

        const felt = new THREE.Mesh(
            new THREE.PlaneGeometry(TABLE_HALF * 2, TABLE_HALF * 2),
            new THREE.MeshLambertMaterial({ map: this.feltTexture })
        );
        felt.rotation.x = -Math.PI / 2;
        felt.receiveShadow = !LOW_POWER;
        this.scene.add(felt);

        this.woodMaterial = new THREE.MeshPhongMaterial({ color: 0x8a5a36, shininess: 28, specular: 0x2a1c10 });
        const outer = TABLE_HALF + RIM;
        const rimGeometry = new THREE.BoxGeometry(outer * 2, RIM_HEIGHT + 0.6, RIM);
        const sideGeometry = new THREE.BoxGeometry(RIM, RIM_HEIGHT + 0.6, TABLE_HALF * 2);
        const rimY = (RIM_HEIGHT - 0.6) / 2;
        [
            [rimGeometry, 0, TABLE_HALF + RIM / 2],
            [rimGeometry, 0, -TABLE_HALF - RIM / 2],
            [sideGeometry, TABLE_HALF + RIM / 2, 0],
            [sideGeometry, -TABLE_HALF - RIM / 2, 0],
        ].forEach(([geometry, x, z]) => {
            const piece = new THREE.Mesh(geometry, this.woodMaterial);
            piece.position.set(x, rimY, z);
            piece.receiveShadow = !LOW_POWER;
            this.scene.add(piece);
        });

        const body = new THREE.Mesh(
            new THREE.BoxGeometry(outer * 2, 8, outer * 2),
            new THREE.MeshLambertMaterial({ color: 0x4a2e1b })
        );
        body.position.y = -4.6;
        this.scene.add(body);
    }

    drawFelt() {
        const style = getComputedStyle(document.body);
        const felt = style.getPropertyValue("--felt").trim() || "#17604d";
        const feltDark = style.getPropertyValue("--felt-dark").trim() || "#0f3d35";
        const key = `${felt}|${feltDark}`;
        if (key === this.feltColor) {
            return;
        }
        this.feltColor = key;
        const ctx = this.feltCanvas.getContext("2d");
        const gradient = ctx.createRadialGradient(128, 128, 10, 128, 128, 180);
        gradient.addColorStop(0, felt);
        gradient.addColorStop(1, feltDark);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 256, 256);
        this.feltTexture.needsUpdate = true;
    }

    addTiles() {
        this.atlas = createTileAtlas(THREE, { size: LOW_POWER ? 512 : 1024 });
        this.atlas.texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());

        const bodyGeometry = createTileBodyGeometry(THREE, { width: TILE.w, height: TILE.h, depth: TILE.d });
        const faceGeometry = createTileFaceGeometry(THREE, { width: TILE.w, height: TILE.h, depth: TILE.d });

        const bodyMaterial = new THREE.MeshPhongMaterial({
            vertexColors: true,
            shininess: 55,
            specular: 0x2b2b2b,
        });
        const faceMaterial = new THREE.MeshPhongMaterial({
            map: this.atlas.texture,
            shininess: 55,
            specular: 0x2b2b2b,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
        });
        // Every face instance reads its own cell of the tile atlas.
        faceMaterial.onBeforeCompile = (shader) => {
            shader.vertexShader = shader.vertexShader
                .replace("#include <common>", "#include <common>\nattribute vec4 faceRect;")
                .replace("#include <uv_vertex>", "#include <uv_vertex>\n\tvMapUv = uv * faceRect.zw + faceRect.xy;");
        };

        this.tileBodies = new THREE.InstancedMesh(bodyGeometry, bodyMaterial, MAX_TILES);
        this.tileFaces = new THREE.InstancedMesh(faceGeometry, faceMaterial, MAX_TILES);
        this.faceRects = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TILES * 4), 4);
        faceGeometry.setAttribute("faceRect", this.faceRects);
        for (let index = 0; index < MAX_TILES; index += 1) {
            this.tileFaces.setColorAt(index, this.white);
        }
        [this.tileBodies, this.tileFaces].forEach((mesh) => {
            mesh.count = 0;
            mesh.frustumCulled = false;
            mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this.scene.add(mesh);
        });
        this.tileBodies.castShadow = !LOW_POWER;
        this.tileBodies.receiveShadow = !LOW_POWER;
    }

    addCenterPanel() {
        const canvas = document.createElement("canvas");
        canvas.width = 256;
        canvas.height = 256;
        this.centerCanvas = canvas;
        this.centerTexture = new THREE.CanvasTexture(canvas);
        this.centerTexture.colorSpace = THREE.SRGBColorSpace;
        this.centerTexture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());

        const panel = new THREE.Mesh(
            new THREE.PlaneGeometry(20, 20),
            new THREE.MeshBasicMaterial({ map: this.centerTexture, transparent: true, toneMapped: false })
        );
        panel.rotation.x = -Math.PI / 2;
        panel.position.y = 0.05;
        this.scene.add(panel);
    }

    addTurnMarker() {
        this.turnMarker = new THREE.Mesh(
            new THREE.BoxGeometry(36, 0.25, 1.4),
            new THREE.MeshBasicMaterial({ color: 0xffc94d, toneMapped: false })
        );
        this.turnMarker.visible = false;
        this.scene.add(this.turnMarker);
    }

    handleModelLoaded(model) {
        this.characterPrototype = normalizeModel(model);
        addCharacterFade(this.characterPrototype, this.characterFade);
        this.preview = new THREE.Scene();
        this.preview.add(new THREE.HemisphereLight(0xffffff, 0xdde8ff, 1.8));
        const key = new THREE.DirectionalLight(0xfff6ec, 2);
        key.position.set(1, 2, 3);
        this.preview.add(key);
        this.previewCamera = new THREE.OrthographicCamera(-19, 19, 19, -19, 1, 150);
        this.previewCamera.position.set(0, 24, 80);
        this.layout();
    }

    syncActiveClass() {
        this.stage?.classList.toggle("table3d-active", this.enabled && this.sceneReady);
    }

    // ---------- Layout ----------

    layout() {
        if (!this.sceneReady || !this.enabled) {
            return;
        }
        this.drawFelt();

        const state = this.state;
        const players = state?.players || [];
        const me = players.find((player) => player.uid === this.myUid);
        const myIdx = me ? me.idx : 0;
        const selection = this.getSelection?.() || {};
        const now = performance.now();

        this.bodyCount = 0;
        this.faceCount = 0;
        const handPicks = [];
        const seenUids = new Set();
        const occupied = new Map();

        players.forEach((player) => {
            const position = POSITIONS[(player.idx - myIdx + 4) % 4];
            const seat = this.seatMatrices[position];
            const isMe = player.uid === this.myUid;
            seenUids.add(player.uid);
            occupied.set(position, player.uid);

            this.placeHand(seat, player, isMe, selection, handPicks);
            this.placeMelds(seat, player.melds || []);
            this.placeFlowers(seat, player.flowers || []);
            this.placeDiscards(seat, position, player, state, isMe, now);
        });

        this.discardCounts.forEach((_count, uid) => {
            if (!seenUids.has(uid)) {
                this.discardCounts.delete(uid);
                this.animations.delete(uid);
            }
        });

        this.tileBodies.count = this.bodyCount;
        this.tileFaces.count = this.faceCount;
        this.tileBodies.instanceMatrix.needsUpdate = true;
        this.tileFaces.instanceMatrix.needsUpdate = true;
        this.tileFaces.instanceColor.needsUpdate = true;
        this.faceRects.needsUpdate = true;

        this.handPicks = handPicks;
        this.previousHand = {
            selected: Number.isInteger(selection.selected) ? selection.selected : null,
            matrices: handPicks.map((pick) => pick.matrix),
        };

        this.updateCharacters(occupied);
        this.updateTurnMarker(state, myIdx);
        this.updateCenterPanel(state, myIdx);
        this.invalidate();
    }

    placeHand(seat, player, isMe, selection, handPicks) {
        const codes = isMe && Array.isArray(player.hand) ? player.hand : null;
        if (codes && this.handFrame) {
            this.placeHeldHand(codes, selection, handPicks);
            return;
        }

        const count = codes ? codes.length : Math.max(0, Number(player.hand_count) || 0);
        const step = TILE.w + TILE_GAP;
        const startX = -((count - 1) * step) / 2;
        for (let index = 0; index < count; index += 1) {
            const matrix = this.composeTile(seat, startX + index * step, TILE.h / 2, HAND_Z, 0, 1);
            this.pushBody(matrix);
            if (codes) {
                this.pushFace(matrix, codes[index], this.white);
                handPicks.push({ index, matrix: matrix.clone() });
            }
        }
    }

    // Your hand is held up in front of the camera along the bottom of the screen, sized to
    // the screen width (like the 2D hand), and leaning back so the tiles still look solid.
    placeHeldHand(codes, selection, handPicks) {
        const frame = this.handFrame;
        const count = codes.length;
        const step = (TILE.w + TILE_GAP) * frame.scale;
        const startX = -((count - 1) * step) / 2;
        const position = new THREE.Vector3();
        const scale = new THREE.Vector3().setScalar(frame.scale);

        for (let index = 0; index < count; index += 1) {
            let lift = 0;
            let tint = this.white;
            if (index === selection.selected) {
                lift = 0.42;
            } else if (index === this.hoverIndex) {
                lift = 0.2;
                tint = this.tints.hover;
            }
            if (index === selection.recommended) {
                lift = Math.max(lift, 0.2);
                tint = this.tints.recommended;
            }
            position.copy(frame.origin)
                .addScaledVector(frame.right, startX + index * step)
                .addScaledVector(frame.up, (TILE.h / 2 + lift * TILE.h) * frame.scale);
            const matrix = new THREE.Matrix4().compose(position, frame.quaternion, scale);
            this.pushBody(matrix);
            this.pushFace(matrix, codes[index], tint);
            handPicks.push({ index, matrix });
        }
    }

    placeMelds(seat, melds) {
        let cursor = MELD_RIGHT;
        melds.forEach((meld) => {
            const tiles = meld.tiles || [meld.tile, meld.tile, meld.tile];
            const width = tiles.length * (TILE.w + TILE_GAP);
            let x = cursor - width + TILE.w / 2;
            tiles.forEach((tile) => {
                this.placeFlat(seat, x, MELD_Z, tile);
                x += TILE.w + TILE_GAP;
            });
            cursor -= width + MELD_GAP;
        });
    }

    placeFlowers(seat, flowers) {
        flowers.forEach((tile, index) => {
            const column = index % FLOWER_COLS;
            const row = Math.floor(index / FLOWER_COLS);
            const x = FLOWER_LEFT + TILE.w / 2 + column * (TILE.w + TILE_GAP);
            const z = FLOWER_START + TILE.h / 2 + row * (TILE.h + TILE_GAP);
            this.placeFlat(seat, x, z, tile);
        });
    }

    placeDiscards(seat, position, player, state, isMe, now) {
        const discards = player.discards || player.graveyard || [];
        const latest = state?.last_discard && state.last_discard.from_idx === player.idx
            ? state.last_discard.tile
            : null;
        const rowWidth = DISCARD_COLS * (TILE.w + TILE_GAP) - TILE_GAP;

        let lastBody = -1;
        let lastFace = -1;
        let lastMatrix = null;
        discards.forEach((tile, index) => {
            const column = index % DISCARD_COLS;
            const row = Math.floor(index / DISCARD_COLS);
            const x = -rowWidth / 2 + TILE.w / 2 + column * (TILE.w + TILE_GAP);
            const z = DISCARD_START + TILE.h / 2 + row * (TILE.h + TILE_GAP);
            const isLatest = index === discards.length - 1 && latest === tile;
            const placed = this.placeFlat(seat, x, z, tile, isLatest ? this.tints.latest : this.white);
            lastBody = placed.body;
            lastFace = placed.face;
            lastMatrix = placed.matrix;
        });

        const uid = player.uid;
        const previousCount = this.discardCounts.get(uid);
        this.discardCounts.set(uid, discards.length);
        const running = this.animations.get(uid);

        if (previousCount !== undefined && discards.length === previousCount + 1 && lastMatrix) {
            const from = this.discardOrigin(seat, player, isMe);
            this.animations.set(uid, {
                count: discards.length,
                body: lastBody,
                face: lastFace,
                start: now,
                from: decompose(from),
                to: decompose(lastMatrix),
                hand: REDUCED_MOTION ? null : this.planHand(position, isMe),
            });
        } else if (running && running.count === discards.length && lastMatrix && !running.tileGone) {
            // Same discard, new layout: keep animating, with the fresh instance slots.
            running.body = lastBody;
            running.face = lastFace;
            running.to = decompose(lastMatrix);
        } else if (running && running.hand) {
            // The tile was claimed (or the layout changed): the hand lets go and fades away.
            running.tileGone = true;
            running.goneAt = running.goneAt ?? now;
        } else if (running) {
            this.animations.delete(uid);
        }
    }

    // Keep each short sleeve angled back toward its own seat.
    planHand(position, isMe) {
        const seat = this.seatMatrices[position];
        const seatQuaternion = new THREE.Quaternion().setFromRotationMatrix(seat);
        const quaternion = seatQuaternion.clone()
            .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI + HAND_YAW, 0)))
            .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(HAND_PITCH, 0, -0.14)));
        const sleeveDirection = new THREE.Vector3(0.48, 0.04, 1).normalize().applyQuaternion(seatQuaternion);
        let rest;
        if (isMe && this.handFrame) {
            // The local hand rises from below the screen.
            const camera = this.camera;
            const depth = camera.position.distanceTo(this.handFrame.origin);
            const ray = new THREE.Vector3(0.3, -1.4, 0.5).unproject(camera).sub(camera.position);
            rest = camera.position.clone().addScaledVector(ray.normalize(), depth * 0.85);
        } else {
            rest = new THREE.Vector3(7, 11, CHARACTER_DISTANCE - 26).applyMatrix4(seat);
        }

        const reach = isMe ? MY_HAND_REACH_MS : HAND_REACH_MS;
        // grab: the reach ends and the fingers close; carry: the tile leaves; impact: it lands.
        const grab = reach;
        const carry = grab + HAND_STEPS.grab;
        const impact = carry + HAND_STEPS.carry + HAND_STEPS.slam;
        const release = impact + HAND_STEPS.press;
        return {
            rig: this.handRig(isMe ? "me" : position, isMe),
            isMe,
            quaternion,
            sleeveDirection,
            rest,
            times: { grab, carry, impact, release, end: release + HAND_STEPS.retract },
            impacted: false,
        };
    }

    handRig(key, isMe) {
        let rig = this.handRigs.get(key);
        if (!rig) {
            rig = createHandRig(THREE, { ...(isMe ? HAND_COLORS.me : HAND_COLORS.other), castShadow: !LOW_POWER });
            this.scene.add(rig.root);
            this.handRigs.set(key, rig);
        }
        return rig;
    }

    discardOrigin(seat, player, isMe) {
        const previous = this.previousHand;
        if (isMe && previous && previous.selected !== null && previous.matrices[previous.selected]) {
            return previous.matrices[previous.selected];
        }
        if (isMe && this.handFrame) {
            const frame = this.handFrame;
            const position = frame.origin.clone().addScaledVector(frame.up, (TILE.h / 2) * frame.scale);
            return new THREE.Matrix4().compose(position, frame.quaternion, new THREE.Vector3().setScalar(frame.scale));
        }
        // Another player: the tile at the right end of their row (where a drawn tile sits).
        const count = Math.max(0, Number(player?.hand_count) || 0);
        const step = TILE.w + TILE_GAP;
        return this.composeTile(seat, (count * step) / 2 + step * 0.35, TILE.h / 2, HAND_Z, 0, 1);
    }

    placeFlat(seat, x, z, tile, tint = this.white) {
        const faceDown = !tile || tile === "BACK";
        const matrix = this.composeTile(seat, x, TILE.d / 2, z, faceDown ? Math.PI / 2 : -Math.PI / 2, 1);
        const body = this.pushBody(matrix);
        const face = faceDown ? -1 : this.pushFace(matrix, tile, tint);
        return { body, face, matrix };
    }

    composeTile(seat, x, y, z, tiltX, scale) {
        const object = this.tmpObject;
        object.position.set(x, y, z);
        object.rotation.set(tiltX, 0, 0);
        object.scale.setScalar(scale);
        object.updateMatrix();
        return new THREE.Matrix4().multiplyMatrices(seat, object.matrix);
    }

    pushBody(matrix) {
        if (this.bodyCount >= MAX_TILES) {
            return -1;
        }
        const index = this.bodyCount;
        this.tileBodies.setMatrixAt(index, matrix);
        this.bodyCount += 1;
        return index;
    }

    pushFace(matrix, code, tint) {
        if (this.faceCount >= MAX_TILES) {
            return -1;
        }
        const index = this.faceCount;
        const rect = this.atlas.rectFor(code);
        this.tileFaces.setMatrixAt(index, matrix);
        this.tileFaces.setColorAt(index, tint);
        this.faceRects.setXYZW(index, rect.x, rect.y, rect.w, rect.h);
        this.faceCount += 1;
        return index;
    }

    updateCharacters(occupied) {
        if (!this.characterPrototype) {
            return;
        }
        POSITIONS.forEach((position) => {
            let character = this.characters.get(position);
            if (!character && occupied.has(position)) {
                character = createCharacter(this.characterPrototype);
                character.position.y = CHARACTER_HEAD_ABOVE_TABLE - CHARACTER_HEIGHT;
                if (position === "bottom") {
                    this.preview.add(character);
                } else {
                    // Centre each torso on its rail, with shoulders parallel to the tiles.
                    character.position.z = CHARACTER_DISTANCE;
                    character.position.x = 3; // Centre the chest after rotating the off-axis mesh.
                    character.position.applyMatrix4(this.seatMatrices[position]);
                    character.rotation.y = SEAT_ANGLES[position] + Math.PI + TORSO_CORRECTION;
                    this.scene.add(character);
                }
                this.characters.set(position, character);
            }
            if (character) {
                character.visible = occupied.has(position);
                character.uid = occupied.get(position);
            }
        });
    }

    updateTurnMarker(state, myIdx) {
        const active = state?.state === "PLAYER_TURN" && Number.isInteger(state.current_turn_idx);
        this.turnMarker.visible = Boolean(active);
        if (!active) {
            return;
        }
        const position = POSITIONS[(state.current_turn_idx - myIdx + 4) % 4];
        const local = new THREE.Vector3(0, RIM_HEIGHT + 0.15, TABLE_HALF + RIM / 2);
        this.turnMarker.position.copy(local.applyMatrix4(this.seatMatrices[position]));
        this.turnMarker.rotation.set(0, SEAT_ANGLES[position], 0);
    }

    updateCenterPanel(state, myIdx) {
        const dealer = Number(state?.dealer_idx || 0);
        const active = state?.state === "PLAYER_TURN" ? (Number(state.current_turn_idx) - myIdx + 4) % 4 : -1;
        const wall = state?.wall_remaining_count ?? "";
        const winds = [0, 1, 2, 3].map((relative) => WIND_NAMES[(myIdx + relative - dealer + 8) % 4]);
        const key = `${winds.join("")}|${active}|${wall}`;
        if (key === this.centerKey) {
            return;
        }
        this.centerKey = key;
        drawCenterPanel(this.centerCanvas.getContext("2d"), winds, active, wall);
        this.centerTexture.needsUpdate = true;
    }

    // ---------- Camera and labels ----------

    resize() {
        if (!this.renderer || !this.camera || !this.stage) {
            return;
        }
        const width = Math.max(1, this.stage.clientWidth);
        const height = Math.max(1, this.stage.clientHeight);
        if (width === this.viewport.width && height === this.viewport.height && this.handFrame) {
            return;
        }
        this.viewport = { width, height };
        this.renderer.setSize(width, height, false);
        this.fitCamera(width, height);
        this.updateLabels();
        // Your hand is placed relative to the camera, so lay the tiles out again.
        this.layout();
    }

    // Look down from behind your seat. The bottom band of the screen is kept for your hand;
    // the camera moves back until the table and the player across fit the rest, and a lens
    // shift centres them there without changing the angle.
    fitCamera(width, height) {
        const camera = this.camera;
        const aspect = width / height;
        const portrait = aspect < 1;
        camera.aspect = aspect;
        camera.fov = portrait ? 58 : 44;
        camera.clearViewOffset();

        // Hand tile width in pixels: the hand spans most of the screen width, within limits.
        const tilePx = clamp((width * 0.95) / 17.6, 16, LOW_POWER ? 54 : 46);
        const handBandPx = tilePx * (TILE.h / TILE.w) * 1.42 + 6;
        const reserve = Math.min(0.42, handBandPx / height);

        const pitch = THREE.MathUtils.degToRad((portrait ? 66 : 50) + this.pitch * 12);
        const target = new THREE.Vector3(0, 0, 4);
        const direction = new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch));
        direction.applyAxisAngle(WORLD_UP, this.yaw * 0.48);
        const margin = 0.03;
        const availableX = 2 - 2 * margin;
        const availableY = 2 - 2 * reserve - margin;

        const measure = (distance) => {
            camera.position.copy(target).addScaledVector(direction, distance);
            camera.lookAt(target);
            camera.updateMatrixWorld(true);
            camera.updateProjectionMatrix();
            const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, behind: false };
            this.fitPoints.forEach((point) => {
                const projected = this.tmpVector.copy(point).project(camera);
                if (projected.z > 1) {
                    bounds.behind = true;
                }
                bounds.minX = Math.min(bounds.minX, projected.x);
                bounds.maxX = Math.max(bounds.maxX, projected.x);
                bounds.minY = Math.min(bounds.minY, projected.y);
                bounds.maxY = Math.max(bounds.maxY, projected.y);
            });
            return bounds;
        };

        let near = 40;
        let far = 900;
        for (let step = 0; step < 26; step += 1) {
            const middle = (near + far) / 2;
            const bounds = measure(middle);
            const fits = !bounds.behind
                && bounds.maxX - bounds.minX <= availableX
                && bounds.maxY - bounds.minY <= availableY;
            if (fits) {
                far = middle;
            } else {
                near = middle;
            }
        }
        const bounds = measure(far);
        const centerX = (bounds.maxX + bounds.minX) / 2;
        // Sit the table just above your hand; spare height (tall screens) goes above it,
        // where the player across stands.
        const shiftY = -1 + 2 * reserve + margin / 2 - bounds.minY;
        camera.setViewOffset(width, height, (centerX * width) / 2, (shiftY * height) / 2, width, height);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);

        this.handFrame = this.buildHandFrame(width, height, tilePx);
    }

    // Where your hand is held: on a camera-facing plane between you and the table, its
    // bottom edge a few pixels above the bottom of the screen.
    buildHandFrame(width, height, tilePx) {
        const camera = this.camera;
        const bottomNdc = -1 + (2 * 4) / height;
        const ray = new THREE.Ray();
        const pointer = new THREE.Vector3(0, bottomNdc, 0.5).unproject(camera);
        ray.origin.copy(camera.position);
        ray.direction.copy(pointer.sub(camera.position)).normalize();

        // Stay in front of the near rim and above the felt, so the hand never cuts the table.
        const rimDistance = camera.position.distanceTo(new THREE.Vector3(0, RIM_HEIGHT, TABLE_HALF + RIM));
        let distance = rimDistance * 0.7;
        if (ray.direction.y < 0) {
            distance = Math.min(distance, (camera.position.y / -ray.direction.y) * 0.85);
        }
        const origin = ray.at(distance, new THREE.Vector3());

        const forward = camera.getWorldDirection(new THREE.Vector3());
        const axial = origin.clone().sub(camera.position).dot(forward);
        const worldPerPixel = (2 * axial * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / height;
        const scale = (tilePx * worldPerPixel) / (TILE.w + TILE_GAP);

        const quaternion = camera.quaternion.clone()
            .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), HELD_HAND_LEAN));
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);

        // Screen position of the hand's left end and top edge, for your name plate.
        const handWidth = 17 * tilePx;
        this.handScreen = {
            left: Math.max(8, (width - handWidth) / 2),
            top: height - (tilePx * (TILE.h / TILE.w) + 8),
        };
        return { origin, right, up, quaternion, scale };
    }

    updateLabels() {
        if (!this.camera) {
            return;
        }
        const { width, height } = this.viewport;
        // Other players' name plates sit on the rim in front of them; yours sits just above
        // the left end of your hand.
        const plate = new THREE.Vector3(0, RIM_HEIGHT, TABLE_HALF + RIM + 3);
        POSITIONS.forEach((position) => {
            const seat = this.stage.querySelector(`.seat-${position}`);
            if (!seat) {
                return;
            }
            const marginX = Math.min(110, width * 0.2);
            let x;
            let y;
            if (position === "bottom" && this.handScreen) {
                x = clamp(this.handScreen.left + 70, marginX, width - marginX);
                y = clamp(this.handScreen.top - 16, 20, height - 20);
            } else {
                const point = plate.clone().applyMatrix4(this.seatMatrices[position]).project(this.camera);
                x = clamp(((point.x + 1) / 2) * width, marginX, width - marginX);
                y = clamp(((1 - point.y) / 2) * height, 20, height - 20);
            }
            seat.style.setProperty("--label-x", `${Math.round(x)}px`);
            seat.style.setProperty("--label-y", `${Math.round(y)}px`);
        });
    }

    // ---------- Pointer ----------

    setLook(uid, yaw, pitch) {
        this.looks.set(uid, { yaw, pitch });
        this.invalidate();
    }

    clearLooks() {
        clearTimeout(this.lookTimer);
        this.lookTimer = null;
        this.looks.clear();
        this.yaw = this.pitch = 0;
        this.viewChanged = true;
        this.drag = null;
    }

    changeView(yaw, pitch) {
        this.yaw = yaw;
        this.pitch = pitch;
        this.setLook(this.myUid, yaw, pitch);
        this.viewChanged = true;
        // Coalesce pointer events, keeping the last position even for a short drag.
        this.lookTimer ??= setTimeout(() => {
            this.lookTimer = null;
            this.onLook?.(this.yaw, this.pitch);
        }, 90);
    }

    stepLooks(now) {
        const blend = 1 - Math.exp(-Math.min(64, now - (this.lastLookFrame ?? now - 16)) / 65);
        this.lastLookFrame = now;
        let moving = false;
        for (const character of this.characters.values()) {
            if (!character.visible) continue;
            const pose = this.looks.get(character.uid);
            for (const head of character.heads) {
                const dx = (pose?.pitch || 0) * 0.32 - head.rotation.x;
                const dy = (pose?.yaw || 0) * 0.68 - head.rotation.y;
                const active = Math.abs(dx) + Math.abs(dy) > 0.001;
                head.rotation.x += dx * (active ? blend : 1);
                head.rotation.y += dy * (active ? blend : 1);
                moving ||= active;
            }
        }
        return moving;
    }

    bindPointer() {
        this.raycaster = new THREE.Raycaster();
        this.pickBox = new THREE.Box3(
            new THREE.Vector3(-TILE.w / 2, -TILE.h / 2, -TILE.d / 2),
            new THREE.Vector3(TILE.w / 2, TILE.h / 2, TILE.d / 2)
        );
        if (LOW_POWER) {
            // Fingers are wide: accept taps a little outside the tile.
            this.pickBox.expandByVector(new THREE.Vector3(0.1, 0.6, 0.6));
        }

        this.canvas.title = "拖曳轉動視角，點兩下空白處回正";
        this.canvas.addEventListener("pointerdown", (event) => {
            if (!event.isPrimary || event.button !== 0) return;
            this.didDrag = false;
            this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw: this.yaw, pitch: this.pitch };
            this.canvas.setPointerCapture(event.pointerId);
        });
        this.canvas.addEventListener("pointermove", (event) => {
            const start = this.drag;
            if (!start || start.id !== event.pointerId) return;
            const dx = event.clientX - start.x;
            const dy = event.clientY - start.y;
            if (!this.didDrag && Math.hypot(dx, dy) < 7) return;
            this.didDrag = true;
            this.changeView(clamp(start.yaw - dx * 3 / this.viewport.width, -1, 1),
                clamp(start.pitch + dy * 3 / this.viewport.height, -1, 1));
        });
        this.canvas.addEventListener("lostpointercapture", () => { this.drag = null; });
        this.canvas.addEventListener("dblclick", (event) => {
            if (!this.didDrag && this.pickHandTile(event) === null) this.changeView(0, 0);
        });
        this.canvas.addEventListener("click", (event) => {
            if (this.didDrag) return;
            const index = this.pickHandTile(event);
            if (index !== null) {
                this.onTileClick?.(index);
            }
        });

        if (CAN_HOVER) {
            this.canvas.addEventListener("pointermove", (event) => {
                if (!this.drag) this.setHover(this.pickHandTile(event));
            });
            this.canvas.addEventListener("pointerleave", () => this.setHover(null));
        }
    }

    setHover(index) {
        if (index === this.hoverIndex) {
            return;
        }
        this.hoverIndex = index;
        this.canvas.style.cursor = index === null ? "" : "pointer";
        this.layout();
    }

    pickHandTile(event) {
        if (!this.camera || !this.handPicks.length) {
            return null;
        }
        const rect = this.canvas.getBoundingClientRect();
        const pointer = new THREE.Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );
        this.raycaster.setFromCamera(pointer, this.camera);

        let best = null;
        let bestDistance = Infinity;
        const hit = new THREE.Vector3();
        this.handPicks.forEach((pick) => {
            const inverse = this.tmpMatrix.copy(pick.matrix).invert();
            const ray = this.raycaster.ray.clone().applyMatrix4(inverse);
            if (ray.intersectBox(this.pickBox, hit)) {
                const distance = hit.applyMatrix4(pick.matrix).distanceTo(this.raycaster.ray.origin);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = pick.index;
                }
            }
        });
        return best;
    }

    // ---------- Rendering ----------

    invalidate() {
        this.needsRender = true;
        this.wake();
    }

    wake() {
        if (!this.frameRequest && this.renderer && this.enabled && !document.hidden) {
            this.frameRequest = requestAnimationFrame((now) => this.frame(now));
        }
    }

    // Renders only when something changed or a tile is flying: an idle table costs nothing.
    frame(now) {
        this.frameRequest = 0;
        if (!this.renderer || !this.enabled || document.hidden) {
            return;
        }
        if (this.viewChanged) {
            this.viewChanged = false;
            this.fitCamera(this.viewport.width, this.viewport.height);
            this.updateLabels();
            this.layout();
        }
        const turning = this.stepLooks(now);
        const animating = this.stepAnimations(now) || turning;
        if (this.needsRender || animating) {
            this.needsRender = false;
            this.renderer.render(this.scene, this.camera);
            if (this.characters.get("bottom")?.visible) {
                const { width, height } = this.viewport;
                const size = Math.round(Math.min(width, height) * 0.21);
                this.renderer.autoClear = false;
                this.renderer.clearDepth();
                this.renderer.setViewport(width - size - 8, height - size - 8, size, size);
                this.renderer.render(this.preview, this.previewCamera);
                this.renderer.setViewport(0, 0, width, height);
                this.renderer.autoClear = true;
            }
        }
        if (animating) {
            this.wake();
        }
    }

    stepAnimations(now) {
        let running = false;
        const posed = new Set();
        this.animations.forEach((animation, uid) => {
            const active = animation.hand
                ? this.stepHandDiscard(animation, now, posed)
                : this.stepSlide(animation, now);
            if (active) {
                running = true;
            } else {
                this.animations.delete(uid);
            }
        });
        this.handRigs?.forEach((rig) => {
            if (!posed.has(rig)) {
                rig.hide();
            }
        });
        if (this.bursts?.step(now)) {
            running = true;
        }
        return running;
    }

    // Reduced motion: the tile slides over in a low arc.
    stepSlide(animation, now) {
        const progress = Math.min(1, (now - animation.start) / DISCARD_ANIMATION_MS);
        if (!animation.tileGone) {
            const eased = 1 - Math.pow(1 - progress, 3);
            const position = animation.from.position.clone().lerp(animation.to.position, eased);
            position.y += Math.sin(Math.PI * eased) * 7;
            const quaternion = animation.from.quaternion.clone().slerp(animation.to.quaternion, eased);
            const scale = animation.from.scale.clone().lerp(animation.to.scale, eased);
            this.setTileMatrix(animation, this.tmpMatrix.compose(position, quaternion, scale));
        }
        return progress < 1;
    }

    setTileMatrix(animation, matrix) {
        if (animation.body >= 0) {
            this.tileBodies.setMatrixAt(animation.body, matrix);
            this.tileBodies.instanceMatrix.needsUpdate = true;
        }
        if (animation.face >= 0) {
            this.tileFaces.setMatrixAt(animation.face, matrix);
            this.tileFaces.instanceMatrix.needsUpdate = true;
        }
    }

    // The tile follows the hand's pinch; the hand follows the tile's path.
    stepHandDiscard(animation, now, posed) {
        const hand = animation.hand;
        const times = hand.times;
        const t = now - animation.start;
        if (t >= times.end) {
            return false;
        }
        const { from, to } = animation;
        const up = WORLD_UP;
        const lift = 1.3 * from.scale.x;
        const hover = 3.4;
        const arc = hand.isMe ? 5 : 3;

        // ---- Tile ----
        const tilePosition = new THREE.Vector3();
        const tileQuaternion = new THREE.Quaternion();
        let tileScale;
        let snap = 0;
        if (t < times.grab) {
            tilePosition.copy(from.position);
            tileQuaternion.copy(from.quaternion);
            tileScale = from.scale.x;
        } else if (t < times.carry) {
            const u = easeOutCubic((t - times.grab) / (times.carry - times.grab));
            tilePosition.copy(from.position).addScaledVector(up, lift * u);
            tileQuaternion.copy(from.quaternion);
            tileScale = from.scale.x;
        } else if (t < times.impact - HAND_STEPS.slam) {
            const u = (t - times.carry) / (times.impact - HAND_STEPS.slam - times.carry);
            const eased = easeInOutCubic(u);
            const start = from.position.clone().addScaledVector(up, lift);
            const end = to.position.clone().addScaledVector(up, hover);
            tilePosition.copy(start).lerp(end, eased).addScaledVector(up, Math.sin(Math.PI * eased) * arc);
            tileQuaternion.copy(from.quaternion).slerp(to.quaternion, easeInOutCubic(Math.min(1, u * 1.15)));
            tileScale = from.scale.x + (to.scale.x - from.scale.x) * eased;
        } else if (t < times.impact) {
            const u = (t - (times.impact - HAND_STEPS.slam)) / HAND_STEPS.slam;
            tilePosition.copy(to.position).addScaledVector(up, hover * (1 - u * u));
            tileQuaternion.copy(to.quaternion);
            tileScale = to.scale.x;
            snap = u;
        } else {
            tilePosition.copy(to.position);
            tileQuaternion.copy(to.quaternion);
            tileScale = to.scale.x;
            snap = t < times.release ? 1 - easeOutCubic((t - times.impact) / HAND_STEPS.press) : 0;
        }

        if (!animation.tileGone && !animation.tileLanded) {
            const scale = this.tmpVector.setScalar(tileScale);
            this.setTileMatrix(animation, this.tmpMatrix.compose(tilePosition, tileQuaternion, scale));
            if (t >= times.impact) {
                animation.tileLanded = true;
            }
        }
        if (t >= times.impact && !hand.impacted && !animation.tileGone) {
            hand.impacted = true;
            this.bursts.spawn(to.position, now, 1);
        }

        // ---- Hand ----
        const rig = hand.rig;
        const quaternion = hand.quaternion.clone();
        if (snap > 0) {
            quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, HAND_SNAP * snap));
        }
        // An upright tile is taller: hold it by its top edge.
        const faceUp = Math.abs(new THREE.Vector3(0, 0, 1).applyQuaternion(tileQuaternion).y);
        const attached = (scale) => tilePosition.clone()
            .sub(rig.gripPoint.clone().applyQuaternion(quaternion).multiplyScalar(scale))
            .addScaledVector(up, (1 - faceUp) * ((TILE.h - TILE.d) / 2) * tileScale);

        let handPosition;
        let handScale = tileScale;
        let grip = 1;
        let opacity = 1;
        if (t < times.grab) {
            const u = easeOutCubic(t / times.grab);
            handPosition = hand.rest.clone().lerp(
                attached(handScale).addScaledVector(up, 2.6 * handScale * (1 - u)),
                u
            );
            grip = 0;
            opacity = Math.min(1, t / 90);
        } else if (t < times.carry) {
            handPosition = attached(handScale);
            grip = easeOutCubic((t - times.grab) / HAND_STEPS.grab);
        } else if (t < times.release) {
            handPosition = attached(handScale);
            if (t >= times.impact) {
                const u = (t - times.impact) / HAND_STEPS.press;
                handPosition.addScaledVector(up, -Math.sin(Math.PI * u) * 0.35 * handScale);
            }
        } else {
            const u = (t - times.release) / HAND_STEPS.retract;
            handScale = to.scale.x + (from.scale.x - to.scale.x) * u;
            grip = 1 - easeOutCubic(Math.min(1, u * 2.5));
            const lifted = attached(to.scale.x).addScaledVector(up, 5 * to.scale.x * easeOutCubic(u));
            handPosition = lifted.lerp(hand.rest, Math.pow(u, 2.2));
            opacity = hand.isMe ? 1 : 1 - smoothstep(0.55, 1, u);
        }
        if (animation.tileGone) {
            // The tile was taken before it landed: fade the hand out quickly.
            opacity *= 1 - Math.min(1, (now - animation.goneAt) / 180);
            if (opacity <= 0) {
                return false;
            }
        }

        rig.setGrip(grip);
        rig.setOpacity(opacity);
        rig.pose(handPosition, quaternion, handScale, hand.sleeveDirection);
        posed.add(rig);
        return true;
    }

    showError(error) {
        this.sceneReady = false;
        this.syncActiveClass();
        console.warn("3D table failed to start", error);
    }
}

// Points that must stay on screen above your hand: the table and the face across the table.
function buildFitPoints() {
    const outer = TABLE_HALF + RIM;
    return [
        new THREE.Vector3(-outer, 0, -outer),
        new THREE.Vector3(outer, 0, -outer),
        new THREE.Vector3(-outer, 0, 12),
        new THREE.Vector3(outer, 0, 12),
        new THREE.Vector3(-TABLE_HALF, 0, TABLE_HALF),
        new THREE.Vector3(TABLE_HALF, 0, TABLE_HALF),
        new THREE.Vector3(0, RIM_HEIGHT, outer),
        // The head of the player across the table.
        new THREE.Vector3(0, CHARACTER_HEAD_ABOVE_TABLE + 2, -CHARACTER_DISTANCE),
    ];
}

function drawCenterPanel(ctx, winds, active, wall) {
    const size = 256;
    ctx.clearRect(0, 0, size, size);

    ctx.fillStyle = "rgba(8, 27, 23, 0.82)";
    roundRect(ctx, 6, 6, size - 12, size - 12, 26);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(212, 154, 42, 0.7)";
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const font = '"Microsoft JhengHei", "PingFang TC", "Noto Sans TC", sans-serif';

    ctx.fillStyle = "rgba(248, 244, 232, 0.7)";
    ctx.font = `800 24px ${font}`;
    ctx.fillText("餘牌", size / 2, size / 2 - 26);
    ctx.fillStyle = "#f2c35d";
    ctx.font = `900 54px ${font}`;
    ctx.fillText(String(wall), size / 2, size / 2 + 18);

    // Relative seats: 0 you (bottom), 1 right, 2 across (top), 3 left.
    const spots = [
        [size / 2, size - 34],
        [size - 34, size / 2],
        [size / 2, 34],
        [34, size / 2],
    ];
    spots.forEach(([x, y], relative) => {
        const isActive = relative === active;
        if (isActive) {
            ctx.fillStyle = "rgba(255, 201, 77, 0.28)";
            ctx.beginPath();
            ctx.arc(x, y, 26, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = isActive ? "#ffd56b" : "rgba(248, 244, 232, 0.62)";
        ctx.font = `900 ${isActive ? 40 : 32}px ${font}`;
        ctx.fillText(winds[relative], x, y + 1);
    });
}

function roundRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
    ctx.closePath();
}

function decompose(matrix) {
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    matrix.decompose(position, quaternion, scale);
    return { position, quaternion, scale };
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function easeOutCubic(value) {
    const t = clamp(value, 0, 1);
    return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(value) {
    const t = clamp(value, 0, 1);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function smoothstep(edge0, edge1, value) {
    const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
}

// Below the table top the character fades out, then is not drawn. The canvas is transparent
// and premultiplied, so an opaque material writes its faded colour and alpha straight
// through and the page shows behind. Clones share these materials: one patch covers all.
function addCharacterFade(root, uniforms) {
    const patched = new Set();
    root.traverse((node) => {
        const materials = node.material ? [].concat(node.material) : [];
        materials.forEach((material) => {
            if (patched.has(material)) {
                return;
            }
            patched.add(material);
            material.onBeforeCompile = (shader) => {
                shader.uniforms.characterFadeTop = uniforms.top;
                shader.uniforms.characterFadeBottom = uniforms.bottom;
                shader.vertexShader = shader.vertexShader
                    .replace("#include <common>", "#include <common>\nvarying float vCharacterWorldY;")
                    .replace(
                        "#include <project_vertex>",
                        "#include <project_vertex>\n\tvCharacterWorldY = (modelMatrix * vec4(transformed, 1.0)).y;"
                    );
                shader.fragmentShader = shader.fragmentShader
                    .replace(
                        "#include <common>",
                        [
                            "#include <common>",
                            "varying float vCharacterWorldY;",
                            "uniform float characterFadeTop;",
                            "uniform float characterFadeBottom;",
                        ].join("\n")
                    )
                    .replace(
                        "#include <clipping_planes_fragment>",
                        "#include <clipping_planes_fragment>\n\tif (vCharacterWorldY < characterFadeBottom) discard;"
                    )
                    .replace(
                        "#include <dithering_fragment>",
                        [
                            "#include <dithering_fragment>",
                            "\tfloat characterFade = smoothstep(characterFadeBottom, characterFadeTop, vCharacterWorldY);",
                            "\t#ifdef OPAQUE",
                            "\tgl_FragColor *= characterFade;",
                            "\t#else",
                            "\tgl_FragColor.a *= characterFade;",
                            "\t#endif",
                        ].join("\n")
                    );
            };
            material.customProgramCacheKey = () => "character-fade";
            material.needsUpdate = true;
        });
    });
}

function normalizeModel(source) {
    const model = source.clone(true);
    model.traverse((node) => {
        if (node.isMesh || node.isSkinnedMesh) {
            node.castShadow = false;
            node.receiveShadow = false;
            node.frustumCulled = false;
        }
    });

    const initialSize = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
    model.scale.setScalar(CHARACTER_HEIGHT / Math.max(initialSize.y, 0.001));
    model.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());
    model.position.x -= center.x;
    model.position.z -= center.z;
    model.position.y -= box.min.y;

    const pivot = new THREE.Group();
    pivot.add(model);
    return pivot;
}

// The bundled GLB is a static mesh. Share its weights, but give each seat its own skeleton.
function createCharacter(source) {
    source.updateMatrixWorld(true);
    const heads = [];
    const character = cloneNodeShared(source, heads);
    character.heads = heads;
    return character;
}

function cloneNodeShared(source, heads) {
    let node;
    if (source.isMesh) {
        const geometry = source.geometry;
        // In the normalized model the neck is 20 units below the crown, leaning forward.
        const neck = source.worldToLocal(new THREE.Vector3(0, CHARACTER_HEIGHT - 20, 7));
        if (!geometry.getAttribute("skinWeight")) {
            const positions = geometry.getAttribute("position");
            const indices = new Uint16Array(positions.count * 4);
            const weights = new Float32Array(positions.count * 4);
            const vertex = new THREE.Vector3();
            for (let i = 0; i < positions.count; i++) {
                vertex.fromBufferAttribute(positions, i).applyMatrix4(source.matrixWorld);
                const weight = smoothstep(CHARACTER_HEIGHT - 23, CHARACTER_HEIGHT - 17, vertex.y);
                indices[i * 4 + 1] = 1;
                weights[i * 4] = 1 - weight;
                weights[i * 4 + 1] = weight;
            }
            geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(indices, 4));
            geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
        }
        node = new THREE.SkinnedMesh(geometry, source.material);
        const body = new THREE.Bone();
        const head = new THREE.Bone();
        head.position.copy(neck);
        head.rotation.order = "YXZ";
        body.add(head);
        node.add(body);
        node.bind(new THREE.Skeleton([body, head]));
        heads.push(head);
        node.castShadow = source.castShadow;
        node.receiveShadow = source.receiveShadow;
        node.frustumCulled = source.frustumCulled;
        node.renderOrder = source.renderOrder;
    } else {
        node = new THREE.Group();
    }
    node.visible = source.visible;
    node.name = source.name;
    node.position.copy(source.position);
    node.rotation.copy(source.rotation);
    node.scale.copy(source.scale);

    source.children.forEach((child) => {
        if (!child.isBone) {
            node.add(cloneNodeShared(child, heads));
        }
    });
    return node;
}
