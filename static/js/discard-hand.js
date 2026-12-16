// The hand that plays a discard on the 3D table, and the little burst where the tile lands.
// Everything is built from simple shapes at load time: no model file to download.
//
// Hand space (before scaling, table units of about 1 cm): +z is where the fingers point,
// +y is the back of the hand, and the thumb of this right hand is on the -x side.

const PALM = { halfWidth: 3.5, halfThickness: 1.15, halfLength: 3.7 };
const WRIST = { x: 0, y: 0.15, z: -3.2 };

// Base of each finger on the front edge of the palm, how far it spreads, and its three bones.
const FINGERS = [
    { x: -2.55, z: 3.35, spread: -0.1, bones: [2.9, 2.0, 1.65], radius: 0.78, open: [0.1, 0.14, 0.1], grip: [0.42, 0.62, 0.42] },
    { x: -0.82, z: 3.6, spread: -0.02, bones: [3.2, 2.15, 1.75], radius: 0.8, open: [0.12, 0.16, 0.1], grip: [0.5, 0.66, 0.44] },
    { x: 0.9, z: 3.35, spread: 0.07, bones: [3.0, 2.05, 1.65], radius: 0.75, open: [0.16, 0.2, 0.12], grip: [0.78, 0.92, 0.6] },
    { x: 2.5, z: 2.75, spread: 0.18, bones: [2.35, 1.55, 1.4], radius: 0.66, open: [0.22, 0.24, 0.14], grip: [0.95, 1.05, 0.7] },
];
const THUMB = {
    base: { x: -2.9, y: -0.55, z: -1.3 },
    bones: [2.5, 2.05, 1.75],
    radius: [1.05, 0.9, 0.82],
    open: { yaw: -0.72, pitch: 0.22, roll: -0.4, curl: [0.08, 0.1] },
    grip: { yaw: 0.2, pitch: 0.82, roll: -0.15, curl: [0.22, 0.3] },
};

const ARM = { upper: 22, fore: 21 };

export function createHandRig(THREE, options) {
    return new HandRig(THREE, options);
}

