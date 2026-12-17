// The hand that plays a discard on the 3D table, and the little burst where the tile lands.
// Everything is built from simple shapes at load time: no model file to download.
//
// Hand space (before scaling, table units of about 1 cm): +z is where the fingers point,
// +y is the back of the hand, and the thumb of this right hand is on the +x side.

const WRIST = { x: 0, y: 0, z: -3.2 };

// +x is the player's left when the right hand reaches away across the table.
const FINGERS = [
    { base: [2.25, 0, 2.9], spread: 0.10, bones: [2.9, 2, 1.65], radius: 0.78, open: [0.09, 0.18, 0.1], grip: [0.34, 0.64, 0.49] },
    { base: [0.75, 0.1, 3.18], spread: 0.01, bones: [3.2, 2.15, 1.75], radius: 0.81, open: [0.13, 0.22, 0.12], grip: [0.45, 0.76, 0.52] },
    { base: [-0.78, 0.05, 3], spread: -0.07, bones: [3, 2, 1.65], radius: 0.75, open: [0.19, 0.28, 0.15], grip: [0.58, 0.85, 0.5] },
    { base: [-2.16, -0.12, 2.46], spread: -0.16, bones: [2.35, 1.55, 1.4], radius: 0.64, open: [0.26, 0.34, 0.18], grip: [0.71, 0.88, 0.52] },
];
const THUMB = {
    base: [1.62, -0.28, -0.85], bones: [2.5, 2.05, 1.75], radius: 0.94,
    open: [0.28, 0.16, 0.12], grip: [0.7, 0.24, 0.28],
};

// Fixed in hand space for every seat, independent of the distance to the discard.
const SLEEVE_LENGTH = 7.2;

export function createHandRig(THREE, options) {
    return new HandRig(THREE, options);
}

class HandRig {
    constructor(THREE, { skin, sleeve, band, cuff, castShadow }) {
        this.materials = [
            new THREE.MeshPhongMaterial({ color: skin, shininess: 14, specular: 0x241812 }),
            new THREE.MeshPhongMaterial({ color: sleeve, shininess: 8, specular: 0x111111 }),
            new THREE.MeshPhongMaterial({ color: band, shininess: 20, specular: 0x222222 }),
            new THREE.MeshPhongMaterial({ color: cuff, shininess: 10, specular: 0x1a1a1a }),
            new THREE.MeshPhongMaterial({ color: nailColor(THREE, skin), shininess: 32, specular: 0x322326 }),
        ];
        const [skinMaterial, sleeveMaterial, bandMaterial, cuffMaterial, nailMaterial] = this.materials;
        const nailGeometry = new THREE.SphereGeometry(1, 24, 16);

        this.root = new THREE.Group();
        this.root.visible = false;

        // ---- Hand ----
        this.hand = new THREE.Group();
        this.root.add(this.hand);
        this.skin = createHandSkin(THREE, this.hand, skinMaterial, nailGeometry, nailMaterial);
        this.fingers = this.skin.digits;

        // Only a short, rounded section of sleeve is visible behind the cuff.
        this.forearm = new THREE.Group();
        const shirtCuff = new THREE.Mesh(tubeGeometry(THREE, 2.05, 2.1), cuffMaterial);
        shirtCuff.position.y = 0.46;
        shirtCuff.scale.y = 1.12;
        const sleeveBand = new THREE.Mesh(tubeGeometry(THREE, 2.32, 2.36), bandMaterial);
        sleeveBand.position.y = 1.15;
        sleeveBand.scale.y = 0.75;
        const profile = [
            [2.3, 1.8], [2.46, SLEEVE_LENGTH - 0.8], [2.41, SLEEVE_LENGTH - 0.43],
            [2.23, SLEEVE_LENGTH - 0.18], [1.91, SLEEVE_LENGTH - 0.04], [0, SLEEVE_LENGTH],
        ].map(([radius, distance]) => new THREE.Vector2(radius, distance));
        const sleeveMesh = new THREE.Mesh(new THREE.LatheGeometry(profile, 32), sleeveMaterial);
        this.forearm.add(shirtCuff, sleeveBand, sleeveMesh);
        this.root.add(this.forearm);

        this.root.traverse((node) => {
            if (node.isMesh) {
                node.castShadow = Boolean(castShadow);
                node.frustumCulled = false;
            }
        });

        this.opacity = 1;
        this.grip = -1;
        this.setGrip(1);
        this.gripPoint = this.measureGripPoint();
        this.setGrip(0);

        this.tmp = {
            wrist: new THREE.Vector3(),
            direction: new THREE.Vector3(),
            up: new THREE.Vector3(0, 1, 0),
        };
    }

