/**
 * Self-contained Three.js (r164) mahjong tile geometry and face-atlas generator.
 * Uses no external assets, fonts, or imports; caller passes the THREE namespace in.
 */

const ATLAS_COLS = 8;
const ATLAS_ROWS = 6;
const UV_BLEED_PX = 2;
const ROUND_SEGMENTS = 3;
const FACE_Z_OFFSET = 0.012;
const FONT_STACK = '"Microsoft JhengHei", "PingFang TC", "Noto Sans TC", "Heiti TC", sans-serif';

const SUIT_META = {
    m: { label: "萬", color: "#bd2d2d" },
    p: { label: "筒", color: "#245a9b" },
    s: { label: "條", color: "#18744f" },
};

const HONOR_META = {
    "1z": { label: "東", color: "#1f2933" },
    "2z": { label: "南", color: "#1f2933" },
    "3z": { label: "西", color: "#1f2933" },
    "4z": { label: "北", color: "#1f2933" },
    "5z": { label: "中", color: "#b83232" },
    "6z": { label: "發", color: "#18744f" },
    "7z": { label: "", color: "#245a9b", isWhiteFrame: true },
};

const FLOWER_META = {
    "1f": { label: "春", index: "1" },
    "2f": { label: "夏", index: "2" },
    "3f": { label: "秋", index: "3" },
    "4f": { label: "冬", index: "4" },
    "5f": { label: "梅", index: "1" },
    "6f": { label: "蘭", index: "2" },
    "7f": { label: "竹", index: "3" },
    "8f": { label: "菊", index: "4" },
};

const FLOWER_COLOR = "#9b5b12";
const BODY_BACK_HEX = "#245a8d";
const BODY_IVORY_HEX = "#efe3c6";

/**
 * Ordered list of all 43 supported mahjong tile codes in atlas cell order
 * (row-major, starting top-left on an 8x6 grid).
 * @type {readonly string[]}
 */
export const TILE_CODES = Object.freeze([
    "1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m",
    "1p", "2p", "3p", "4p", "5p", "6p", "7p", "8p", "9p",
    "1s", "2s", "3s", "4s", "5s", "6s", "7s", "8s", "9s",
    "1z", "2z", "3z", "4z", "5z", "6z", "7z",
    "1f", "2f", "3f", "4f", "5f", "6f", "7f", "8f",
    "BACK",
]);

/**
 * Create a single-canvas texture atlas containing all 43 mahjong tile faces.
 *
 * @param {typeof import("three")} THREE - Three.js namespace.
 * @param {object} [options] - Atlas options.
 * @param {number} [options.size=1024] - Square canvas dimension in pixels (e.g. 1024 desktop, 512 mobile).
 * @returns {{
 *   texture: import("three").CanvasTexture,
 *   rectFor: (code: string) => { x: number, y: number, w: number, h: number },
 *   dispose: () => void
 * }} Atlas texture, UV rect lookup, and cleanup helper.
 */
export function createTileAtlas(THREE, { size = 1024 } = {}) {
    const atlasSize = Math.max(64, Math.floor(Number(size) || 1024));
    const cellW = atlasSize / ATLAS_COLS;
    const cellH = Math.floor((atlasSize * 170) / 1024);

    let canvas = document.createElement("canvas");
    canvas.width = atlasSize;
    canvas.height = atlasSize;
    const ctx = canvas.getContext("2d");

    // Fill entire canvas with warm ivory so unused padding never bleeds transparent black into mipmaps.
    ctx.fillStyle = "#f2e4c7";
    ctx.fillRect(0, 0, atlasSize, atlasSize);

    const rects = new Map();
    const pad = UV_BLEED_PX;
    const uvW = (cellW - pad * 2) / atlasSize;
    const uvH = (cellH - pad * 2) / atlasSize;

    for (let i = 0; i < TILE_CODES.length; i += 1) {
        const code = TILE_CODES[i];
        const col = i % ATLAS_COLS;
        const row = Math.floor(i / ATLAS_COLS);
        const px = col * cellW;
        const py = row * cellH;

        drawTileCell(ctx, code, px, py, cellW, cellH);

        // Extend BACK bottom edge into the unused bottom strip to prevent ivory bleeding into BACK mips.
        if (code === "BACK" && py + cellH < atlasSize) {
            ctx.fillStyle = "#153f66";
            ctx.fillRect(px, py + cellH, cellW, atlasSize - (py + cellH));
        }

        // With flipY = true, canvas y = 0 maps to v = 1 and canvas y = atlasSize maps to v = 0.
        // atlasUv = planeUv * (w, h) + (x, y) maps planeUv.y = 0 to cell bottom and planeUv.y = 1 to cell top.
        rects.set(code, {
            x: (px + pad) / atlasSize,
            y: 1 - (py + cellH - pad) / atlasSize,
            w: uvW,
            h: uvH,
        });
    }

    const backRect = rects.get("BACK");

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;

    function rectFor(code) {
        const r = rects.get(code) || backRect;
        return { x: r.x, y: r.y, w: r.w, h: r.h };
    }

    function dispose() {
        texture.dispose();
        if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
            texture.image = null;
            canvas = null;
        }
    }

    return { texture, rectFor, dispose };
}

