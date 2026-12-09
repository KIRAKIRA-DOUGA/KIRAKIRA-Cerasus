/** dav1d WebAssembly 模块导出函数。 */
interface Dav1dWasmModule {
	wasmMemory: WebAssembly.Memory;
	_kk_dav1d_open(threads: number, maxFrameDelay: number): number;
	_kk_dav1d_send(context: number, data: number, size: number, ptsUs: number): number;
	_kk_dav1d_get_picture(context: number, output: number): number;
	_kk_dav1d_release_picture(picture: number): void;
	_kk_dav1d_flush(context: number): void;
	_kk_dav1d_close(context: number): void;
	_kk_dav1d_version(): number;
	_kk_picture_struct_size(): number;
	_malloc(size: number): number;
	_free(pointer: number): void;
}

/** dav1d 解码图片元数据。 */
export interface Dav1dPictureInfo {
	pointer: number;
	ptsUs: number;
	width: number;
	height: number;
	bpc: number;
	layout: number;
	colorPrimaries: number;
	transfer: number;
	matrix: number;
	fullRange: number;
	y: number;
	u: number;
	v: number;
	strideY: number;
	strideUv: number;
}

/** dav1d 在 Emscripten 中以负 errno 返回 EAGAIN；Emscripten 的 EAGAIN 为 6。 */
const DAV1D_ERR_EAGAIN = -6;

/** 必须与 scripts/dav1d/build.sh 的 DAV1D_VERSION 以及 public/dav1d/<version>/ 目录保持一致。 */
export const DAV1D_VERSION = "1.5.5";

/**
 * 结果是否为 EAGAIN。
 * @param result - C API 返回值。
 * @returns 是否需要稍后重试？
 */
export function isDav1dEagain(result: number) {
	return result === DAV1D_ERR_EAGAIN;
}

/** dav1d WebAssembly 解码器封装。 */
export class Dav1dDecoder {
	private module!: Dav1dWasmModule;
	private context = 0;
	private structSize = 0;
	private structPool: number[] = [];
	private inputPointer = 0;
	private inputCapacity = 0;
	private versionValue = "";
	readonly threads: number;
	readonly mt: boolean;

	private constructor(threads: number, mt: boolean) {
		this.threads = threads;
		this.mt = mt;
	}

	/** dav1d 版本。 */
	get version() {
		return this.versionValue;
	}

	/**
	 * 创建 dav1d 解码器，跨源隔离可用时优先尝试多线程版本，初始化失败则回退到单线程版本。
	 * @returns 解码器实例。
	 * @throws {Error} dav1d 上下文创建失败。
	 */
	static async create() {
		const canUseMt = globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined" && typeof Worker === "function";
		if (canUseMt)
			try {
				return await Dav1dDecoder.open(true);
			} catch (error) {
				console.warn("Failed to initialize multi-threaded dav1d, falling back to single-threaded:", error);
			}
		return Dav1dDecoder.open(false);
	}

	/**
	 * 加载指定线程模式的 dav1d WebAssembly 模块并打开解码上下文。
	 * @param mt - 是否使用多线程版本？
	 * @returns 解码器实例。
	 * @throws {Error} 模块加载或 dav1d 上下文创建失败。
	 */
	private static async open(mt: boolean) {
		const threads = mt ? Math.min(navigator.hardwareConcurrency || 1, 8) : 1;
		const decoder = new Dav1dDecoder(threads, mt);
		const fileName = mt ? "dav1d-mt" : "dav1d";
		const path = `${globalThis.location.origin}/dav1d/${DAV1D_VERSION}/${fileName}.js`;
		const { default: createModule } = await import(/* @vite-ignore */ path) as { default: () => Promise<Dav1dWasmModule> };
		decoder.module = await createModule();
		decoder.structSize = decoder.module._kk_picture_struct_size();
		decoder.context = decoder.module._kk_dav1d_open(threads, 0);
		if (!decoder.context) throw new Error("kk_dav1d_open failed");
		decoder.versionValue = decoder.readCString(decoder.module._kk_dav1d_version());
		return decoder;
	}

	/**
	 * 读取当前 wasm 内存视图。内存增长后必须重新创建，不能缓存。
	 * @returns 内存视图。
	 */
	private memory() {
		return new DataView(this.module.wasmMemory.buffer);
	}