    // 0: relaxed open hand, 1: pinching a tile between the thumb and the first two fingers.
    setGrip(value) {
        const grip = Math.min(1, Math.max(0, value));
        if (grip === this.grip) {
            return;
        }
        this.grip = grip;
        for (const digit of this.fingers) {
            digit.bend(grip);
        }
        this.skin.update();
    }

    measureGripPoint() {
        const [index, middle, , , thumb] = this.fingers;
        const center = index.tip.clone().lerp(middle.tip, 0.5).lerp(thumb.tip, 0.5);
        // The pads touch above the tile's midline.
        center.y -= 0.5;
        return center;
    }

    setOpacity(value) {
        const opacity = Math.min(1, Math.max(0, value));
        if (opacity === this.opacity) {
            return;
        }
        this.opacity = opacity;
        this.materials.forEach((material) => {
            material.opacity = opacity;
            material.transparent = opacity < 1;
            material.depthWrite = opacity >= 0.98;
        });
    }

    pose(position, quaternion, scale, sleeveDirection) {
        const { wrist, direction, up } = this.tmp;
        this.hand.position.copy(position);
        this.hand.quaternion.copy(quaternion);
        this.hand.scale.setScalar(scale);
        this.hand.updateMatrix();
        wrist.set(WRIST.x, WRIST.y, WRIST.z).applyMatrix4(this.hand.matrix);

        // Follow a little of the wrist snap while keeping the sleeve aimed at the seat.
        direction.set(0, 0, -1).applyQuaternion(quaternion).lerp(sleeveDirection, 0.72).normalize();
        this.skin.alignWrist(direction, quaternion);
        this.forearm.position.copy(wrist);
        this.forearm.quaternion.setFromUnitVectors(up, direction);
        this.forearm.scale.setScalar(scale);
        this.root.visible = this.opacity > 0.001;
        return this;
    }

    hide() {
        this.root.visible = false;
    }
}

