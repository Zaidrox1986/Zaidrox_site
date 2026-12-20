/**
 * Earth.js - Cinematic 3D Earth visualization using Three.js
 *
 * Rendering layers (back to front):
 *   1. Twinkling star field (custom points shader)
 *   2. Earth surface  - day map / night city lights / ocean glint / Fresnel scattering
 *   3. Cloud layer    - sun-lit clouds with a blue atmospheric tint at the limb
 *   4. Event dots     - additive points: estimated births (blue) and deaths (orange)
 *   5. Country outline - highlight of the selected country
 *   6. Atmosphere     - additive glow shells (tight rim + soft outer halo)
 *   7. Sun bloom      - additive glow quads on the sun-lit limb
 */

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */

// Shared by the Earth surface and the cloud layer
const PLANET_VERTEX_SHADER = `
    varying vec2 vUv;
    varying vec3 vWorldNormal;
    varying vec3 vWorldPosition;

    void main() {
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPosition.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
    }
`;

const EARTH_FRAGMENT_SHADER = `
    uniform sampler2D dayMap;
    uniform sampler2D nightMap;
    uniform sampler2D specularMap;
    uniform sampler2D cloudMap;
    uniform vec3 sunDirection;

    varying vec2 vUv;
    varying vec3 vWorldNormal;
    varying vec3 vWorldPosition;

    void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPosition);
        vec3 L = normalize(sunDirection);

        float NdotL = dot(N, L);
        float NdotV = max(dot(N, V), 0.0);

        vec3 daySample = texture2D(dayMap, vUv).rgb;
        vec3 nightSample = texture2D(nightMap, vUv).rgb;
        float waterMask = smoothstep(0.35, 0.85, texture2D(specularMap, vUv).r);
        float cloudDensity = texture2D(cloudMap, vUv).a;

        // --- Day side colour grading: deep azure oceans, muted cool land
        vec3 graded = pow(daySample, vec3(1.12));
        vec3 oceanColor = graded * vec3(0.40, 1.00, 1.62) * 1.22;
        vec3 landColor = graded * vec3(0.82, 0.93, 1.02) * 1.0;
        vec3 surface = mix(landColor, oceanColor, waterMask);

        // --- Soft terminator between day and night
        float daylight = smoothstep(-0.14, 0.52, NdotL);
        vec3 color = surface * pow(daylight, 1.2) * 1.16;

        // --- Specular sun glint on the oceans
        vec3 H = normalize(L + V);
        float glint = pow(max(dot(N, H), 0.0), 70.0) * waterMask * smoothstep(0.0, 0.35, NdotL);
        color += vec3(0.55, 0.80, 1.0) * glint * 0.7;

        // --- Night side
        float nightAmount = smoothstep(0.12, -0.22, NdotL);
        // Faint navy ambient so the dark side is not flat black
        color += surface * vec3(0.020, 0.045, 0.10) * nightAmount;

        // City lights: warm gold, slightly veiled by thick clouds
        vec3 lightsSample = max(nightSample - 0.10, 0.0);
        vec3 lights = pow(lightsSample, vec3(1.25)) * vec3(1.55, 1.10, 0.50) * 3.6;
        float lightVisibility = 1.0 - 0.55 * smoothstep(0.30, 0.90, cloudDensity);
        color += lights * nightAmount * lightVisibility;

        // --- Atmospheric scattering on the surface (Fresnel rim)
        float fresnel = pow(1.0 - NdotV, 3.0);
        float sunlitLimb = smoothstep(-0.35, 0.60, NdotL);
        color += vec3(0.08, 0.36, 0.95) * fresnel * (0.20 + 0.62 * sunlitLimb);

        // Hot cyan-white inner rim where the limb faces the sun
        float hotRim = pow(1.0 - NdotV, 6.5) * smoothstep(0.05, 0.85, NdotL);
        color += vec3(0.52, 0.84, 1.0) * hotRim * 0.95;

        gl_FragColor = vec4(color, 1.0);
    }
`;