class HandRig {
    constructor(THREE, { skin, sleeve, band, cuff, castShadow }) {
        this.THREE = THREE;
        this.materials = [
            new THREE.MeshPhongMaterial({ color: skin, shininess: 14, specular: 0x241812 }),
            new THREE.MeshPhongMaterial({ color: sleeve, shininess: 8, specular: 0x111111 }),
            new THREE.MeshPhongMaterial({ color: band, shininess: 20, specular: 0x222222 }),
            new THREE.MeshPhongMaterial({ color: cuff, shininess: 10, specular: 0x1a1a1a }),
            new THREE.MeshPhongMaterial({ color: nailColor(THREE, skin), shininess: 70, specular: 0x555555 }),
        ];
        const [skinMaterial, sleeveMaterial, bandMaterial, cuffMaterial, nailMaterial] = this.materials;
        const nailGeometry = new THREE.SphereGeometry(1, 12, 8);

        this.root = new THREE.Group();
        this.root.visible = false;

        // ---- Hand ----
        this.hand = new THREE.Group();
        this.root.add(this.hand);
        this.hand.add(new THREE.Mesh(palmGeometry(THREE), skinMaterial));

        // Short, so it stays inside the shirt cuff whichever way the arm turns.
        const wrist = new THREE.Mesh(boneGeometry(THREE, 1.5, 1.4), skinMaterial);
        wrist.position.set(WRIST.x, WRIST.y, WRIST.z + 0.9);
        wrist.rotation.y = Math.PI;
        this.hand.add(wrist);

        this.fingers = FINGERS.map((spec) => {
            const joints = [];
            let parent = new THREE.Group();
            parent.position.set(spec.x, 0.15, spec.z);
            parent.rotation.y = spec.spread;
            this.hand.add(parent);
            spec.bones.forEach((length, index) => {
                const joint = index === 0 ? parent : new THREE.Group();
                if (index > 0) {
                    joint.position.z = spec.bones[index - 1];
                    parent.add(joint);
                }
                const radius = spec.radius * (index === 2 ? 0.9 : 1 - index * 0.04);
                joint.add(new THREE.Mesh(boneGeometry(THREE, radius, length), skinMaterial));
                if (index === 2) {
                    joint.add(nailMesh(THREE, nailGeometry, nailMaterial, radius, length));
                }
                joints.push(joint);
                parent = joint;
            });
            const tip = new THREE.Object3D();
            tip.position.z = spec.bones[2] + spec.radius * 0.35;
            parent.add(tip);
            return { spec, joints, tip };
        });

        const thumbBase = new THREE.Group();
        thumbBase.position.set(THUMB.base.x, THUMB.base.y, THUMB.base.z);
        this.hand.add(thumbBase);
        const thumbJoints = [thumbBase];
        let thumbParent = thumbBase;
        THUMB.bones.forEach((length, index) => {
            const joint = index === 0 ? thumbBase : new THREE.Group();
            if (index > 0) {
                joint.position.z = THUMB.bones[index - 1];
                thumbParent.add(joint);
                thumbJoints.push(joint);
            }
            joint.add(new THREE.Mesh(boneGeometry(THREE, THUMB.radius[index], length), skinMaterial));
            if (index === 2) {
                // The thumb is turned on its side: its nail faces out, not up.
                const nail = nailMesh(THREE, nailGeometry, nailMaterial, THUMB.radius[index], length);
                nail.position.applyAxisAngle(new THREE.Vector3(0, 0, 1), 0.9);
                nail.rotation.z = 0.9;
                joint.add(nail);
            }
            thumbParent = joint;
        });
        const thumbTip = new THREE.Object3D();
        thumbTip.position.z = THUMB.bones[2] + 0.3;
        thumbParent.add(thumbTip);
        this.thumb = { joints: thumbJoints, tip: thumbTip };

        // ---- Arm: forearm (wrist to elbow) and upper arm (elbow to shoulder) ----
        this.forearm = new THREE.Group();
        const shirtCuff = new THREE.Mesh(tubeGeometry(THREE, 2.05, 2.1), cuffMaterial);
        shirtCuff.scale.y = 1.5;
        const sleeveBand = new THREE.Mesh(tubeGeometry(THREE, 2.32, 2.36), bandMaterial);
        sleeveBand.position.y = 1.15;
        sleeveBand.scale.y = 0.75;
        this.forearmSleeve = new THREE.Mesh(tubeGeometry(THREE, 2.3, 2.65), sleeveMaterial);
        this.forearmSleeve.position.y = 1.8;
        this.forearm.add(shirtCuff, sleeveBand, this.forearmSleeve);
        this.root.add(this.forearm);

        this.upperArm = new THREE.Group();
        const elbow = new THREE.Mesh(new THREE.SphereGeometry(2.62, 16, 12), sleeveMaterial);
        this.upperArmSleeve = new THREE.Mesh(tubeGeometry(THREE, 2.65, 2.95), sleeveMaterial);
        this.upperArm.add(elbow, this.upperArmSleeve);
        this.root.add(this.upperArm);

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
            elbow: new THREE.Vector3(),
            direction: new THREE.Vector3(),
            side: new THREE.Vector3(),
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
        this.fingers.forEach(({ spec, joints }) => {
            joints.forEach((joint, index) => {
                joint.rotation.x = spec.open[index] + (spec.grip[index] - spec.open[index]) * grip;
            });
        });
        const open = THUMB.open;
        const closed = THUMB.grip;
        const mix = (a, b) => a + (b - a) * grip;
        this.thumb.joints[0].rotation.set(mix(open.pitch, closed.pitch), mix(open.yaw, closed.yaw), mix(open.roll, closed.roll), "YXZ");
        this.thumb.joints[1].rotation.x = mix(open.curl[0], closed.curl[0]);
        this.thumb.joints[2].rotation.x = mix(open.curl[1], closed.curl[1]);
    }