// Build a closed control cage. Each finger grows out of a palm face, sharing
// its corners with its neighbours. The thumb uses the side face below the index.
function createHandSkin(THREE, hand, skin, nailGeometry, nailMaterial) {
    const points = [];
    const faces = [];
    function vertex(x, y, z) {
        return points.push(new THREE.Vector3(x, y, z)) - 1;
    }
    function bridge(a, b) {
        for (let i = 0; i < a.length; i++) {
            const j = (i + 1) % a.length;
            faces.push([a[i], a[j], b[j], b[i]]);
        }
    }

    // Each row runs from the index side to the little finger, back then palm.
    const rows = [
        [-4.6, 1.72, 0.95], [-3.2, 1.92, 1.03], [-2.05, 2.26, 1.14],
        [0.72, 3.12, 1.25], [2.15, 3.13, 1.13], [3.28, 3.02, 0.94],
    ].map(([z, width, height], row) => {
        const top = [], bottom = [];
        for (let i = 0; i <= 4; i++) {
            const x = [1, 0.5, 0, -0.51, -0.96][i];
            const edge = x * x;
            const arch = 0.16 - edge * 0.32;
            const depth = z - Math.max(0, z / 3.28) * edge * (0.7 - 0.42 * x);
            const h = height * (1 - 0.18 * edge);
            top.push(vertex(width * x, arch + h, depth));
            bottom.push(vertex(width * x, arch - h, depth));
        }
        return { top, bottom, loop: [...top, ...bottom.slice().reverse()] };
    });
    function endFace({ top, bottom }, i) {
        return [bottom[i], top[i], top[i + 1], bottom[i + 1]];
    }
    for (let i = 0; i < 4; i++) faces.push(endFace(rows[0], i).reverse());
    for (let i = 1; i < rows.length; i++) bridge(rows[i - 1].loop, rows[i].loop);
    // Remove the side quad before extruding it into the thumb.
    const [thumbRoot] = faces.splice(faces.findIndex(f =>
        f[0] === rows[2].bottom[0] && f[3] === rows[3].bottom[0]), 1);

    const digits = [...FINGERS, THUMB].map((spec, i) => {
        const thumb = spec === THUMB;
        let last = thumb ? thumbRoot : endFace(rows.at(-1), i);
        const rings = Array.from({ length: 9 }, () => {
            const next = Array.from({ length: 4 }, () => vertex(0, 0, 0));
            bridge(last, next);
            last = next;
            return next;
        });
        faces.push(last);
        const nail = new THREE.Mesh(nailGeometry, nailMaterial);
        const r = spec.radius;
        nail.scale.set(0.48 * r, 0.12 * r, spec.bones[2] * 0.30);
        hand.add(nail);
        const tip = new THREE.Vector3();
        const frame = new THREE.Euler(0, 0, 0, "YXZ");
        const axis = new THREE.Vector3();
        const origin = new THREE.Vector3();
        function bend(grip) {
            if (!thumb) grip -= Math.max(0, -spec.base[0]) * 0.17 * grip * (1 - grip);
            const yaw = thumb ? 0.73 - grip * 0.33 : spec.spread * (1 - grip * 0.67);
            tip.fromArray(spec.base);
            let pitch = 0;
            let row = 0;
            function ring(radius, offset, angle = pitch, turn = yaw) {
                frame.set(angle, turn, 0, "YXZ");
                const w = r * radius;
                origin.copy(tip).addScaledVector(axis.set(0, 0, 1).applyEuler(frame), offset);
                if (thumb && row < 6) {
                    // Guide the base around the palm before aiming the pad at the tile.
                    const reach = [3.01, 3.09, 3.10, 3.11, 3.10, 3.09][row];
                    origin.x = reach + (origin.x - reach) * (1 - grip) * 0.65;
                    if (row === 0) origin.y = -0.82 - grip * 0.30;
                    if (row === 1) frame.y += 0.28;
                    if (row === 2) frame.y += 0.14;
                }
                const corners = rings[row++];
                for (let j = 0; j < 4; j++) {
                    points[corners[j]].set(j < 2 ? w : -w, (j === 1 || j === 2 ? 0.94 : -0.94) * w, 0)
                        .applyEuler(frame).add(origin);
                }
            }
            for (let i = 0; i < 3; i++) {
                const curl = spec.open[i] + (spec.grip[i] - spec.open[i]) * grip;
                const radius = 1.16 - i * 0.13;
                if (i > 0) ring(radius, 0, pitch + curl / 2);
                pitch += curl;
                if (thumb && i === 0) {
                    // Round the thenar pad toward the palm as the thumb opposes.
                    ring(1.13, 1.46, pitch, yaw + 0.65);
                } else {
                    ring(radius, i === 0 ? 1.04 : 0.56);
                }
                ring(radius * 0.92, spec.bones[i] - (thumb && i === 0 ? 0.30 : 0.48));
                frame.set(pitch, yaw, 0, "YXZ");
                tip.addScaledVector(axis.set(0, 0, 1).applyEuler(frame), spec.bones[i]);
            }
            ring(0.67, 0.58 * r);
            nail.rotation.set(pitch, yaw, thumb ? -1.05 : 0, "YXZ");
            nail.position.set(0, 0.669 * r, -0.61).applyQuaternion(nail.quaternion).add(tip);
        }
        return { bend, tip };
    });

    const first = subdivide(THREE, points, faces);
    const second = subdivide(THREE, first.points, first.faces);
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(second.points.length * 3), 3);
    geometry.setAttribute("position", position);
    geometry.setIndex(second.faces.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
    hand.add(new THREE.Mesh(geometry, skin));
    // The cuff follows the forearm. Blend its rotation into the heel of the
    // hand, using the undeformed mesh each frame so the bend cannot accumulate.
    const back = new THREE.Vector3(0, 0, -1);
    const pivot = new THREE.Vector3(WRIST.x, WRIST.y, WRIST.z);
    const local = new THREE.Vector3();
    const turn = new THREE.Quaternion();
    const rotation = new THREE.Quaternion();
    const wrist = [];
    function alignWrist(direction, orientation) {
        local.copy(direction).applyQuaternion(rotation.copy(orientation).invert());
        turn.setFromUnitVectors(back, local);
        const amount = Math.min(1, 1.15 / Math.max(0.001, rotation.identity().angleTo(turn)));
        const normal = geometry.attributes.normal;
        for (const { index, weight, restNormal } of wrist) {
            rotation.identity().slerp(turn, amount * weight);
            local.copy(second.points[index]).sub(pivot).applyQuaternion(rotation).add(pivot);
            local.toArray(position.array, index * 3);
            local.copy(restNormal).applyQuaternion(rotation).toArray(normal.array, index * 3);
        }
        position.needsUpdate = normal.needsUpdate = true;
    }
    function update() {
        first.update();
        second.update();
        for (let i = 0; i < second.points.length; i++) second.points[i].toArray(position.array, i * 3);
        position.needsUpdate = true;
        geometry.computeVertexNormals();
        if (!wrist.length) {
            second.points.forEach(({ z }, index) => {
                const weight = THREE.MathUtils.smoothstep(-z, 1.45, 3.65);
                if (weight > 0) wrist.push({ index, weight, restNormal: new THREE.Vector3() });
            });
        }
        for (const { index, restNormal } of wrist) restNormal.fromBufferAttribute(geometry.attributes.normal, index);
    }
    return { digits, update, alignWrist };

}