/**
 * Create a rounded two-tone mahjong tile body geometry centered at the origin,
 * with the front (face) side pointing to +Z and a crisp color seam along Z.
 * Includes position, normal, and linear-space Float32 color attributes (no UV).
 *
 * @param {typeof import("three")} THREE - Three.js namespace.
 * @param {object} [options] - Tile dimensions and styling.
 * @param {number} [options.width=2.6] - Tile width along X.
 * @param {number} [options.height=3.5] - Tile height along Y.
 * @param {number} [options.depth=2.0] - Tile thickness along Z.
 * @param {number} [options.radius=0.3] - Corner and edge bevel radius.
 * @param {number} [options.backRatio=0.38] - Fraction of depth (from -Z) colored blue.
 * @returns {import("three").BufferGeometry} Indexed rounded tile body geometry.
 */
export function createTileBodyGeometry(
    THREE,
    { width = 2.6, height = 3.5, depth = 2.0, radius = 0.3, backRatio = 0.38 } = {}
) {
    const hx = width * 0.5;
    const hy = height * 0.5;
    const hz = depth * 0.5;
    const maxRadius = Math.min(hx, hy, hz) * 0.999;
    const r = Math.max(0, Math.min(radius, maxRadius));
    const zSplit = -hz + depth * backRatio;

    const backColor = new THREE.Color().setStyle(BODY_BACK_HEX, THREE.SRGBColorSpace);
    const ivoryColor = new THREE.Color().setStyle(BODY_IVORY_HEX, THREE.SRGBColorSpace);

    if (r <= 1e-5) {
        return buildSharpTwoToneBox(THREE, hx, hy, hz, zSplit, backColor, ivoryColor);
    }

    const ix = hx - r;
    const iy = hy - r;
    const iz = hz - r;
    const segs = ROUND_SEGMENTS;
    const ringCount = 4 * (segs + 1);
    const eps = 1e-5;

    // Precompute unit XY corner offsets and outward XY normals (CCW when viewed from +Z).
    const cornerCentersX = [ix, -ix, -ix, ix];
    const cornerCentersY = [iy, iy, -iy, -iy];
    const ringCos = new Float32Array(ringCount);
    const ringSin = new Float32Array(ringCount);
    const ringCenterX = new Float32Array(ringCount);
    const ringCenterY = new Float32Array(ringCount);

    for (let c = 0; c < 4; c += 1) {
        const cx = cornerCentersX[c];
        const cy = cornerCentersY[c];
        for (let j = 0; j <= segs; j += 1) {
            const idx = c * (segs + 1) + j;
            const angle = (c + j / segs) * (Math.PI * 0.5);
            ringCos[idx] = Math.cos(angle);
            ringSin[idx] = Math.sin(angle);
            ringCenterX[idx] = cx;
            ringCenterY[idx] = cy;
        }
    }

    // Collect intermediate Z ring slices strictly between -hz and +hz.
    const rawZs = [];
    for (let k = 1; k < segs; k += 1) {
        const phi = -Math.PI * 0.5 + (k / segs) * (Math.PI * 0.5);
        rawZs.push(-iz + r * Math.sin(phi));
    }
    rawZs.push(-iz);
    rawZs.push(iz);
    for (let k = 1; k < segs; k += 1) {
        const phi = (k / segs) * (Math.PI * 0.5);
        rawZs.push(iz + r * Math.sin(phi));
    }

    rawZs.sort((a, b) => a - b);
    const baseZs = [];
    for (let i = 0; i < rawZs.length; i += 1) {
        const z = rawZs[i];
        if (z <= -hz + eps || z >= hz - eps) continue;
        if (baseZs.length === 0 || z - baseZs[baseZs.length - 1] > eps) {
            baseZs.push(z);
        }
    }

    const posArr = [];
    const normArr = [];
    const colArr = [];
    const idxArr = [];

    function pushVertex(x, y, z, nx, ny, nz, color) {
        const vIndex = posArr.length / 3;
        posArr.push(x, y, z);
        normArr.push(nx, ny, nz);
        colArr.push(color.r, color.g, color.b);
        return vIndex;
    }

    function emitRing(z, color) {
        let rXY = r;
        let nz = 0;
        let nXY = 1;
        if (z < -iz) {
            const sinPhi = Math.max(-1, Math.min(0, (z + iz) / r));
            const cosPhi = Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi));
            rXY = r * cosPhi;
            nz = sinPhi;
            nXY = cosPhi;
        } else if (z > iz) {
            const sinPhi = Math.max(0, Math.min(1, (z - iz) / r));
            const cosPhi = Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi));
            rXY = r * cosPhi;
            nz = sinPhi;
            nXY = cosPhi;
        }

        const start = posArr.length / 3;
        for (let i = 0; i < ringCount; i += 1) {
            const ca = ringCos[i];
            const sa = ringSin[i];
            pushVertex(
                ringCenterX[i] + rXY * ca,
                ringCenterY[i] + rXY * sa,
                z,
                nXY * ca,
                nXY * sa,
                nz,
                color
            );
        }
        return start;
    }

    function emitCap(z, nz, color) {
        const start = posArr.length / 3;
        for (let c = 0; c < 4; c += 1) {
            pushVertex(cornerCentersX[c], cornerCentersY[c], z, 0, 0, nz, color);
        }
        return start;
    }

    function connectRings(ringA, ringB) {
        for (let i = 0; i < ringCount; i += 1) {
            const next = (i + 1) % ringCount;
            const a0 = ringA + i;
            const a1 = ringA + next;
            const b0 = ringB + i;
            const b1 = ringB + next;
            idxArr.push(a0, a1, b1, a0, b1, b0);
        }
    }

    function connectBackCap(capStart, ringStart) {
        // Flat back face (-Z outward normal).
        idxArr.push(
            capStart, capStart + 2, capStart + 1,
            capStart, capStart + 3, capStart + 2
        );
        for (let c = 0; c < 4; c += 1) {
            const cNext = (c + 1) % 4;
            const cornerBase = c * (segs + 1);
            for (let j = 0; j < segs; j += 1) {
                idxArr.push(capStart + c, ringStart + cornerBase + j + 1, ringStart + cornerBase + j);
            }
            const rEnd = ringStart + cornerBase + segs;
            const rStart = ringStart + cNext * (segs + 1);
            idxArr.push(
                capStart + c, capStart + cNext, rStart,
                capStart + c, rStart, rEnd
            );
        }
    }

    function connectFrontCap(ringStart, capStart) {
        // Flat front face (+Z outward normal).
        idxArr.push(
            capStart, capStart + 1, capStart + 2,
            capStart, capStart + 2, capStart + 3
        );
        for (let c = 0; c < 4; c += 1) {
            const cNext = (c + 1) % 4;
            const cornerBase = c * (segs + 1);
            for (let j = 0; j < segs; j += 1) {
                idxArr.push(ringStart + cornerBase + j, ringStart + cornerBase + j + 1, capStart + c);
            }
            const rEnd = ringStart + cornerBase + segs;
            const rStart = ringStart + cNext * (segs + 1);
            idxArr.push(
                rEnd, rStart, capStart + cNext,
                rEnd, capStart + cNext, capStart + c
            );
        }
    }

    if (zSplit <= -hz + eps || zSplit >= hz - eps) {
        const singleColor = zSplit >= hz - eps ? backColor : ivoryColor;
        const backCap = emitCap(-hz, -1, singleColor);
        const rings = baseZs.map((z) => emitRing(z, singleColor));
        const frontCap = emitCap(hz, 1, singleColor);

        connectBackCap(backCap, rings[0]);
        for (let i = 0; i < rings.length - 1; i += 1) {
            connectRings(rings[i], rings[i + 1]);
        }
        connectFrontCap(rings[rings.length - 1], frontCap);
    } else {
        // Partition rings cleanly around zSplit and duplicate the boundary ring for a crisp color seam.
        const backZs = baseZs.filter((z) => z < zSplit - eps);
        const frontZs = baseZs.filter((z) => z > zSplit + eps);
        backZs.push(zSplit);
        frontZs.unshift(zSplit);

        const backCap = emitCap(-hz, -1, backColor);
        const backRings = backZs.map((z) => emitRing(z, backColor));
        const frontRings = frontZs.map((z) => emitRing(z, ivoryColor));
        const frontCap = emitCap(hz, 1, ivoryColor);

        connectBackCap(backCap, backRings[0]);
        for (let i = 0; i < backRings.length - 1; i += 1) {
            connectRings(backRings[i], backRings[i + 1]);
        }
        for (let i = 0; i < frontRings.length - 1; i += 1) {
            connectRings(frontRings[i], frontRings[i + 1]);
        }
        connectFrontCap(frontRings[frontRings.length - 1], frontCap);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(posArr), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normArr), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(colArr), 3));
    const IndexArray = posArr.length / 3 > 65535 ? Uint32Array : Uint16Array;
    geometry.setIndex(new THREE.BufferAttribute(new IndexArray(idxArr), 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
}

/**
 * Create a flat rectangle geometry for the printed tile face, positioned just
 * in front of the tile body at z = depth / 2 + 0.012 facing +Z with 0..1 UVs.
 *
 * @param {typeof import("three")} THREE - Three.js namespace.
 * @param {object} [options] - Tile dimensions and face inset.
 * @param {number} [options.width=2.6] - Tile width along X.
 * @param {number} [options.height=3.5] - Tile height along Y.
 * @param {number} [options.depth=2.0] - Tile thickness along Z.
 * @param {number} [options.inset=0.16] - Margin inset from tile body edges on every side.
 * @returns {import("three").BufferGeometry} Indexed quad geometry with position, normal, and uv.
 */
export function createTileFaceGeometry(
    THREE,
    { width = 2.6, height = 3.5, depth = 2.0, inset = 0.16 } = {}
) {
    const faceW = Math.max(0.001, width - inset * 2);
    const faceH = Math.max(0.001, height - inset * 2);
    const hw = faceW * 0.5;
    const hh = faceH * 0.5;
    const z = depth * 0.5 + FACE_Z_OFFSET;

    const positions = new Float32Array([
        -hw, -hh, z,
        hw, -hh, z,
        hw, hh, z,
        -hw, hh, z,
    ]);
    const normals = new Float32Array([
        0, 0, 1,
        0, 0, 1,
        0, 0, 1,
        0, 0, 1,
    ]);
    const uvs = new Float32Array([
        0, 0,
        1, 0,
        1, 1,
        0, 1,
    ]);
    const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
}

/**
 * Draw one tile cell on the atlas canvas, clipped strictly to its cell bounds.
 */
function drawTileCell(ctx, code, px, py, cellW, cellH) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(px, py, cellW, cellH);
    ctx.clip();

    if (code === "BACK") {
        drawBackCell(ctx, px, py, cellW, cellH);
        ctx.restore();
        return;
    }

    // Ivory vertical face background gradient.
    const bgGrad = ctx.createLinearGradient(px, py, px, py + cellH);
    bgGrad.addColorStop(0, "#fffdf6");
    bgGrad.addColorStop(1, "#f2e4c7");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(px, py, cellW, cellH);

    // Subtle inner border inset ~3% of cell width (kept safely inside the 2px UV margin).
    const borderInset = Math.max(UV_BLEED_PX + 1, cellW * 0.032);
    const borderW = cellW - borderInset * 2;
    const borderH = cellH - borderInset * 2;
    ctx.strokeStyle = "rgba(120, 94, 56, 0.25)";
    ctx.lineWidth = Math.max(1, cellW * 0.015);
    traceRoundedRect(ctx, px + borderInset, py + borderInset, borderW, borderH, cellW * 0.055);
    ctx.stroke();

    const suitChar = code.slice(-1);
    const suitInfo = SUIT_META[suitChar];
    if (suitInfo && code.length === 2) {
        const rank = code[0];
        const cx = px + cellW * 0.5;
        const maxW = cellW * 0.78;
        drawFittedText(ctx, rank, cx, py + cellH * 0.305, cellH * 0.48, maxW, suitInfo.color);
        drawFittedText(ctx, suitInfo.label, cx, py + cellH * 0.745, cellH * 0.365, maxW, suitInfo.color);
    } else if (HONOR_META[code]) {
        const honor = HONOR_META[code];
        if (honor.isWhiteFrame) {
            const ix = cellW * 0.22;
            const iy = cellH * 0.22;
            ctx.strokeStyle = honor.color;
            ctx.lineWidth = cellW * 0.06;
            traceRoundedRect(ctx, px + ix, py + iy, cellW - ix * 2, cellH - iy * 2, cellW * 0.08);
            ctx.stroke();
        } else {
            drawFittedText(
                ctx,
                honor.label,
                px + cellW * 0.5,
                py + cellH * 0.505,
                cellW * 0.78,
                cellW * 0.80,
                honor.color
            );
        }
    } else if (FLOWER_META[code]) {
        const flower = FLOWER_META[code];
        drawFittedText(
            ctx,
            flower.index,
            px + cellW * 0.21,
            py + cellH * 0.17,
            cellW * 0.25,
            cellW * 0.26,
            FLOWER_COLOR
        );
        drawFittedText(
            ctx,
            flower.label,
            px + cellW * 0.52,
            py + cellH * 0.58,
            cellW * 0.72,
            cellW * 0.78,
            FLOWER_COLOR
        );
    }

    ctx.restore();
}