	/**
	 * 读取当前 wasm 字节数组。内存增长后必须重新创建，不能缓存。
	 * @returns 内存字节数组。
	 */
	heap() {
		return new Uint8Array(this.module.wasmMemory.buffer);
	}

	/**
	 * 读取以 NUL 结尾的字符串。
	 * @param pointer - 字符串指针。
	 * @returns 字符串。
	 */
	private readCString(pointer: number) {
		const bytes = this.heap();
		let result = "";
		for (let index = pointer; bytes[index]; index++) result += String.fromCodePoint(bytes[index]);
		return result;
	}

	/**
	 * 取出一个可复用的 KKPicture 结构体内存。
	 * @returns 结构体指针。
	 */
	private allocatePictureStruct() {
		return this.structPool.pop() ?? this.module._malloc(this.structSize);
	}

	/**
	 * 确保输入缓冲区容量足够。
	 * @param size - 需要的字节数。
	 */
	private ensureInput(size: number) {
		if (size <= this.inputCapacity) return;
		if (this.inputPointer) this.module._free(this.inputPointer);
		this.inputCapacity = Math.max(size, this.inputCapacity * 2, 1024 * 1024);
		this.inputPointer = this.module._malloc(this.inputCapacity);
	}

	/**
	 * 送入一个编码包。EAGAIN 表示包已被包装层接收但排队等待，调用者不应重送该包。
	 * @param data - Annex-B 以外的 AV1 OBU 编码包。
	 * @param ptsUs - 显示时间戳（微秒）。
	 * @returns C API 返回值。
	 */
	send(data: Uint8Array, ptsUs: number) {
		this.ensureInput(data.byteLength);
		this.heap().set(data, this.inputPointer);
		return this.module._kk_dav1d_send(this.context, this.inputPointer, data.byteLength, ptsUs);
	}

	/**
	 * 尝试取出一帧解码图片。
	 * @returns 图片，暂无可取图片时返回 undefined。
	 * @throws {Error} dav1d 取图失败。
	 */
	getPicture(): Dav1dPictureInfo | undefined {
		const pointer = this.allocatePictureStruct();
		const result = this.module._kk_dav1d_get_picture(this.context, pointer);
		if (isDav1dEagain(result)) {
			this.structPool.push(pointer);
			return undefined;
		}
		if (result < 0) {
			this.structPool.push(pointer);
			throw new Error(`kk_dav1d_get_picture failed: ${result}`);
		}
		const view = this.memory();
		return {
			pointer,
			ptsUs: view.getFloat64(pointer, true),
			width: view.getInt32(pointer + 8, true),
			height: view.getInt32(pointer + 12, true),
			bpc: view.getInt32(pointer + 16, true),
			layout: view.getInt32(pointer + 20, true),
			colorPrimaries: view.getInt32(pointer + 24, true),
			transfer: view.getInt32(pointer + 28, true),
			matrix: view.getInt32(pointer + 32, true),
			fullRange: view.getInt32(pointer + 36, true),
			y: view.getUint32(pointer + 40, true),
			u: view.getUint32(pointer + 44, true),
			v: view.getUint32(pointer + 48, true),
			strideY: view.getInt32(pointer + 52, true),
			strideUv: view.getInt32(pointer + 56, true),
		};
	}

	/**
	 * 释放已显示或丢弃的图片，结构体内存会进入复用池。
	 * @param picture - 图片。
	 */
	releasePicture(picture: Dav1dPictureInfo) {
		this.module._kk_dav1d_release_picture(picture.pointer);
		this.structPool.push(picture.pointer);
	}

	/**
	 * 关闭并重新打开 dav1d 解码上下文，但保留同一个 wasm 模块与内存，使已排队图片仍然有效。
	 * @throws {Error} 重新打开解码器失败时抛出异常。
	 */
	reopen() {
		if (this.context) this.module._kk_dav1d_close(this.context);
		this.context = this.module._kk_dav1d_open(this.threads, 0);
		if (!this.context) throw new Error("kk_dav1d_open failed");
	}

	/**
	 * 清空解码器内部状态。
	 */
	flush() {
		this.module._kk_dav1d_flush(this.context);
	}

	/**
	 * 关闭解码器并释放包装层内存。
	 */
	close() {
		if (this.context) this.module._kk_dav1d_close(this.context);
		if (this.inputPointer) this.module._free(this.inputPointer);
		for (const pointer of this.structPool) this.module._free(pointer);
		this.context = 0;
		this.inputPointer = 0;
		this.structPool.length = 0;
	}
}