// Cache Catmull-Clark connectivity once. Only positions change during a discard.
function subdivide(THREE, source, quads) {
    const points = source.map(() => new THREE.Vector3());
    const faces = [];
    const edges = new Map();
    const neighbours = source.map(() => []);
    const centers = [];
    for (const quad of quads) {
        const center = points.push(new THREE.Vector3()) - 1;
        centers.push({ point: points[center], quad });
        const mids = quad.map((a, i) => {
            const b = quad[(i + 1) % 4];
            const key = Math.min(a, b) * source.length + Math.max(a, b);
            if (!edges.has(key)) {
                const index = points.push(new THREE.Vector3()) - 1;
                edges.set(key, { index, a, b, centers: [] });
            }
            const edge = edges.get(key);
            edge.centers.push(points[center]);
            neighbours[a].push({ other: source[b], face: points[center] });
            return edge.index;
        });
        quad.forEach((a, i) => faces.push([a, mids[i], center, mids[(i + 3) % 4]]));
    }
    function update() {
        for (const { point, quad } of centers) {
            point.set(0, 0, 0);
            for (const index of quad) point.add(source[index]);
            point.multiplyScalar(0.25);
        }
        for (const { index, a, b, centers } of edges.values()) {
            points[index].copy(source[a]).add(source[b]).add(centers[0]).add(centers[1]).multiplyScalar(0.25);
        }
        for (let i = 0; i < source.length; i++) {
            const n = neighbours[i].length;
            const point = points[i].copy(source[i]).multiplyScalar(n * (n - 2));
            for (const { other, face } of neighbours[i]) point.add(other).add(face);
            point.multiplyScalar(1 / (n * n));
        }
    }
    return { points, faces, update };
}



function nailColor(THREE, skin) {
    return new THREE.Color(skin).lerp(new THREE.Color(0xffdee0), 0.42).getHex();
}

// A unit-length sleeve tube from y = 0 up to y = 1.
function tubeGeometry(THREE, radiusBottom, radiusTop) {
    const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, 1, 18, 1);
    geometry.translate(0, 0.5, 0);
    return geometry;
}

// ---------- Landing burst: a ring on the felt, a soft glow and a few specks ----------

const BURST_MS = 520;
const SPECKS = 14;

export function createImpactBursts(THREE, { lowPower }) {
    return new ImpactBursts(THREE, lowPower);
}

class ImpactBursts {
    constructor(THREE, lowPower) {
        this.THREE = THREE;
        this.group = new THREE.Group();
        this.texture = glowTexture(THREE);
        this.pool = [];
        this.specks = lowPower ? 8 : SPECKS;
        for (let index = 0; index < 4; index += 1) {
            this.pool.push(this.createBurst());
        }
    }

