import type { Dav1dPictureInfo } from "./dav1d";

const VERTEX_SHADER = `#version 300 es
in vec2 position;
out vec2 uv;
void main() {
	uv = position * 0.5 + 0.5;
	gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D textureY;
uniform highp usampler2D textureU;
uniform highp usampler2D textureV;
uniform vec2 textureSize;
uniform float levels;
uniform float fullRange;
uniform vec3 coefficients;
in vec2 uv;
out vec4 outputColor;
void main() {
	ivec2 position = ivec2(vec2(uv.x, 1.0 - uv.y) * textureSize);
	position = clamp(position, ivec2(0), ivec2(textureSize) - 1);
	float yRaw = float(texelFetch(textureY, position, 0).r);
	float uRaw = float(texelFetch(textureU, position / 2, 0).r);
	float vRaw = float(texelFetch(textureV, position / 2, 0).r);
	float bitScale = levels / 256.0;
	float yOffset = fullRange > 0.5 ? 0.0 : 16.0 * bitScale;
	float chromaOffset = 128.0 * bitScale;
	float yScale = fullRange > 0.5 ? levels - 1.0 : 219.0 * bitScale;
	float chromaScale = fullRange > 0.5 ? levels - 1.0 : 224.0 * bitScale;
	float y = clamp((yRaw - yOffset) / yScale, 0.0, 1.0);
	float u = clamp((uRaw - chromaOffset) / chromaScale, -0.5, 0.5);
	float v = clamp((vRaw - chromaOffset) / chromaScale, -0.5, 0.5);
	float kr = coefficients.x;
	float kb = coefficients.y;
	float kg = coefficients.z;
	float red = y + 2.0 * (1.0 - kr) * v;
	float blue = y + 2.0 * (1.0 - kb) * u;
	float green = (y - kr * red - kb * blue) / kg;
	outputColor = vec4(clamp(vec3(red, green, blue), 0.0, 1.0), 1.0);
}`;

/** WebGL2 YUV 整数纹理渲染器。 */
export class WebGL2Renderer {
	private gl: WebGL2RenderingContext;
	private program: WebGLProgram;
	private textures: WebGLTexture[] = [];
	private textureWidth = 0;
	private textureHeight = 0;
	private textureBpc = 0;
	private useIntegerCopyFallback = false;
	private fallbackPlanes = new Map<string, Uint8Array | Uint16Array>();
	private readonly uniforms: Record<"textureY" | "textureU" | "textureV" | "textureSize" | "levels" | "fullRange" | "coefficients", WebGLUniformLocation | null>;

	/**
	 * 创建渲染器。
	 * @param canvas - 离屏画布。
	 * @throws {Error} WebGL2 不可用或资源创建失败。
	 */
	constructor(private canvas: OffscreenCanvas) {
		const gl = canvas.getContext("webgl2", { alpha: false, desynchronized: true, preserveDrawingBuffer: false });
		if (!gl) throw new Error("WebGL2 is not available");
		this.gl = gl;
		this.program = this.createProgram();
		this.uniforms = {
			textureY: gl.getUniformLocation(this.program, "textureY"),
			textureU: gl.getUniformLocation(this.program, "textureU"),
			textureV: gl.getUniformLocation(this.program, "textureV"),
			textureSize: gl.getUniformLocation(this.program, "textureSize"),
			levels: gl.getUniformLocation(this.program, "levels"),
			fullRange: gl.getUniformLocation(this.program, "fullRange"),
			coefficients: gl.getUniformLocation(this.program, "coefficients"),
		};
		gl.useProgram(this.program);
		const buffer = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
		const position = gl.getAttribLocation(this.program, "position");
		gl.enableVertexAttribArray(position);
		gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
		for (let index = 0; index < 3; index++) {
			const texture = gl.createTexture();
			if (!texture) throw new Error("Unable to create WebGL texture");
			this.textures.push(texture);
		}
		for (const [index, name] of ["textureY", "textureU", "textureV"].entries()) {
			gl.activeTexture(gl.TEXTURE0 + index);
			gl.bindTexture(gl.TEXTURE_2D, this.textures[index]);
			gl.uniform1i(this.uniforms[name as "textureY" | "textureU" | "textureV"], index);
		}
	}