/**
 * Draw the solid blue gradient tile back cell with a faint lighter inner border.
 */
function drawBackCell(ctx, px, py, cellW, cellH) {
    const grad = ctx.createLinearGradient(px, py, px, py + cellH);
    grad.addColorStop(0, "#2b6aa3");
    grad.addColorStop(1, "#153f66");
    ctx.fillStyle = grad;
    ctx.fillRect(px, py, cellW, cellH);

    const inset = Math.max(UV_BLEED_PX + 2, cellW * 0.065);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = Math.max(1, cellW * 0.02);
    traceRoundedRect(ctx, px + inset, py + inset, cellW - inset * 2, cellH - inset * 2, cellW * 0.06);
    ctx.stroke();
}

/**
 * Draw centered bold text scaled down if needed so wide glyphs never overflow maxWidth.
 */
function drawFittedText(ctx, text, cx, cy, baseFontSize, maxWidth, color) {
    let fontSize = baseFontSize;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.font = `900 ${fontSize.toFixed(2)}px ${FONT_STACK}`;

    const measured = ctx.measureText(text).width;
    if (measured > maxWidth && measured > 0) {
        fontSize = fontSize * (maxWidth / measured);
        ctx.font = `900 ${fontSize.toFixed(2)}px ${FONT_STACK}`;
    }

    ctx.fillText(text, cx, cy);
}