    createBurst() {
        const THREE = this.THREE;
        const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.7, 1, 48),
            new THREE.MeshBasicMaterial({
                color: 0xffe6a8,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                toneMapped: false,
            })
        );
        ring.rotation.x = -Math.PI / 2;

        const glow = new THREE.Mesh(
            new THREE.PlaneGeometry(1, 1),
            new THREE.MeshBasicMaterial({
                map: this.texture,
                color: 0xfff1c9,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                toneMapped: false,
            })
        );
        glow.rotation.x = -Math.PI / 2;

        const positions = new Float32Array(this.specks * 3);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        const specks = new THREE.Points(
            geometry,
            new THREE.PointsMaterial({
                map: this.texture,
                color: 0xfff4d6,
                size: 0.55,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                toneMapped: false,
            })
        );
        specks.frustumCulled = false;

        const group = new THREE.Group();
        group.add(glow, ring, specks);
        group.visible = false;
        [glow, ring, specks].forEach((node) => {
            node.renderOrder = 2;
        });
        this.group.add(group);
        return {
            group,
            ring,
            glow,
            specks,
            velocities: new Float32Array(this.specks * 3),
            start: -Infinity,
            scale: 1,
        };
    }

    spawn(position, now, scale = 1) {
        const burst = this.pool.reduce((oldest, item) => (item.start < oldest.start ? item : oldest));
        burst.start = now;
        burst.scale = scale;
        burst.group.position.set(position.x, 0.06, position.z);
        burst.group.visible = true;
        const positions = burst.specks.geometry.attributes.position;
        for (let index = 0; index < this.specks; index += 1) {
            const angle = (index / this.specks) * Math.PI * 2 + Math.random() * 0.5;
            const speed = (7 + Math.random() * 8) * scale;
            burst.velocities[index * 3] = Math.cos(angle) * speed;
            burst.velocities[index * 3 + 1] = (4 + Math.random() * 6) * scale;
            burst.velocities[index * 3 + 2] = Math.sin(angle) * speed;
            positions.setXYZ(index, Math.cos(angle) * 1.2, 0.4, Math.sin(angle) * 1.2);
        }
        positions.needsUpdate = true;
    }

    // Returns true while any burst is still showing.
    step(now) {
        let active = false;
        this.pool.forEach((burst) => {
            if (!burst.group.visible) {
                return;
            }
            const elapsed = now - burst.start;
            const progress = elapsed / BURST_MS;
            if (progress >= 1) {
                burst.group.visible = false;
                return;
            }
            active = true;
            const fade = 1 - progress;
            const ringGrow = 1 - Math.pow(1 - progress, 3);
            burst.ring.scale.setScalar((2.2 + ringGrow * 7.5) * burst.scale);
            burst.ring.material.opacity = Math.pow(fade, 1.4);

            const glowProgress = Math.min(1, elapsed / 260);
            burst.glow.scale.setScalar((5 + glowProgress * 5) * burst.scale);
            burst.glow.material.opacity = 0.75 * Math.pow(1 - glowProgress, 2);

            const seconds = elapsed / 1000;
            const positions = burst.specks.geometry.attributes.position;
            for (let index = 0; index < this.specks; index += 1) {
                const vx = burst.velocities[index * 3];
                const vy = burst.velocities[index * 3 + 1];
                const vz = burst.velocities[index * 3 + 2];
                const drag = 1 - Math.min(0.85, seconds * 1.6);
                const startX = (vx / Math.hypot(vx, vz)) * 1.2;
                const startZ = (vz / Math.hypot(vx, vz)) * 1.2;
                positions.setXYZ(
                    index,
                    startX + vx * seconds * drag,
                    Math.max(0.1, 0.4 + vy * seconds - 22 * seconds * seconds),
                    startZ + vz * seconds * drag
                );
            }
            positions.needsUpdate = true;
            burst.specks.material.opacity = Math.pow(fade, 1.3);
            burst.specks.material.size = 0.55 * burst.scale;
        });
        return active;
    }
}

function glowTexture(THREE) {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.35, "rgba(255,255,255,0.55)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}