const CLOUDS_FRAGMENT_SHADER = `
    uniform sampler2D cloudMap;
    uniform vec3 sunDirection;

    varying vec2 vUv;
    varying vec3 vWorldNormal;
    varying vec3 vWorldPosition;

    void main() {
        // The cloud texture stores its density in the alpha channel
        float density = texture2D(cloudMap, vUv).a;
        float coverage = smoothstep(0.10, 0.76, density);
        if (coverage < 0.01) discard;

        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPosition);
        vec3 L = normalize(sunDirection);

        float NdotL = dot(N, L);
        float NdotV = max(dot(N, V), 0.0);

        // Day / night lighting of the cloud tops
        float daylight = smoothstep(-0.22, 0.42, NdotL);
        vec3 nightTint = vec3(0.030, 0.065, 0.160);
        vec3 dayTint = vec3(0.86, 0.93, 1.0);
        vec3 cloudColor = mix(nightTint, dayTint, daylight);
        cloudColor *= 0.45 + 1.05 * daylight * daylight;

        // Blue atmospheric tint toward the limb, almost white where sun-lit
        float rim = pow(1.0 - NdotV, 2.6);
        cloudColor += vec3(0.16, 0.44, 0.95) * rim * (0.28 + 0.60 * daylight);
        float hotRim = pow(1.0 - NdotV, 5.5) * smoothstep(0.05, 0.80, NdotL);
        cloudColor += vec3(0.55, 0.84, 1.0) * hotRim * 0.85;

        gl_FragColor = vec4(cloudColor, coverage * 0.90);
    }
`;

// Atmosphere shells are rendered from the inside (BackSide) and added on top
const ATMOSPHERE_VERTEX_SHADER = `
    varying vec3 vWorldNormal;
    varying vec3 vViewNormal;
    varying vec3 vViewPosition;

    void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 viewPosition = viewMatrix * worldPosition;
        vViewNormal = normalize(normalMatrix * normal);
        vViewPosition = viewPosition.xyz;
        gl_Position = projectionMatrix * viewPosition;
    }
`;

const ATMOSPHERE_FRAGMENT_SHADER = `
    uniform vec3 sunDirection;
    uniform vec3 glowColor;
    uniform vec3 hotColor;
    uniform float falloff;
    uniform float intensity;
    uniform float nightFloor;

    varying vec3 vWorldNormal;
    varying vec3 vViewNormal;
    varying vec3 vViewPosition;

    void main() {
        vec3 N = normalize(vViewNormal);
        vec3 V = normalize(-vViewPosition);
        vec3 L = normalize(sunDirection);

        // On the far hemisphere of the shell, N.V goes from -1 (centre)
        // to 0 (silhouette). Bright at the planet edge, zero at the outer edge.
        float depth = clamp(-dot(N, V), 0.0, 1.0);
        float glow = pow(depth, falloff);

        // Brighter on the side facing the sun
        float sunFacing = dot(normalize(vWorldNormal), L);
        float sunFactor = smoothstep(-0.55, 0.65, sunFacing);
        float brightness = nightFloor + (1.0 - nightFloor) * sunFactor;

        vec3 color = mix(glowColor, hotColor, pow(sunFactor, 2.5) * 0.85);
        float alpha = glow * intensity * brightness;

        gl_FragColor = vec4(color, alpha);
    }
`;

// Camera-facing sun bloom quads (plane geometry, additive)
const BLOOM_VERTEX_SHADER = `
    varying vec2 vUv;

    void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

const BLOOM_FRAGMENT_SHADER = `
    uniform vec3 color;
    uniform float intensity;
    uniform float coreSharpness;
    uniform float haloPower;

    varying vec2 vUv;

    void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float d = length(p);

        // Soft halo reaching exactly zero at the quad edge + tight hot core
        float halo = pow(clamp(1.0 - d, 0.0, 1.0), haloPower);
        float core = exp(-d * d * coreSharpness);
        float alpha = (halo * 0.45 + core * 0.55) * intensity;

        gl_FragColor = vec4(color, alpha);
    }
`;

const STAR_VERTEX_SHADER = `
    attribute float aSize;
    attribute float aPhase;
    attribute vec3 aColor;

    uniform float uTime;
    uniform float uPixelRatio;

    varying vec3 vColor;
    varying float vTwinkle;

    void main() {
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;

        float twinkle = sin(uTime * (0.6 + aPhase * 1.4) + aPhase * 43.0) * 0.5 + 0.5;
        vTwinkle = 0.62 + 0.38 * twinkle;

        gl_PointSize = aSize * uPixelRatio * (120.0 / -mvPosition.z) * (0.85 + 0.15 * twinkle);
    }
`;

const STAR_FRAGMENT_SHADER = `
    varying vec3 vColor;
    varying float vTwinkle;

    void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float dist = length(uv) * 2.0;
        float core = smoothstep(1.0, 0.0, dist);
        float alpha = pow(core, 3.0) * vTwinkle;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(vColor * (0.55 + core), alpha);
    }
