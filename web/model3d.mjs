// Показ модели клиента прямо в форме: WebGL без библиотек.
//
// Геометрия приезжает с сервера уже разобранной (server/m2.mjs по структурам
// WMVx): вершины в позе привязки, подсетки и по текстуре на каждую. Анимации и
// костей здесь нет — для «что это за модель» они не нужны, а поза привязки как
// раз то, что хранит сам файл.
//
// Прозрачность решается отбрасыванием пикселя (discard), а не смешиванием:
// у шерсти и листвы в клиенте именно такие текстуры, и так они выглядят верно
// без сортировки треугольников.

const VERTEX_SHADER = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute vec2 aUV;
uniform mat4 uModelView;
uniform mat4 uProjection;
varying vec2 vUV;
varying vec3 vNormal;
void main() {
    vUV = aUV;
    vNormal = mat3(uModelView) * aNormal;
    gl_Position = uProjection * uModelView * vec4(aPosition, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D uTexture;
uniform float uHasTexture;
varying vec2 vUV;
varying vec3 vNormal;
void main() {
    vec4 color = uHasTexture > 0.5 ? texture2D(uTexture, vUV) : vec4(0.72, 0.66, 0.55, 1.0);
    if (color.a < 0.12) discard;
    // Свет от камеры плюс подсветка снизу, чтобы модель не была плоским силуэтом
    vec3 normal = normalize(vNormal);
    float light = 0.45 + 0.55 * max(dot(normal, vec3(0.0, 0.35, 0.94)), 0.0);
    gl_FragColor = vec4(color.rgb * light, 1.0);
}
`;

function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "шейдер не собрался");
    return shader;
}

function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2);
    const range = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (near + far) * range, -1, 0, 0, near * far * range * 2, 0];
}

/** Матрица «повернули вокруг цели и отъехали на distance». */
function orbitView(target, distance, yaw, pitch) {
    const cosPitch = Math.cos(pitch);
    const eye = [
        target[0] + distance * cosPitch * Math.sin(yaw),
        target[1] + distance * Math.sin(pitch),
        target[2] + distance * cosPitch * Math.cos(yaw),
    ];
    const forward = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
    const flen = Math.hypot(...forward) || 1;
    const f = forward.map((value) => value / flen);
    const upHint = [0, 1, 0];
    let s = [f[1] * upHint[2] - f[2] * upHint[1], f[2] * upHint[0] - f[0] * upHint[2], f[0] * upHint[1] - f[1] * upHint[0]];
    const slen = Math.hypot(...s) || 1;
    s = s.map((value) => value / slen);
    const u = [s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0]];
    return [
        s[0], u[0], -f[0], 0,
        s[1], u[1], -f[1], 0,
        s[2], u[2], -f[2], 0,
        -(s[0] * eye[0] + s[1] * eye[1] + s[2] * eye[2]),
        -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]),
        f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2],
        1,
    ];
}

/**
 * Рисует модель в canvas и возвращает управление (вращение мышью, колесо — зум).
 * @param {HTMLCanvasElement} canvas
 * @param {object} mesh данные от /api/model-mesh
 * @param {(path: string) => string} textureUrl как получить ссылку на текстуру
 * @returns {{stop: Function}}
 */
export function renderModel(canvas, mesh, textureUrl) {
    const gl = canvas.getContext("webgl", { antialias: true, alpha: true });
    if (!gl) throw new Error("Браузер не дал контекст WebGL");

    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "программа не связалась");
    gl.useProgram(program);

    const buffer = (data, target = gl.ARRAY_BUFFER, Type = Float32Array) => {
        const id = gl.createBuffer();
        gl.bindBuffer(target, id);
        gl.bufferData(target, new Type(data), gl.STATIC_DRAW);
        return id;
    };
    const positions = buffer(mesh.positions);
    const normals = buffer(mesh.normals);
    const uvs = buffer(mesh.uvs);
    // Индексов бывает больше 65535 — тогда нужен расширенный тип
    const wide = mesh.positions.length / 3 > 65535;
    const ext = wide ? gl.getExtension("OES_element_index_uint") : null;
    const indices = buffer(mesh.indices, gl.ELEMENT_ARRAY_BUFFER, wide && ext ? Uint32Array : Uint16Array);

    const attribute = (name, id, size) => {
        const location = gl.getAttribLocation(program, name);
        if (location < 0) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, id);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    };

    // Текстуры: пока картинка не загрузилась, подсетка рисуется ровным цветом.
    const textures = (mesh.textures ?? []).map((path) => {
        if (!path) return null;
        const texture = gl.createTexture();
        const image = new Image();
        image.onload = () => {
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            texture.ready = true;
            draw();
        };
        image.src = textureUrl(path);
        return texture;
    });

    // Камера подгоняется под габарит модели, чтобы она всегда была в кадре.
    const min = mesh.bounds?.min ?? [-1, -1, -1];
    const max = mesh.bounds?.max ?? [1, 1, 1];
    const target = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const radius = Math.max(0.5, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
    const view = { yaw: Math.PI * 0.25, pitch: 0.25, distance: radius * 2.6 };

    const uModelView = gl.getUniformLocation(program, "uModelView");
    const uProjection = gl.getUniformLocation(program, "uProjection");
    const uHasTexture = gl.getUniformLocation(program, "uHasTexture");

    let stopped = false;
    function draw() {
        if (stopped) return;
        const width = canvas.clientWidth || 240;
        const height = canvas.clientHeight || 240;
        const scale = window.devicePixelRatio || 1;
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        gl.useProgram(program);
        attribute("aPosition", positions, 3);
        attribute("aNormal", normals, 3);
        attribute("aUV", uvs, 2);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
        gl.uniformMatrix4fv(uProjection, false, perspective(Math.PI / 4, width / height, radius / 100, radius * 20));
        gl.uniformMatrix4fv(uModelView, false, orbitView(target, view.distance, view.yaw, view.pitch));

        const type = wide && ext ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
        const stride = type === gl.UNSIGNED_INT ? 4 : 2;
        for (const part of mesh.parts ?? []) {
            // Слот «надетая вещь» (тип 2) у показа существа пуст: плащ и броня
            // приходят от предметов. Рисовать его нечем — иначе в воздухе висит
            // бежевое пятно там, где должен быть плащ.
            if (mesh.textureTypes?.[part.texture] === 2 && !(mesh.textures ?? [])[part.texture]) continue;
            const texture = textures[part.texture] ?? null;
            gl.uniform1f(uHasTexture, texture?.ready ? 1 : 0);
            if (texture?.ready) {
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.uniform1i(gl.getUniformLocation(program, "uTexture"), 0);
            }
            gl.drawElements(gl.TRIANGLES, part.count, type, part.start * stride);
        }
    }

    // Вращение мышью, зум колесом.
    let dragging = null;
    const onDown = (event) => {
        dragging = { x: event.clientX, y: event.clientY };
        canvas.setPointerCapture?.(event.pointerId);
    };
    const onMove = (event) => {
        if (!dragging) return;
        view.yaw -= (event.clientX - dragging.x) * 0.01;
        view.pitch = Math.max(-1.4, Math.min(1.4, view.pitch + (event.clientY - dragging.y) * 0.01));
        dragging = { x: event.clientX, y: event.clientY };
        draw();
    };
    const onUp = () => {
        dragging = null;
    };
    const onWheel = (event) => {
        event.preventDefault();
        view.distance = Math.max(radius * 0.6, Math.min(radius * 12, view.distance * (event.deltaY > 0 ? 1.12 : 0.89)));
        draw();
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointerleave", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    draw();
    return {
        stop() {
            stopped = true;
            canvas.removeEventListener("pointerdown", onDown);
            canvas.removeEventListener("pointermove", onMove);
            canvas.removeEventListener("pointerup", onUp);
            canvas.removeEventListener("pointerleave", onUp);
            canvas.removeEventListener("wheel", onWheel);
        },
        redraw: draw,
    };
}