    // Where a held tile's centre sits, in hand space: between the pinching fingertips.
    measureGripPoint() {
        const THREE = this.THREE;
        this.hand.position.set(0, 0, 0);
        this.hand.quaternion.identity();
        this.hand.scale.setScalar(1);
        this.hand.updateMatrixWorld(true);
        const index = this.fingers[0].tip.getWorldPosition(new THREE.Vector3());
        const middle = this.fingers[1].tip.getWorldPosition(new THREE.Vector3());
        const thumb = this.thumb.tip.getWorldPosition(new THREE.Vector3());
        const fingers = index.add(middle).multiplyScalar(0.5);
        return fingers.add(thumb).multiplyScalar(0.5);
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

    // Place the hand, then bend the arm from the wrist back to the shoulder.
    // pole: the way the elbow points (out to the side and down).
    pose(position, quaternion, scale, shoulder, pole) {
        const THREE = this.THREE;
        const { wrist, elbow, direction, side, up } = this.tmp;
        this.hand.position.copy(position);
        this.hand.quaternion.copy(quaternion);
        this.hand.scale.setScalar(scale);
        this.hand.updateMatrix();
        wrist.set(WRIST.x, WRIST.y, WRIST.z).applyMatrix4(this.hand.matrix);

        const upper = ARM.upper * scale;
        const fore = ARM.fore * scale;
        direction.copy(shoulder).sub(wrist);
        const distance = Math.max(0.001, direction.length());
        direction.divideScalar(distance);
        if (distance >= upper + fore - 0.01) {
            // Out of reach: the arm is straight (and stretches a little if it must).
            elbow.copy(wrist).addScaledVector(direction, distance * (fore / (upper + fore)));
        } else {
            const along = (fore * fore - upper * upper + distance * distance) / (2 * distance);
            const height = Math.sqrt(Math.max(0, fore * fore - along * along));
            side.copy(pole).addScaledVector(direction, -pole.dot(direction));
            if (side.lengthSq() < 1e-6) {
                side.set(0, -1, 0);
            }
            side.normalize();
            elbow.copy(wrist).addScaledVector(direction, along).addScaledVector(side, height);
        }

        this.placeSegment(this.forearm, this.forearmSleeve, wrist, elbow, scale, 1.8, up);
        this.placeSegment(this.upperArm, this.upperArmSleeve, elbow, shoulder, scale, 0, up);
        this.root.visible = this.opacity > 0.001;
        return this;
    }

    placeSegment(group, sleeve, from, to, scale, sleeveStart, up) {
        const THREE = this.THREE;
        const direction = new THREE.Vector3().subVectors(to, from);
        const length = direction.length() / scale;
        group.position.copy(from);
        group.quaternion.setFromUnitVectors(up, direction.normalize());
        group.scale.setScalar(scale);
        sleeve.scale.y = Math.max(0.01, length - sleeveStart);
    }

    hide() {
        this.root.visible = false;
    }
}

// A slab with rounded edges, a little narrower at the wrist, a little domed on the back.
function palmGeometry(THREE) {
    const geometry = new THREE.SphereGeometry(1, 28, 18);
    const position = geometry.attributes.position;
    const point = new THREE.Vector3();
    for (let index = 0; index < position.count; index += 1) {
        point.fromBufferAttribute(position, index);
        const x = Math.sign(point.x) * Math.pow(Math.abs(point.x), 0.42);
        const y = Math.sign(point.y) * Math.pow(Math.abs(point.y), 0.7);
        const z = Math.sign(point.z) * Math.pow(Math.abs(point.z), 0.42);
        const along = (z + 1) / 2;
        const width = PALM.halfWidth * (0.84 + 0.16 * along);
        const dome = y > 0 ? 1 + 0.18 * (1 - x * x) : 1;
        position.setXYZ(index, x * width, y * PALM.halfThickness * dome, z * PALM.halfLength);
    }
    geometry.computeVertexNormals();
    return geometry;
}

// A fingernail on the back of a finger's last bone.
function nailMesh(THREE, geometry, material, radius, length) {
    const nail = new THREE.Mesh(geometry, material);
    nail.position.set(0, radius * 0.62, length * 0.62);
    nail.scale.set(radius * 0.68, radius * 0.3, length * 0.42);
    return nail;
}

function nailColor(THREE, skin) {
    return new THREE.Color(skin).lerp(new THREE.Color(0xffeef0), 0.55).getHex();
}

// One finger bone: a capsule from the joint (origin) to the next joint along +z.
function boneGeometry(THREE, radius, length) {
    const geometry = new THREE.CapsuleGeometry(radius, length, 4, 12);
    geometry.rotateX(Math.PI / 2);
    geometry.translate(0, 0, length / 2);
    geometry.scale(1, 0.9, 1);
    return geometry;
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