`;

// Event dots (estimated births / deaths): soft glowing sprites, additive
const EVENT_VERTEX_SHADER = `
    attribute float aSize;
    attribute float aPhase;
    attribute vec3 aColor;

    uniform float uTime;
    uniform float uPixelRatio;
    uniform float uScale;

    varying vec3 vColor;
    varying float vTwinkle;

    void main() {
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;

        float pulse = sin(uTime * (0.9 + aPhase * 1.8) + aPhase * 61.0) * 0.5 + 0.5;
        vTwinkle = 0.72 + 0.28 * pulse;
        gl_PointSize = aSize * uPixelRatio * (uScale / -mvPosition.z) * (0.88 + 0.12 * pulse);
    }
`;

const EVENT_FRAGMENT_SHADER = `
    uniform float uOpacity;

    varying vec3 vColor;
    varying float vTwinkle;

    void main() {
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float d = length(p);
        if (d > 1.0) discard;

        float core = smoothstep(1.0, 0.0, d);
        float glow = pow(core, 2.6);
        float hot = smoothstep(0.45, 0.0, d);
        float alpha = (glow * 0.62 + hot * 0.62) * vTwinkle * uOpacity;
        if (alpha < 0.008) discard;

        gl_FragColor = vec4(vColor * (0.80 + hot * 0.75), alpha);
    }