/**
 * Trace a rounded-rectangle path without relying on CanvasRenderingContext2D.roundRect
 * so older iOS Safari builds behave identically to desktop and Android Chrome.
 */
function traceRoundedRect(ctx, x, y, w, h, radius) {
    const r = Math.max(0, Math.min(radius, w * 0.5, h * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

/**
 * Fallback sharp two-tone box when radius is 0, preserving crisp face normals and the Z color split.
 */
function buildSharpTwoToneBox(THREE, hx, hy, hz, zSplit, backColor, ivoryColor) {
    const posArr = [];
    const normArr = [];
    const colArr = [];
    const idxArr = [];

    function pushQuad(v0, v1, v2, v3, n, color) {
        const base = posArr.length / 3;
        const verts = [v0, v1, v2, v3];
        for (let i = 0; i < 4; i += 1) {
            posArr.push(verts[i][0], verts[i][1], verts[i][2]);
            normArr.push(n[0], n[1], n[2]);
            colArr.push(color.r, color.g, color.b);
        }
        idxArr.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    const eps = 1e-5;
    const clampedSplit = Math.max(-hz, Math.min(hz, zSplit));
    const backFaceColor = clampedSplit > -hz + eps ? backColor : ivoryColor;
    const frontFaceColor = clampedSplit >= hz - eps ? backColor : ivoryColor;

    // Back (-Z) and front (+Z) faces.
    pushQuad([hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz], [0, 0, -1], backFaceColor);
    pushQuad([-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz], [0, 0, 1], frontFaceColor);

    const bands = [];
    if (clampedSplit > -hz + eps) bands.push([-hz, clampedSplit, backColor]);
    if (clampedSplit < hz - eps) bands.push([clampedSplit, hz, ivoryColor]);

    for (let i = 0; i < bands.length; i += 1) {
        const [z0, z1, color] = bands[i];
        // +X right, -X left, +Y top, -Y bottom
        pushQuad([hx, -hy, z1], [hx, -hy, z0], [hx, hy, z0], [hx, hy, z1], [1, 0, 0], color);
        pushQuad([-hx, -hy, z0], [-hx, -hy, z1], [-hx, hy, z1], [-hx, hy, z0], [-1, 0, 0], color);
        pushQuad([-hx, hy, z1], [hx, hy, z1], [hx, hy, z0], [-hx, hy, z0], [0, 1, 0], color);
        pushQuad([-hx, -hy, z0], [hx, -hy, z0], [hx, -hy, z1], [-hx, -hy, z1], [0, -1, 0], color);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(posArr), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normArr), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(colArr), 3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(idxArr), 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
}