	/**
	 * 编译着色器。
	 * @param type - 着色器类型。
	 * @param source - 着色器源码。
	 * @returns 着色器。
	 * @throws {Error} 着色器编译失败。
	 */
	private compile(type: number, source: string) {
		const shader = this.gl.createShader(type);
		if (!shader) throw new Error("Unable to create WebGL shader");
		this.gl.shaderSource(shader, source);
		this.gl.compileShader(shader);
		if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) throw new Error(this.gl.getShaderInfoLog(shader) ?? "WebGL shader compile failed");
		return shader;
	}

	/**
	 * 创建着色器程序。
	 * @returns 着色器程序。
	 * @throws {Error} 着色器程序创建或链接失败。
	 */
	private createProgram() {
		const program = this.gl.createProgram();
		if (!program) throw new Error("Unable to create WebGL program");
		this.gl.attachShader(program, this.compile(this.gl.VERTEX_SHADER, VERTEX_SHADER));
		this.gl.attachShader(program, this.compile(this.gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
		this.gl.linkProgram(program);
		if (!this.gl.getProgramParameter(program, this.gl.LINK_STATUS)) throw new Error(this.gl.getProgramInfoLog(program) ?? "WebGL program link failed");
		return program;
	}

	/**
	 * 获取 BT.601、BT.709 或 BT.2020 矩阵的 RGB 系数。
	 * @param matrix - dav1d matrix 值。
	 * @returns Kr、Kb、Kg 系数。
	 */
	private coefficients(matrix: number): [number, number, number] {
		if (matrix === 5 || matrix === 6) return [0.299, 0.114, 0.587];
		if (matrix === 9) return [0.2627, 0.0593, 0.678];
		return [0.2126, 0.0722, 0.7152];
	}

	/**
	 * 按需重新分配纹理。
	 * @param picture - 解码图片。
	 */
	private ensureTextures(picture: Dav1dPictureInfo) {
		if (this.textureWidth === picture.width && this.textureHeight === picture.height && this.textureBpc === picture.bpc) return;
		const gl = this.gl;
		this.textureWidth = picture.width;
		this.textureHeight = picture.height;
		this.textureBpc = picture.bpc;
		this.canvas.width = picture.width;
		this.canvas.height = picture.height;
		gl.viewport(0, 0, picture.width, picture.height);
		const chromaWidth = Math.ceil(picture.width / 2);
		const chromaHeight = Math.ceil(picture.height / 2);
		const internalFormat = picture.bpc > 8 ? gl.R16UI : gl.R8UI;
		const type = picture.bpc > 8 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE;
		for (let index = 0; index < 3; index++) {
			const width = index === 0 ? picture.width : chromaWidth;
			const height = index === 0 ? picture.height : chromaHeight;
			gl.activeTexture(gl.TEXTURE0 + index);
			gl.bindTexture(gl.TEXTURE_2D, this.textures[index]);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, gl.RED_INTEGER, type, null);
		}
	}

	/**
	 * 为指定平面创建内存视图。
	 * @param heap - wasm 内存。
	 * @param picture - 解码图片。
	 * @param plane - 平面序号。
	 * @returns 平面视图。
	 */
	private planeView(heap: Uint8Array, picture: Dav1dPictureInfo, plane: number): Uint8Array | Uint16Array {
		const offset = plane === 0 ? picture.y : plane === 1 ? picture.u : picture.v;
		const stride = plane === 0 ? picture.strideY : picture.strideUv;
		const height = plane === 0 ? picture.height : Math.ceil(picture.height / 2);
		if (picture.bpc > 8) return new Uint16Array(heap.buffer, offset, stride * height / 2);
		return new Uint8Array(heap.buffer, offset, stride * height);
	}

	/**
	 * 获取共享内存上传失败时的非共享复用副本。
	 * @param key - 平面名称。
	 * @param source - 源平面视图。
	 * @returns 非共享副本。
	 */
	private fallbackView<T extends Uint8Array | Uint16Array>(key: string, source: T): T {
		let target = this.fallbackPlanes.get(key) as T | undefined;
		if (!target || target.length < source.length || target.BYTES_PER_ELEMENT !== source.BYTES_PER_ELEMENT) {
			target = new (source.constructor as new (length: number) => T)(source.length);
			this.fallbackPlanes.set(key, target);
		}
		target.set(source);
		return target;
	}

	/**
	 * 上传一个平面。
	 * @param index - 纹理序号。
	 * @param view - 平面视图。
	 * @param width - 平面宽度。
	 * @param height - 平面高度。
	 * @param stridePixels - 行间距（像素）。
	 * @param bpc - 位深。
	 */
	private uploadPlane(index: number, view: Uint8Array | Uint16Array, width: number, height: number, stridePixels: number, bpc: number) {
		const gl = this.gl;
		gl.activeTexture(gl.TEXTURE0 + index);
		gl.bindTexture(gl.TEXTURE_2D, this.textures[index]);
		gl.pixelStorei(gl.UNPACK_ROW_LENGTH, stridePixels);
		try {
			if (this.useIntegerCopyFallback) throw new Error("using fallback");
			gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED_INTEGER, bpc > 8 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE, view);
		} catch {
			this.useIntegerCopyFallback = true;
			const copy = this.fallbackView(`plane${index}`, view);
			gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED_INTEGER, bpc > 8 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE, copy);
		}
		gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
	}

	/**
	 * 渲染 dav1d 解码图片。
	 * @param picture - 解码图片。
	 * @param heap - 当前 wasm 内存视图。
	 * @returns 上传耗时（毫秒）。
	 * @throws {Error} 像素格式不受支持。
	 */
	render(picture: Dav1dPictureInfo, heap: Uint8Array): number {
		if (picture.layout !== 1) throw new Error(`Unsupported dav1d pixel layout: ${picture.layout}`);
		this.ensureTextures(picture);
		const started = performance.now();
		const chromaWidth = Math.ceil(picture.width / 2);
		const chromaHeight = Math.ceil(picture.height / 2);
		const strideY = picture.strideY / (picture.bpc > 8 ? 2 : 1);
		const strideUv = picture.strideUv / (picture.bpc > 8 ? 2 : 1);
		this.uploadPlane(0, this.planeView(heap, picture, 0), picture.width, picture.height, strideY, picture.bpc);
		this.uploadPlane(1, this.planeView(heap, picture, 1), chromaWidth, chromaHeight, strideUv, picture.bpc);
		this.uploadPlane(2, this.planeView(heap, picture, 2), chromaWidth, chromaHeight, strideUv, picture.bpc);
		const gl = this.gl;
		gl.useProgram(this.program);
		gl.uniform2f(this.uniforms.textureSize, picture.width, picture.height);
		gl.uniform1f(this.uniforms.levels, 2 ** picture.bpc);
		gl.uniform1f(this.uniforms.fullRange, picture.fullRange ? 1 : 0);
		const coefficients = this.coefficients(picture.matrix);
		gl.uniform3f(this.uniforms.coefficients, coefficients[0], coefficients[1], coefficients[2]);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		return performance.now() - started;
	}
}
