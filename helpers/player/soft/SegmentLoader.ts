/** HTTP 请求失败错误，保留状态码供上层刷新签名链接。 */
export class PlaybackHttpError extends Error {
	readonly status: number;
	readonly url: string;

	/**
	 * 创建 HTTP 请求失败错误。
	 * @param status - HTTP 状态码。
	 * @param url - 请求地址。
	 */
	constructor(status: number, url: string) {
		super(`HTTP ${status}: ${url}`);
		this.name = "PlaybackHttpError";
		this.status = status;
		this.url = url;
	}
}

/** 字节范围。 */
export interface ByteRange {
	start: number;
	end: number;
}

/** 网络吞吐采样。 */
interface ThroughputSample {
	bytes: number;
	milliseconds: number;
	bandwidth: number;
	time: number;
}

/**
 * 读取顶层 MP4 box 列表。
 * @param bytes - 文件字节。
 * @returns box 类型与起止位置。
 */
function readTopLevelBoxes(bytes: Uint8Array) {
	const boxes: { type: string; start: number; end: number }[] = [];
	let offset = 0;
	while (offset + 8 <= bytes.byteLength) {
		const view = new DataView(bytes.buffer, bytes.byteOffset + offset);
		let size = view.getUint32(0);
		const type = String.fromCodePoint(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
		let headerSize = 8;
		if (size === 1) {
			size = Number(view.getBigUint64(8));
			headerSize = 16;
		} else if (size === 0) size = bytes.byteLength - offset;
		if (size < headerSize || offset + size > bytes.byteLength) break;
		boxes.push({ type, start: offset, end: offset + size });
		offset += size;
	}
	return boxes;
}

/**
 * 从初始化范围中移除 sidx，仅保留 ftyp 与 moov，使拼接后的临时文件不包含失效偏移。
 * @param buffer - 初始化范围字节。
 * @returns 移除 sidx 后的初始化数据。
 */
function stripSidx(buffer: ArrayBuffer): ArrayBuffer {
	const bytes = new Uint8Array(buffer);
	const boxes = readTopLevelBoxes(bytes).filter(box => box.type === "ftyp" || box.type === "moov");
	const length = boxes.reduce((sum, box) => sum + box.end - box.start, 0);
	if (!length) return buffer.slice(0);
	const output = new Uint8Array(length);
	let offset = 0;
	for (const box of boxes) {
		output.set(bytes.subarray(box.start, box.end), offset);
		offset += box.end - box.start;
	}
	return output.buffer;
}

/** DASH 分片 Range 请求与吞吐量统计。 */
export class SegmentLoader {
	private readonly initCache = new Map<string, Promise<ArrayBuffer>>();
	private readonly samples: ThroughputSample[] = [];

	/**
	 * 获取最近吞吐量的指数加权平均值。
	 * @param halfLife - 半衰期（毫秒）。
	 * @returns 估计带宽（比特每秒）。
	 */
	getEstimatedBandwidth(halfLife = 5000): number {
		if (this.samples.length === 0) return 0;
		const now = performance.now();
		let weighted = 0;
		let weightSum = 0;
		for (const sample of this.samples.slice(-12)) {
			const weight = Math.exp(Math.LN2 * (sample.time - now) / halfLife);
			weighted += sample.bandwidth * weight;
			weightSum += weight;
		}
		return weightSum ? weighted / weightSum : 0;
	}

	/**
	 * 发起有界 Range 请求。
	 * @param url - 请求地址。
	 * @param range - 字节范围，结束位置包含在内。
	 * @param signal - 中止信号。
	 * @param recordThroughput - 是否记录吞吐量采样？
	 * @returns 响应字节。
	 */
	async fetchRange(url: string, range: ByteRange, signal?: AbortSignal, recordThroughput = true): Promise<ArrayBuffer> {
		const start = performance.now();
		const response = await fetch(url, {
			headers: { Range: `bytes=${range.start}-${range.end}` },
			signal,
		});
		if (!response.ok) throw new PlaybackHttpError(response.status, url);
		const buffer = await response.arrayBuffer();
		const end = performance.now();
		const milliseconds = Math.max(1, end - start);
		if (recordThroughput) {
			this.samples.push({
				bytes: buffer.byteLength,
				milliseconds,
				bandwidth: buffer.byteLength * 8 * 1000 / milliseconds,
				time: end,
			});
			if (this.samples.length > 64) this.samples.shift();
		}
		return buffer;
	}

	/**
	 * 获取并缓存移除 sidx 后的初始化数据。
	 * @param url - 分片文件地址。
	 * @param range - 初始化字节范围。
	 * @returns 初始化数据。
	 */
	fetchInit(url: string, range: ByteRange): Promise<ArrayBuffer> {
		const key = `${url}#${range.start}-${range.end}`;
		let cached = this.initCache.get(key);
		if (!cached) {
			cached = this.fetchRange(url, range, undefined, false).then(stripSidx).catch(error => {
				if (this.initCache.get(key) === cached) this.initCache.delete(key);
				throw error;
			});
			this.initCache.set(key, cached);
		}
		return cached;
	}

	/**
	 * 清空初始化缓存，供加载新清单或刷新签名链接使用。
	 */
	clearInitCache() {
		this.initCache.clear();
	}
}
