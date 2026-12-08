import { BufferSource, EncodedPacketSink, Input, MP4 } from "mediabunny";

/** 编码媒体包。 */
export interface DemuxedPacket {
	data: Uint8Array;
	timestamp: number;
	duration: number;
	key: boolean;
}

/** 分片解封装结果。 */
export interface DemuxedSegment {
	decoderConfig: VideoDecoderConfig | AudioDecoderConfig | null;
	packets: DemuxedPacket[];
	firstTimestamp: number;
	lastTimestamp: number;
}

/**
 * 拼接两个 ArrayBuffer。
 * @param first - 第一块数据。
 * @param second - 第二块数据。
 * @returns 拼接后的数据。
 */
function concat(first: ArrayBuffer, second: ArrayBuffer) {
	const output = new Uint8Array(first.byteLength + second.byteLength);
	output.set(new Uint8Array(first), 0);
	output.set(new Uint8Array(second), first.byteLength);
	return output.buffer;
}

/**
 * 使用 Mediabunny 解封装一个单分片 fMP4。
 * @param init - 仅含 ftyp 与 moov 的初始化数据。
 * @param segment - 媒体分片数据。
 * @param kind - 媒体类型。
 * @returns 解码配置与按解码顺序排列的包。
 */
export async function demuxSegment(init: ArrayBuffer, segment: ArrayBuffer, kind: "video" | "audio"): Promise<DemuxedSegment> {
	const input = new Input({ formats: [MP4], source: new BufferSource(concat(init, segment)) });
	try {
		const track = kind === "video" ? await input.getPrimaryVideoTrack() : await input.getPrimaryAudioTrack();
		if (!track) throw new Error(`No ${kind} track in fMP4 segment`);
		const decoderConfig = await track.getDecoderConfig();
		const sink = new EncodedPacketSink(track);
		const packets: DemuxedPacket[] = [];
		for await (const packet of sink.packets()) {
			const data = new Uint8Array(packet.data.byteLength);
			data.set(packet.data);
			packets.push({
				data,
				timestamp: packet.timestamp,
				duration: packet.duration,
				key: packet.type === "key",
			});
		}
		const firstTimestamp = packets[0]?.timestamp ?? 0;
		const lastPacket = packets.at(-1);
		return {
			decoderConfig,
			packets,
			firstTimestamp,
			lastTimestamp: lastPacket ? lastPacket.timestamp + lastPacket.duration : firstTimestamp,
		};
	} finally {
		input.dispose();
	}
}