`;

/* ------------------------------------------------------------------ */
/* Earth                                                               */
/* ------------------------------------------------------------------ */

class Earth {
    constructor(containerId) {
        this.container = document.getElementById(containerId);

        // Scene objects
        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.planet = null;          // tilted wrapper (axial tilt)
        this.globe = null;           // rotating group: surface + clouds
        this.earth = null;
        this.clouds = null;
        this.atmosphereShells = [];
        this.bloomSprites = [];
        this.stars = null;

        // V2: event dots, country highlight and picking
        this.pointLayers = {};          // { births: THREE.Points, deaths: THREE.Points }
        this.pendingEventData = null;   // dots waiting for the globe to be built
        this.highlightGroup = null;
        this.pendingHighlight = null;
        this.raycaster = new THREE.Raycaster();
        this.pointerDown = null;
        this.lastTouchTime = -Infinity;
        this.onCountryPick = null;      // callback({ lat, lon }) on globe click / tap
        this.onCountryMiss = null;      // callback() when the click misses the globe
        this.focus = null;              // smooth rotation towards a country
        this.POINT_SCALE = 46;          // base size of the event dots at default zoom
        this.POINT_RADIUS = 1.010;      // radius factor so dots float above clouds

        // Scene constants
        this.EARTH_RADIUS = 2;
        this.SUN_DIRECTION = new THREE.Vector3(-0.50, 0.70, 0.42).normalize();
        this.AXIAL_TILT = -0.16;
        this.TEXTURE_CDN = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r128/examples/textures/planets/';
        // Local textures work over http(s); on file:// browsers block WebGL uploads, so use the CDN
        this.useLocalTextures = window.location.protocol !== 'file:';
        this.maxAnisotropy = 1;

        // Rotation controls
        this.isDragging = false;
        this.previousMousePosition = { x: 0, y: 0 };
        this.autoRotate = true;
        this.rotationSpeed = 0.03; // radians per second
        this.resumeRotationTimer = null;

        // Zoom controls
        this.defaultZoom = 6.9;
        this.targetZoom = this.defaultZoom;
        this.currentZoom = this.defaultZoom;
        this.minZoom = 3.4;
        this.maxZoom = 12;

        this.clock = new THREE.Clock();
        this.elapsed = 0;

        this.init();
    }

    init() {
        // Create scene
        this.scene = new THREE.Scene();

        // Create camera
        this.camera = new THREE.PerspectiveCamera(
            45,
            window.innerWidth / window.innerHeight,
            0.1,
            1000
        );
        this.camera.position.z = this.currentZoom;

        // Create renderer (transparent: the CSS backdrop gradient shows through)
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.setClearColor(0x000000, 0);
        this.container.appendChild(this.renderer.domElement);

        this.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();

        // Star field can be built right away
        this.createStars();

        // Earth, clouds and atmosphere are built once the textures are ready
        this.loadTextures();

        // Event listeners
        this.addEventListeners();

        // Animation loop
        this.animate();
    }

    /* ---------------------------- Textures ---------------------------- */

    loadTextures() {
        const files = {
            day: 'earth_atmos_2048.jpg',
            night: 'earth_lights_2048.png',
            specular: 'earth_specular_2048.jpg',
            clouds: 'earth_clouds_2048.png'
        };

        const textures = {};
        const keys = Object.keys(files);
        let remaining = keys.length;

        const done = (key, texture) => {
            texture.anisotropy = this.maxAnisotropy;
            textures[key] = texture;
            remaining -= 1;
            if (remaining === 0) {
                this.buildEarth(textures);
            }
        };

        keys.forEach((key) => {
            this.loadTexture(files[key], (texture) => done(key, texture), () => {
                // Last resort: flat colour so the globe still shows up
                const colours = {
                    day: [24, 62, 130, 255],
                    night: [0, 0, 0, 255],
                    specular: [255, 255, 255, 255],
                    clouds: [255, 255, 255, 0]
                };
                done(key, this.createSolidTexture(colours[key]));
            });
        });
    }

    loadTexture(fileName, onLoad, onError) {
        const loader = new THREE.TextureLoader();
        loader.setCrossOrigin('anonymous');

        const cdnUrl = this.TEXTURE_CDN + fileName;
        const primaryUrl = this.useLocalTextures ? 'textures/' + fileName : cdnUrl;

        loader.load(
            primaryUrl,
            (texture) => onLoad(texture),
            undefined,
            () => {
                if (primaryUrl === cdnUrl) {
                    console.error('HUMANITY: unable to load texture', fileName);
                    onError();
                    return;
                }
                // Local texture missing: retry from the CDN
                loader.load(cdnUrl, (texture) => onLoad(texture), undefined, (error) => {
                    console.error('HUMANITY: unable to load texture', fileName, error);
                    onError();
                });
            }
        );
    }

    createSolidTexture(rgba) {
        const texture = new THREE.DataTexture(new Uint8Array(rgba), 1, 1, THREE.RGBAFormat);
        texture.needsUpdate = true;
        return texture;
    }

    /* -------------------------- Scene building ------------------------- */

    buildEarth(textures) {
        this.planet = new THREE.Group();
        this.planet.rotation.z = this.AXIAL_TILT;
        this.scene.add(this.planet);

        this.globe = new THREE.Group();
        this.planet.add(this.globe);

        this.createEarth(textures);
        this.createClouds(textures);
        this.createAtmosphere();
        this.createSunBloom();

        // V2 layers (dots may have been computed before the textures finished loading)
        if (this.pendingEventData) {
            this.createEventPointLayers();
        }
        if (this.pendingHighlight) {
            const feature = this.pendingHighlight;
            this.pendingHighlight = null;
            this.highlightFeature(feature);
        }
    }

    createEarth(textures) {
        const geometry = new THREE.SphereGeometry(this.EARTH_RADIUS, 128, 128);
        const material = new THREE.ShaderMaterial({
            uniforms: {
                dayMap: { value: textures.day },
                nightMap: { value: textures.night },
                specularMap: { value: textures.specular },
                cloudMap: { value: textures.clouds },
                sunDirection: { value: this.SUN_DIRECTION }
            },
            vertexShader: PLANET_VERTEX_SHADER,
            fragmentShader: EARTH_FRAGMENT_SHADER
        });

        this.earth = new THREE.Mesh(geometry, material);
        this.earth.renderOrder = 0;
        this.globe.add(this.earth);
    }

    createClouds(textures) {
        const geometry = new THREE.SphereGeometry(this.EARTH_RADIUS * 1.006, 96, 96);
        const material = new THREE.ShaderMaterial({
            uniforms: {
                cloudMap: { value: textures.clouds },
                sunDirection: { value: this.SUN_DIRECTION }
            },
            vertexShader: PLANET_VERTEX_SHADER,
            fragmentShader: CLOUDS_FRAGMENT_SHADER,
            transparent: true,
            depthWrite: false
        });

        this.clouds = new THREE.Mesh(geometry, material);
        this.clouds.renderOrder = 1;
        this.globe.add(this.clouds);
    }

    createAtmosphere() {
        const R = this.EARTH_RADIUS;

        // Each shell adds a layer of glow: tight bright rim, inner halo, wide haze.
        // `intensity` is tuned so the alpha at the planet's edge matches the target.
        const shells = [
            {
                radius: R * 1.030,
                falloff: 1.35,
                intensity: 4.4,
                nightFloor: 0.20,
                glowColor: [0.12, 0.40, 1.0],
                hotColor: [0.58, 0.83, 1.0]
            },
            {
                radius: R * 1.085,
                falloff: 2.20,
                intensity: 3.4,
                nightFloor: 0.14,
                glowColor: [0.06, 0.28, 0.92],
                hotColor: [0.26, 0.56, 1.0]
            },
            {
                radius: R * 1.26,
                falloff: 3.00,
                intensity: 1.1,
                nightFloor: 0.18,
                glowColor: [0.030, 0.13, 0.50],
                hotColor: [0.08, 0.28, 0.80]
            }
        ];

        shells.forEach((config, index) => {
            const geometry = new THREE.SphereGeometry(config.radius, 64, 64);
            const material = new THREE.ShaderMaterial({
                uniforms: {
                    sunDirection: { value: this.SUN_DIRECTION },
                    glowColor: { value: new THREE.Color(config.glowColor[0], config.glowColor[1], config.glowColor[2]) },
                    hotColor: { value: new THREE.Color(config.hotColor[0], config.hotColor[1], config.hotColor[2]) },
                    falloff: { value: config.falloff },
                    intensity: { value: config.intensity },
                    nightFloor: { value: config.nightFloor }
                },
                vertexShader: ATMOSPHERE_VERTEX_SHADER,
                fragmentShader: ATMOSPHERE_FRAGMENT_SHADER,
                side: THREE.BackSide,
                blending: THREE.AdditiveBlending,
                transparent: true,
                depthWrite: false
            });

            const mesh = new THREE.Mesh(geometry, material);
            mesh.renderOrder = 2 + index;
            this.scene.add(mesh);
            this.atmosphereShells.push(mesh);
        });
    }

    createSunBloom() {
        // Anchor the bloom on the limb, in the direction of the sun
        const limb = new THREE.Vector2(this.SUN_DIRECTION.x, this.SUN_DIRECTION.y).normalize();
        const reach = this.EARTH_RADIUS * 0.94;
        const anchor = new THREE.Vector3(limb.x * reach, limb.y * reach, 0.8);

        // Shader-based glow quads: perfectly smooth gradients, no banding
        const blooms = [
            { scale: 2.6, intensity: 0.85, color: [0.86, 0.94, 1.0], core: 10.0, halo: 4.5, order: 5 },
            { scale: 7.0, intensity: 0.42, color: [0.16, 0.42, 1.0], core: 3.0, halo: 2.5, order: 6 }
        ];

        blooms.forEach((config) => {
            const geometry = new THREE.PlaneGeometry(1, 1);
            const material = new THREE.ShaderMaterial({
                uniforms: {
                    color: { value: new THREE.Color(config.color[0], config.color[1], config.color[2]) },
                    intensity: { value: config.intensity },
                    coreSharpness: { value: config.core },
                    haloPower: { value: config.halo }
                },
                vertexShader: BLOOM_VERTEX_SHADER,
                fragmentShader: BLOOM_FRAGMENT_SHADER,
                blending: THREE.AdditiveBlending,
                transparent: true,
                depthWrite: false,
                depthTest: false
            });

            const quad = new THREE.Mesh(geometry, material);
            quad.position.copy(anchor);
            quad.scale.set(config.scale, config.scale, 1);
            quad.renderOrder = config.order;
            quad.userData.baseIntensity = config.intensity;
            this.scene.add(quad);
            this.bloomSprites.push(quad);
        });
    }

    createStars() {
        const count = 3600;
        const positions = new Float32Array(count * 3);
        const colors = new Float32Array(count * 3);
        const sizes = new Float32Array(count);
        const phases = new Float32Array(count);

        const palette = [
            new THREE.Color(0xffffff),
            new THREE.Color(0xcfe2ff),
            new THREE.Color(0x9dc2ff),
            new THREE.Color(0xfff0d2),
            new THREE.Color(0x7fb0ff)
        ];

        for (let i = 0; i < count; i++) {
            // Random direction on a sphere, at varying distances
            const u = Math.random() * 2 - 1;
            const theta = Math.random() * Math.PI * 2;
            const s = Math.sqrt(1 - u * u);
            const radius = 42 + Math.random() * 45;

            positions[i * 3] = Math.cos(theta) * s * radius;
            positions[i * 3 + 1] = u * radius;
            positions[i * 3 + 2] = Math.sin(theta) * s * radius;

            // Most stars are faint, a few are bright
            const color = palette[Math.floor(Math.random() * palette.length)];
            const brightness = 0.42 + Math.pow(Math.random(), 1.9) * 0.58;
            colors[i * 3] = color.r * brightness;
            colors[i * 3 + 1] = color.g * brightness;
            colors[i * 3 + 2] = color.b * brightness;

            sizes[i] = 1.5 + Math.pow(Math.random(), 6) * 4.6;
            phases[i] = Math.random();
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
        geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
        geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

        const material = new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) }
            },
            vertexShader: STAR_VERTEX_SHADER,
            fragmentShader: STAR_FRAGMENT_SHADER,
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false
        });

        this.stars = new THREE.Points(geometry, material);
        this.stars.renderOrder = -1;
        this.scene.add(this.stars);
    }

    /* ------------------------ Event dots (V2) ------------------------- */

    /**
     * Registers the dots computed by the Statistics module.
     * layerData = { births: { positions, sizes, phases, tints }, deaths: {...} }
     * positions are Vector3 (or [x,y,z]) in globe-local space.
     */
    setEventData(layerData) {
        this.pendingEventData = layerData || null;
        if (this.globe) this.createEventPointLayers();
    }

    createEventPointLayers() {
        this.clearEventPointLayers();
        const data = this.pendingEventData;
        if (!data || !this.globe) return;

        const palettes = {
            births: [new THREE.Color(0x2f8fff), new THREE.Color(0x8fd6ff)],
            deaths: [new THREE.Color(0xff7a1a), new THREE.Color(0xffc15a)]
        };

        Object.keys(palettes).forEach((name, index) => {
            const layer = data[name];
            if (!layer || !layer.positions || layer.sizes.length === 0) return;
            const points = this.buildPointLayer(layer, palettes[name]);
            points.renderOrder = 1.45 + index * 0.01;
            this.globe.add(points);
            this.pointLayers[name] = points;
        });
    }

    buildPointLayer(layer, palette) {
        const count = layer.sizes.length;
        const positions = layer.positions instanceof Float32Array
            ? layer.positions
            : new Float32Array(layer.positions);
        const colors = new Float32Array(count * 3);
        const color = new THREE.Color();

        for (let i = 0; i < count; i++) {
            color.copy(palette[0]).lerp(palette[1], layer.tints ? layer.tints[i] : 0);
            colors[i * 3] = color.r;
            colors[i * 3 + 1] = color.g;
            colors[i * 3 + 2] = color.b;
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
        geometry.setAttribute('aSize', new THREE.BufferAttribute(layer.sizes, 1));
        geometry.setAttribute('aPhase', new THREE.BufferAttribute(layer.phases, 1));

        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const material = new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: this.elapsed },
                uPixelRatio: { value: pixelRatio },
                uScale: { value: this.POINT_SCALE },
                uOpacity: { value: 1 }
            },
            vertexShader: EVENT_VERTEX_SHADER,
            fragmentShader: EVENT_FRAGMENT_SHADER,
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
            depthTest: true
        });

        const points = new THREE.Points(geometry, material);
        points.frustumCulled = false;
        return points;
    }

    clearEventPointLayers() {
        Object.keys(this.pointLayers).forEach((name) => {
            const points = this.pointLayers[name];
            if (points.parent) points.parent.remove(points);
            points.geometry.dispose();
            points.material.dispose();
        });
        this.pointLayers = {};
    }

    togglePointLayer(name, visible) {
        const points = this.pointLayers[name];
        if (points) points.visible = Boolean(visible);
    }

    /* ---------------------- Highlight + focusing ---------------------- */

    /** Builds a geographic (lat, lon) -> 3D vector on the globe. */
    latLonToVector3(lat, lon, radius) {
        const phi = THREE.MathUtils.degToRad(lat);
        const lambda = THREE.MathUtils.degToRad(lon);
        return new THREE.Vector3(
            radius * Math.cos(phi) * Math.cos(lambda),
            radius * Math.sin(phi),
            -radius * Math.cos(phi) * Math.sin(lambda)
        );
    }

    /** Turns a 3D point of the globe into { lat, lon } in degrees. */
    vector3ToLatLon(vector) {
        const v = this.globe ? this.globe.worldToLocal(vector.clone()) : vector.clone();
        const r = v.length() || 1;
        return {
            lat: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(v.y / r, -1, 1))),
            lon: THREE.MathUtils.radToDeg(Math.atan2(-v.z, v.x))
        };
    }

    /** Outlines a Natural Earth country feature on the globe. */
    highlightFeature(feature) {
        this.clearHighlight();
        if (!feature) return;
        if (!this.globe) {
            this.pendingHighlight = feature;
            return;
        }
        const geometry = feature.geometry;
        const polygons = geometry.type === 'Polygon' ? [geometry.coordinates]
            : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
        const radius = this.EARTH_RADIUS * this.POINT_RADIUS + 0.004;
        const material = new THREE.LineBasicMaterial({
            color: 0xa8e8ff,
            transparent: true,
            opacity: 0.95,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });

        const group = new THREE.Group();
        polygons.forEach((rings) => {
            rings.forEach((ring) => {
                if (!ring || ring.length < 2) return;
                const points = ring.map((coord) => this.latLonToVector3(coord[1], coord[0], radius));
                const lineGeometry = new THREE.BufferGeometry().setFromPoints(points);
                const line = new THREE.Line(lineGeometry, material);
                line.renderOrder = 1.42;
                group.add(line);
            });
        });
        group.userData.material = material;
        this.globe.add(group);
        this.highlightGroup = group;
    }

    clearHighlight() {
        this.pendingHighlight = null;
        const group = this.highlightGroup;
        if (!group) return;
        if (group.parent) group.parent.remove(group);
        group.traverse((child) => {
            if (child.geometry) child.geometry.dispose();
        });
        if (group.userData.material) group.userData.material.dispose();
        this.highlightGroup = null;
    }

    /** Smoothly rotates the globe so that (lat, lon) faces the camera. */
    focusOn(lat, lon) {
        if (!this.globe) return;
        const p = this.latLonToVector3(lat, lon, 1);
        const rho = Math.hypot(p.x, p.z) || 1e-6;
        const targetX = THREE.MathUtils.clamp(Math.atan2(p.y, rho), -1.2, 1.2);
        let targetY = Math.atan2(-p.x, p.z);

        // Shortest angular path from the current rotation
        const currentY = this.globe.rotation.y;
        const twoPi = Math.PI * 2;
        targetY = currentY + ((((targetY - currentY) % twoPi) + twoPi + Math.PI) % twoPi) - Math.PI;

        // Small pitch so the country sits slightly above the centre (and panels stay clear)
        this.focus = {
            fromX: this.globe.rotation.x,
            fromY: currentY,
            toX: targetX,
            toY: targetY,
            start: performance.now(),
            duration: 1100
        };
        this.autoRotate = false;
        clearTimeout(this.resumeRotationTimer);
        this.resumeRotationTimer = setTimeout(() => {
            if (!this.isDragging) this.autoRotate = true;
        }, 9000);
    }

    /* ----------------------------- Picking ---------------------------- */

    handleClick(clientX, clientY) {
        if (!this.earth) return;
        const rect = this.container.getBoundingClientRect();
        if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return;

        const ndc = new THREE.Vector2(
            ((clientX - rect.left) / rect.width) * 2 - 1,
            -((clientY - rect.top) / rect.height) * 2 + 1
        );
        this.raycaster.setFromCamera(ndc, this.camera);
        const hits = this.raycaster.intersectObject(this.earth, false);

        if (hits.length > 0) {
            const { lat, lon } = this.vector3ToLatLon(hits[0].point);
            if (typeof this.onCountryPick === 'function') this.onCountryPick({ lat, lon });
        } else if (typeof this.onCountryMiss === 'function') {
            this.onCountryMiss();
        }
    }

    /* ---------------------------- Controls ---------------------------- */

    addEventListeners() {
        // Mouse events for rotation
        this.container.addEventListener('mousedown', (e) => this.onMouseDown(e));
        window.addEventListener('mousemove', (e) => this.onMouseMove(e));
        window.addEventListener('mouseup', (e) => this.onMouseUp(e));
        this.container.addEventListener('mouseleave', () => this.onMouseUp());

        // Touch events for mobile
        this.container.addEventListener('touchstart', (e) => this.onTouchStart(e), { passive: true });
        this.container.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false });
        this.container.addEventListener('touchend', (e) => this.onTouchEnd(e));

        // Window resize
        window.addEventListener('resize', () => this.onWindowResize());

        // Mouse wheel for zoom
        this.container.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    }

    rotateGlobe(deltaX, deltaY) {
        if (!this.globe) return;
        this.globe.rotation.y += deltaX * 0.005;
        this.globe.rotation.x = Math.max(
            -1.2,
            Math.min(1.2, this.globe.rotation.x + deltaY * 0.005)
        );
    }

    onMouseDown(e) {
        if (e.button !== undefined && e.button !== 0) return;
        // Browsers may emulate mouse events after a tap: ignore those
        if (performance.now() - this.lastTouchTime < 800) return;

        this.focus = null;
        this.isDragging = true;
        this.autoRotate = false;
        clearTimeout(this.resumeRotationTimer);
        this.previousMousePosition = { x: e.clientX, y: e.clientY };
        this.pointerDown = { x: e.clientX, y: e.clientY, time: performance.now(), type: 'mouse' };
    }

    onMouseMove(e) {
        if (!this.isDragging) return;

        const deltaX = e.clientX - this.previousMousePosition.x;
        const deltaY = e.clientY - this.previousMousePosition.y;
        this.rotateGlobe(deltaX, deltaY);

        this.previousMousePosition = { x: e.clientX, y: e.clientY };
    }

    onMouseUp(e) {
        if (!this.isDragging) return;
        this.isDragging = false;

        const down = this.pointerDown;
        this.pointerDown = null;

        // A short, motionless press is a click on the globe, not a drag
        if (down && down.type === 'mouse' && e && typeof e.clientX === 'number') {
            const distance = Math.hypot(e.clientX - down.x, e.clientY - down.y);
            if (distance < 5 && performance.now() - down.time < 500) {
                this.handleClick(e.clientX, e.clientY);
            }
        }

        // Resume auto-rotation after a short pause
        clearTimeout(this.resumeRotationTimer);
        this.resumeRotationTimer = setTimeout(() => {
            if (!this.isDragging) {
                this.autoRotate = true;
            }
        }, 2500);
    }

    onTouchStart(e) {
        this.lastTouchTime = performance.now();
        if (e.touches.length === 1) {
            this.focus = null;
            this.isDragging = true;
            this.autoRotate = false;
            clearTimeout(this.resumeRotationTimer);
            this.previousMousePosition = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY
            };
            this.pointerDown = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
                time: performance.now(),
                type: 'touch'
            };
        }
    }

    onTouchMove(e) {
        this.lastTouchTime = performance.now();
        if (!this.isDragging || e.touches.length !== 1) return;
        e.preventDefault();

        const deltaX = e.touches[0].clientX - this.previousMousePosition.x;
        const deltaY = e.touches[0].clientY - this.previousMousePosition.y;
        this.rotateGlobe(deltaX, deltaY);

        this.previousMousePosition = {
            x: e.touches[0].clientX,
            y: e.touches[0].clientY
        };
    }

    onTouchEnd(e) {
        this.lastTouchTime = performance.now();
        const down = this.pointerDown;
        const touch = e.changedTouches && e.changedTouches[0];
        const wasTap = Boolean(
            down && down.type === 'touch' && touch &&
            Math.hypot(touch.clientX - down.x, touch.clientY - down.y) < 9 &&
            performance.now() - down.time < 600
        );
        this.isDragging = false;
        this.pointerDown = null;
        if (wasTap) this.handleClick(touch.clientX, touch.clientY);

        if (!e.touches || e.touches.length === 0) {
            clearTimeout(this.resumeRotationTimer);
            this.resumeRotationTimer = setTimeout(() => {
                if (!this.isDragging) this.autoRotate = true;
            }, 2500);
        }
    }

    onWheel(e) {
        e.preventDefault();
        const delta = e.deltaY * 0.01;
        this.targetZoom = Math.max(
            this.minZoom,
            Math.min(this.maxZoom, this.targetZoom + delta)
        );
    }

    onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        if (this.stars) {
            this.stars.material.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio, 2);
        }
        Object.keys(this.pointLayers).forEach((name) => {
            this.pointLayers[name].material.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 2);
        });
    }

    zoomIn() {
        this.targetZoom = Math.max(this.minZoom, this.targetZoom - 0.6);
    }

    zoomOut() {
        this.targetZoom = Math.min(this.maxZoom, this.targetZoom + 0.6);
    }

    resetView() {
        this.targetZoom = this.defaultZoom;
        this.focus = null;
        if (this.globe) {
            this.globe.rotation.x = 0;
            this.globe.rotation.y = 0;
        }
        this.autoRotate = true;
    }

    /* ---------------------------- Animation --------------------------- */

    animate() {
        requestAnimationFrame(() => this.animate());

        const delta = Math.min(this.clock.getDelta(), 0.05);
        this.elapsed += delta;

        // Auto-rotation
        if (this.autoRotate && !this.isDragging && !this.focus && this.globe) {
            this.globe.rotation.y += this.rotationSpeed * delta;
        }

        // Smooth rotation towards a selected country
        if (this.focus && this.globe) {
            const t = Math.min(1, (performance.now() - this.focus.start) / this.focus.duration);
            const k = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
            this.globe.rotation.x = this.focus.fromX + (this.focus.toX - this.focus.fromX) * k;
            this.globe.rotation.y = this.focus.fromY + (this.focus.toY - this.focus.fromY) * k;
            if (t >= 1) this.focus = null;
        }

        // Event dots: twinkle animation
        Object.keys(this.pointLayers).forEach((name) => {
            this.pointLayers[name].material.uniforms.uTime.value = this.elapsed;
        });

        // Subtle cloud drift for parallax
        if (this.clouds) {
            this.clouds.rotation.y += 0.004 * delta;
        }

        // Smooth zoom
        const smoothing = 1 - Math.exp(-6 * delta);
        this.currentZoom += (this.targetZoom - this.currentZoom) * smoothing;
        this.camera.position.z = this.currentZoom;

        // Star field: twinkle + very slow rotation
        if (this.stars) {
            this.stars.material.uniforms.uTime.value = this.elapsed;
            this.stars.rotation.y += 0.0025 * delta;
        }

        // Gentle breathing of the sun bloom
        this.bloomSprites.forEach((quad, index) => {
            const base = quad.userData.baseIntensity;
            quad.material.uniforms.intensity.value =
                base * (0.94 + 0.06 * Math.sin(this.elapsed * 0.8 + index));
        });

        this.renderer.render(this.scene, this.camera);
    }
}
