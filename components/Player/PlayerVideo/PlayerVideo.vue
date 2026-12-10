<docs>
	# YOZORA PLAYER
	视频播放器。
</docs>

<script setup lang="ts">
	import type { PlaybackEngine, PlaybackMedia, PlaybackRange, PlaybackTrack } from "helpers/player";
	import { createPlaybackEngine, getPlaybackErrorReason, isDashPlaybackSource, isRecoverablePlaybackError } from "helpers/player";
	import type { PlaybackErrorReason } from "helpers/player/errors";
	import { continuousBufferedEnd, fromTimeRanges, rangesEqual } from "helpers/player/ranges";
	import { numbers } from "virtual:scss-var:theme/_variables";
	import { basicDanmakuCommentStyle } from "./PlayerVideoDanmakuSender.vue";

	const props = defineProps<{
		/** 视频源。 */
		src: string;
		/** 视频 ID。 */
		videoId: number;
		/** 当前分 P 的稳定 ID。 */
		partId?: string;
		/** 当前分 P 的 R2 素材 ID。 */
		assetId?: string;
		/** 视频标题。 */
		title: string;
		/** 视频封面地址。 */
		thumbnail?: string;
		/** 正在转码中的画质高度列表。 */
		transcodingHeights?: number[];
		/** 分 P 列表。 */
		parts?: VideoPartDto[];
	}>();

	const { t } = useI18n();
	const windowSize = useWindowSize();
	const isMobileWidth = computed(() => windowSize.width.value <= numbers.tabletMaxWidth);

	const playing = defineModel("playing", { default: false });
	const playbackRate = ref(1);
	const preservesPitch = ref(false);
	const continuousRateControl = ref(false);
	const volume = ref(1);
	const muted = ref(false);
	const currentTime = defineModel<number>("currentTime", { default: NaN });
	const duration = ref(NaN);
	const buffered = ref<[number, number][]>([]);
	let lastMediaTime = NaN;
	const ended = ref(false);
	const waiting = ref(true);
	/** 是否正在手动切换画质？切换期间 `playing` 表示用户期望的播放状态，视频元素保持暂停。 */
	const qualitySwitching = ref(false);
	let resumeAfterQualitySwitch = false;
	let qualitySwitchIntervalId: Timeout | undefined;
	let qualitySwitchId = 0;
	const showStats = ref(false);
	const splash = ref(true);
	const showAboutPlayer = ref(false);
	const activeTrack = ref<PlaybackTrack>();
	const autoQuality = ref(true);
	const settings = reactive<PlayerVideoSettings>({
		autoplay: false,
		danmaku: {
			fontSizeScale: 1,
			opacity: 1,
		},
		controller: {
			showStop: false,
			showReplay: false,
			showFrameByFrame: false,
			autoResumePlayAfterSeeking: false,
		},
		filter: {
			hFlip: false,
			vFlip: false,
			rotation: 0,
			mirror: false,
			grayscale: false,
			invert: false,
			sepia: false,
			posterize: false,
			spectrum: false,
			thermal: false,
			emboss: false,
			bump: false,
			edge: false,
			hue: 0,
			saturate: 1,
			contrast: 1,
			brightness: 1,
		},
	});

	const videoFilterStyle = computed(() => {
		const { filter } = settings;
		const style: CSSProperties = {};
		const filters: string[] = [];
		if (filter.hue % 360 !== 0) filters.push(`hue-rotate(${filter.hue}deg)`);
		if (filter.saturate !== 1) filters.push(`saturate(${filter.saturate})`);
		if (filter.contrast !== 1) filters.push(`contrast(${filter.contrast})`);
		if (filter.brightness !== 1) filters.push(`brightness(${filter.brightness})`);
		if (filter.grayscale) filters.push("grayscale(1)");
		if (filter.invert) filters.push("invert(1)");
		if (filter.sepia) filters.push("sepia(1)");
		if (filter.posterize) filters.push('url("#posterize")');
		if (filter.spectrum) filters.push('url("#spectrum")');
		if (filter.thermal) filters.push('url("#thermal")');
		if (filter.emboss) filters.push('url("#emboss")');
		if (filter.bump) filters.push('url("#bump")');
		if (filter.edge) filters.push('url("#edge")');
		if (filters.length > 0) style.filter = filters.join(" ");
		return style;
	});

	const videoFilterClass = computed(() => {
		const { filter } = settings;
		const classNames = [];
		if (filter.hFlip) classNames.push("h-flip");
		if (filter.vFlip) classNames.push("v-flip");
		if (filter.rotation) classNames.push(`rotate-${filter.rotation}`);
		if (filter.mirror) classNames.push(`mirror-${filter.mirror}`);
		return classNames;
	});

	const tracks = ref<PlaybackTrack[]>([]);
	const video = ref<HTMLVideoElement>();
	const softCanvas = ref<HTMLCanvasElement>();
	const softCanvasKey = ref(0);
	const media = shallowRef<PlaybackMedia>();
	const playerVideoMain = ref<HTMLDivElement>();
	const { isFullscreen: isNativeFullscreen, exit: exitFullscreen, enter: enterFullscreen } = useFullscreen();
	const fullscreen = ref(false); // 是否独占整个浏览器画面？
	let enteredNativeFullscreen = false; // 是否是通过全屏 API 进入的全屏？
	const resample = computed({ get: () => !preservesPitch.value, set: value => preservesPitch.value = !value });
	const menu = ref<MenuModel>();
	const showDanmaku = ref(true);
	const hideController = ref(false);
	const hideControllerTimeoutId = ref<Timeout>();
	const hideCursor = ref(false);
	const hideCursorTimeoutId = ref<Timeout>();
	const dblClickCount = ref(0);
	const dblClickTimeoutId = ref<Timeout>();
	const refreshStatsIntervalId = ref<Timeout>();
	/** 当前选中的分 P 序号（从 1 开始）。 */
	const part = defineModel<number>("part", { default: 1 });
	const willSendDanmaku = defineModel<DanmakuComment[]>("sendDanmaku");
	/** 当前分 P 完整的弹幕列表。 */
	const willInsertDanmaku = defineModel<DanmakuListItem[]>("insertDanmaku");
	let sentDanmakuItems: DanmakuListItem[] = [];
	const initialDanmaku = ref<DanmakuComment[]>();
	const screenOrientationBeforeFullscreen = ref<OrientationType>("portrait-primary");
	const playerVideoControllerMouseDown = ref(false);
	const playerConfig = useAppSettingsStore().player;

	watch(currentTime, currentTime => {
		if (!media.value || currentTime === lastMediaTime) return;
		media.value.currentTime = currentTime;
	});

	watch(preservesPitch, preservesPitch => {
		if (!media.value) return;
		media.value.preservesPitch = preservesPitch;
		playerConfig.rate.preservesPitch = preservesPitch;
	});

	watch(continuousRateControl, continuousRateControl => {
		playerConfig.rate.continuousControl = continuousRateControl;
	});

	watch(playbackRate, playbackRate => {
		if (!media.value) return;
		media.value.playbackRate = playbackRate;
	});

	watch(volume, volume => {
		const logarithmicVolume = volume ** 2; // 使用对数音量。
		if (media.value) media.value.volume = logarithmicVolume;
	});

	watchDebounced(volume, volume => {
		playerConfig.audio.volume = volume;
	}, { debounce: 300 });

	watch(muted, muted => {
		if (media.value) {
			media.value.muted = muted;
			playerConfig.audio.muted = muted;
		}
	});

	watch(() => settings.autoplay, autoplay => {
		playerConfig.autoplay = autoplay;
	});

	watch(() => settings.danmaku.opacity, opacity => {
		playerConfig.danmaku.opacity = opacity;
	});

	watch(() => settings.danmaku.fontSizeScale, size => {
		playerConfig.danmaku.fontSizeScale = size;
	});

	watch(() => settings.controller.showStop, showStop => {
		playerConfig.controller.showStop = showStop;
	});

	watch(() => settings.controller.showReplay, showReplay => {
		playerConfig.controller.showReplay = showReplay;
	});

	watch(() => settings.controller.showFrameByFrame, showFrameByFrame => {
		playerConfig.controller.showFrameByFrame = showFrameByFrame;
	});

	watch(() => settings.controller.autoResumePlayAfterSeeking, autoResumePlayAfterSeeking => {
		playerConfig.controller.autoResumePlayAfterSeeking = autoResumePlayAfterSeeking;
	});

	watch(fullscreen, fullscreen => { // 全屏时请求横屏。在设备不支持或安全问题时有可能会报错。
		if (fullscreen) {
			screenOrientationBeforeFullscreen.value = screen.orientation.type;
			screen.orientation.lock("landscape").catch(useNoop);
			autoHideController(); // 进入全屏后自动开始隐藏控制栏计时。
		} else {
			screen.orientation.lock(screenOrientationBeforeFullscreen.value).catch(useNoop);
			screen.orientation.unlock();
			hideController.value = false; // 退出全屏时确保显示播放器控制栏。
		}
	});

	const fontSizes = {
		small: 14,
		medium: 20,
		large: 28,
	};

	watch([() => props.videoId, () => props.partId, part], async ([videoId, partId, partNumber], _previous, onCleanup) => {
		let active = true;
		onCleanup(() => { active = false; });
		initialDanmaku.value = [];
		sentDanmakuItems = [];
		willInsertDanmaku.value = [];

		// 缺少稳定 ID 时，旧接口只能查询首个分 P。
		if (!partId && partNumber !== 1) return;

		try {
			const danmakuListResult = await api.danmaku.getDanmakuByKvid({ videoId, partId });
			if (!active) return;

			if (danmakuListResult.success && danmakuListResult.danmaku?.length) {
				// 初始化视频上的弹幕列表
				initialDanmaku.value = danmakuListResult.danmaku.map(danmaku => {
					const style = {
						...basicDanmakuCommentStyle,
						fontSize: `${fontSizes[danmaku.fontSize]}px`,
						color: `#${danmaku.color}`,
					};
					return {
						text: danmaku.text,
						mode: danmaku.mode,
						time: danmaku.time,
						style,
						render: danmaku.enableRainbow ? () => {
							const element = document.createElement("div");
							element.textContent = danmaku.text;
							element.classList.add("dm", "dm-rainbow");
							Object.assign(element.style, style);
							return element;
						} : undefined,
					};
				});
				// 初始化视频旁边的弹幕列表
				const history = danmakuListResult.danmaku.map(danmaku => ({
					videoTime: new Duration(danmaku.time),
					content: danmaku.text,
					sendTime: new Date(danmaku.editDateTime),
				}));
				willInsertDanmaku.value = [...history, ...sentDanmakuItems];
			}
		} catch (error) {
			if (!active) return;
			useToast(t("player.error.getDanmaku"), "error");
			console.error("ERROR", "Failed to get danmaku:", error);
		}
	}, { immediate: true });

	watch(willSendDanmaku, danmaku => {
		if (!danmaku?.length) return;
		const newItems = danmaku.map(e => ({
			videoTime: new Duration(e.time ?? currentTime.value),
			content: e.text!,
			sendTime: new Date(),
		}));
		sentDanmakuItems.push(...newItems);
		willInsertDanmaku.value = [...willInsertDanmaku.value ?? [], ...newItems];
	});

	/**
	 * 从 Pinia 中加载播放器设置。
	 */
	volume.value = playerConfig.audio.volume;
	muted.value = playerConfig.audio.muted;
	preservesPitch.value = playerConfig.rate.preservesPitch;
	continuousRateControl.value = playerConfig.rate.continuousControl;
	autoQuality.value = playerConfig.quality.auto;
	settings.autoplay = playerConfig.autoplay;
	settings.danmaku.opacity = playerConfig.danmaku.opacity;
	settings.danmaku.fontSizeScale = playerConfig.danmaku.fontSizeScale;
	settings.controller.showStop = playerConfig.controller.showStop;
	settings.controller.showReplay = playerConfig.controller.showReplay;
	settings.controller.showFrameByFrame = playerConfig.controller.showFrameByFrame;
	settings.controller.autoResumePlayAfterSeeking = playerConfig.controller.autoResumePlayAfterSeeking;

	const engine = shallowRef<PlaybackEngine>();
	const playerName = computed(() => engine.value?.name ?? "");
	const playerVersion = computed(() => engine.value?.version ?? "");
	const unsubscribeEngineEvents: (() => void)[] = [];

	// 同一分 P 的分片共用签名目录，过期后换取新清单并恢复位置。
	const SOURCE_REFRESH_WINDOW_MS = 60_000;
	const SOURCE_REFRESH_BACKOFF_MS = [2000, 5000];
	const playbackError = ref<PlaybackErrorReason>();
	let loadedSource = props.src;
	const playbackErrorMessage = computed(() => {
		switch (playbackError.value) {
			case "unsupported": return t(isDashPlaybackSource(loadedSource) ? "player.error.unsupportedAv1" : "player.error.unsupported");
			case "network": return t("player.error.network");
			case "forbidden": return t("player.error.forbidden");
			case "reclaimed": return t("player.error.reclaimed");
			default: return t("player.error.loadMedia");
		}
	});
	let sourceGeneration = 0;
	let engineSetup = Promise.resolve();
	let loadingSource = false;
	let disposed = false;
	type SourceRefresh = { controller: AbortController; forbidden?: unknown };
	let refreshing: SourceRefresh | undefined;
	let refreshAttempts: number[] = [];

	/**
	 * 解析带清单网关签名的视频源链接。
	 * @param source - 播放器当前加载的清单地址。
	 * @returns 素材 ID 与过期时间戳，非网关签名清单返回 undefined。
	 */
	const parseSignedManifestSource = (source: string): { assetId: string; expires: number } | undefined => {
		try {
			const url = new URL(source, location.href);
			const match = url.pathname.match(/^\/video\/asset\/([a-f0-9]{32})\/manifest$/);
			const expires = Number(url.searchParams.get("e"));
			if (!match || !Number.isSafeInteger(expires) || expires <= 0) return undefined;
			return { assetId: match[1], expires };
		} catch {
			return undefined;
		}
	};

	const failPlayback = (error: unknown) => {
		console.error("Failed to play video:", error);
		refreshing?.controller.abort();
		playbackError.value = getPlaybackErrorReason(error);
		splash.value = false;
		waiting.value = false;
		clearInterval(qualitySwitchIntervalId);
		qualitySwitchId++;
		qualitySwitching.value = false;
		resumeAfterQualitySwitch = false;
		playing.value = false;
		media.value?.pause();
	};

	/**
	 * 为当前分 P 换取签名清单，加载后恢复之前的播放位置。
	 * @param force - 是否因分片或清单返回 403 强制刷新？
	 */
	const refreshExpiredSource = async (force = false) => {
		if (refreshing) return;
		const signed = parseSignedManifestSource(loadedSource);
		if (!signed || !force && signed.expires > Date.now() / 1000 + 30 || playbackError.value || !engine.value || !media.value) return;
		const currentRefresh: SourceRefresh = { controller: new AbortController() };
		const { signal } = currentRefresh.controller;
		refreshing = currentRefresh;
		const assetId = props.assetId ?? signed.assetId;
		const element = media.value;
		const instance = engine.value;
		const videoId = props.videoId;
		const position = element.currentTime;
		const generation = sourceGeneration;
		let refreshError: unknown = { status: 403 };

		try {
			for (let attempt = 0; attempt < SOURCE_REFRESH_BACKOFF_MS.length && !signal.aborted; attempt++) {
				const since = Date.now() - SOURCE_REFRESH_WINDOW_MS;
				refreshAttempts = refreshAttempts.filter(attempt => attempt > since);
				const backoff = SOURCE_REFRESH_BACKOFF_MS[refreshAttempts.length];
				if (backoff === undefined) break;

				await delay(backoff);
				if (signal.aborted) return;
				refreshAttempts.push(Date.now());

				try {
					currentRefresh.forbidden = undefined;
					const link = await api.video.refreshVideoAssetLink(assetId, videoId, signal);
					if (signal.aborted) return;
					if (!link) throw new DOMException("The playback link is missing.", "NetworkError");
					loadedSource = link;
					await instance.load(link, position);
					if (playing.value && !signal.aborted && !currentRefresh.forbidden) await playMedia(instance, generation);
					if (currentRefresh.forbidden) throw currentRefresh.forbidden;
				} catch (error) {
					if (signal.aborted) return;
					refreshError = error;
					const reason = getPlaybackErrorReason(error);
					if (reason !== "network" && !instance.isForbiddenError(error)) break;
					continue;
				}

				return;
			}

			if (!signal.aborted) failPlayback(refreshError);
		} finally {
			if (refreshing === currentRefresh) refreshing = undefined;
		}
	};

	async function handlePlaybackError(error: unknown, instance: PlaybackEngine) {
		if (!instance.isForbiddenError(error) || !parseSignedManifestSource(loadedSource)) {
			failPlayback(error);
			return;
		}
		if (refreshing) refreshing.forbidden = error;
		else await refreshExpiredSource(true);
	}

	async function playMedia(instance: PlaybackEngine, generation: number, autoplay = false) {
		try {
			await instance.media.play();
		} catch (error) {
			if (disposed || generation !== sourceGeneration || instance !== engine.value) return;
			if (error instanceof DOMException && (error.name === "AbortError" || autoplay && error.name === "NotAllowedError")) return;
			await handlePlaybackError(error, instance);
		}
	}

	async function disposeEngine() {
		detachMediaListeners();
		for (const unsubscribe of unsubscribeEngineEvents.splice(0)) unsubscribe();
		const instance = engine.value;
		engine.value = undefined;
		media.value = undefined;
		await instance?.destroy();
	}

	// 分 P 可能使用不同的媒体格式，需按新源选择内核。
	async function loadSource(src: string, resume: boolean, startTime = 0, autoplay = false) {
		const generation = ++sourceGeneration;
		const isCurrent = () => !disposed && generation === sourceGeneration;
		refreshing?.controller.abort();
		refreshing = undefined;
		refreshAttempts = [];
		playbackError.value = undefined;
		loadedSource = src;
		loadingSource = true;
		splash.value = true;
		waiting.value = true;
		clearInterval(qualitySwitchIntervalId);
		qualitySwitchId++;
		qualitySwitching.value = false;
		resumeAfterQualitySwitch = false;
		lastMediaTime = startTime;
		currentTime.value = startTime;
		duration.value = NaN;
		buffered.value = [];
		ended.value = false;
		tracks.value = [];
		activeTrack.value = undefined;
		playing.value = resume && !autoplay;

		// 串行替换 DOM 上的内核，防止较早的分 P 请求占用新内核的视频元素。
		const setup = engineSetup.then(async () => {
			if (!isCurrent()) return;
			await disposeEngine();
			if (!isCurrent()) return;
			softCanvasKey.value++;
			await nextTick();
			if (!isCurrent() || !video.value || !softCanvas.value) return;
			if (!src) throw new Error("The playback source is missing.");
			const instance = await createPlaybackEngine({ video: video.value, canvas: softCanvas.value }, { autoQuality: autoQuality.value }, src);
			if (!isCurrent()) {
				await instance.destroy();
				return;
			}
			engine.value = instance;
			media.value = instance.media;
			instance.media.playbackRate = playbackRate.value;
			instance.media.volume = volume.value ** 2;
			instance.media.muted = muted.value;
			instance.media.preservesPitch = preservesPitch.value;
			attachMediaListeners(instance.media);

			unsubscribeEngineEvents.push(
				instance.on("trackschanged", newTracks => {
					tracks.value = newTracks;
					activeTrack.value = newTracks.find(e => e.active);
				}),
				instance.on("trackchange", track => {
					activeTrack.value = track;
				}),
				instance.on("error", error => {
					if (!isCurrent() || playbackError.value || loadingSource) return;
					if (instance.isForbiddenError(error) || !isRecoverablePlaybackError(error)) void handlePlaybackError(error, instance);
				}),
			);
			return instance;
		});
		engineSetup = setup.then(() => undefined, () => undefined);
		let instance: PlaybackEngine | undefined;
		try {
			instance = await setup;
			if (!instance || !isCurrent()) return;
			await instance.load(src, startTime);
			if (!isCurrent()) return;
			const preferred = tracks.value.find(track => track.height === playerConfig.quality.preferred);
			if (!autoQuality.value && preferred && !preferred.active) instance.selectTrack(preferred, true);
			loadingSource = false;
			if (playing.value || autoplay) await playMedia(instance, generation, autoplay && !playing.value);
		} catch (error) {
			if (!isCurrent()) return;
			loadingSource = false;
			if (instance) await handlePlaybackError(error, instance);
			else failPlayback(error);
		} finally {
			if (isCurrent()) loadingSource = false;
		}
	}

	function retryPlayback() {
		const time = media.value?.currentTime ?? 0;
		void loadSource(loadedSource, false, Number.isFinite(time) ? time : 0);
	}

	watch(playing, playing => {
		// 手动切换画质加载期间只记录播放意图，加载完成后再执行。
		if (qualitySwitching.value) {
			resumeAfterQualitySwitch = playing;
			return;
		}
		const instance = engine.value;
		if (!instance || loadingSource || playbackError.value) return;
		if (playing && instance.media.paused) void playMedia(instance, sourceGeneration);
		else if (!playing && !instance.media.paused) instance.media.pause();
	});

	watch([() => props.src, () => props.partId, () => props.videoId, part], ([src]) => {
		if (!disposed && video.value) {
			const resume = playing.value || Boolean(media.value && !media.value.paused);
			void loadSource(src, resume);
		}
	});

	onMounted(() => {
		void loadSource(props.src, playing.value, !Number.isFinite(currentTime.value) ? 0 : currentTime.value, !playing.value && settings.autoplay);
	});

	onBeforeUnmount(() => {
		disposed = true;
		sourceGeneration++;
		refreshing?.controller.abort();
		clearInterval(qualitySwitchIntervalId);
		qualitySwitchId++;
		clearInterval(refreshStatsIntervalId.value);
		clearTimeout(hideControllerTimeoutId.value);
		clearTimeout(hideCursorTimeoutId.value);
		clearTimeout(dblClickTimeoutId.value);
		clearFullscreenInert();
		detachMediaListeners();
		void engineSetup.then(disposeEngine).catch(error => {
			console.error("Failed to dispose playback engine:", error);
		});
	});

	/** 检查手动切换画质是否完成的轮询间隔（毫秒）。 */
	const QUALITY_SWITCH_POLL_INTERVAL = 100;
	/** 清空缓冲是异步执行的，在观察到缓冲被清空前至少等待的时间（毫秒），避免误把旧画质的缓冲当成新画质已就绪。 */
	const QUALITY_SWITCH_CLEAR_GRACE = 500;
	/** 当前播放位置之后至少需要缓冲的时长（秒）才视为新画质可以播放。 */
	const QUALITY_SWITCH_READY_AHEAD = 2;
	/** 等待新画质可播放的最长时间（毫秒），超时后解除加载状态，避免一直卡在等待中。 */
	const QUALITY_SWITCH_TIMEOUT = 15_000;
	/** 等待刷新解码器的 `seeked` 事件的最长时间（毫秒）。 */
	const QUALITY_SWITCH_SEEK_TIMEOUT = 3000;

	/**
	 * 缓冲区间中是否包含从指定时间开始足够长的连续缓冲？相邻的区间视为连续。
	 * @param ranges - 播放内核报告的缓冲区间。
	 * @param time - 当前播放位置（秒）。
	 * @param duration - 视频总时长（秒）。
	 * @returns 是否已缓冲足够？
	 */
	function hasBufferAhead(ranges: PlaybackRange[], time: number, duration: number) {
		const target = Math.min(time + QUALITY_SWITCH_READY_AHEAD, duration || Infinity);
		return continuousBufferedEnd(ranges, time) >= target - 0.1;
	}

	/**
	 * 新画质是否已可以在当前播放位置同步播放音频和画面？\
	 * 分别检查视频轨与音频轨的缓冲，避免只有音频可播时提前结束等待。
	 * @param element - 媒体对象。
	 * @param instance - 播放内核实例。
	 * @returns 是否可以播放？
	 */
	function isQualitySwitchReady(element: PlaybackMedia, instance: PlaybackEngine) {
		if (element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
		const { video: videoRanges, audio: audioRanges, total } = instance.getBufferedInfo();
		const time = element.currentTime, duration = element.duration;
		return hasBufferAhead(videoRanges.length > 0 ? videoRanges : total, time, duration) &&
			hasBufferAhead(audioRanges.length > 0 ? audioRanges : total, time, duration);
	}

	/**
	 * 原地跳转一次以刷新视频解码器，并等待新画质的画面在当前位置解码完成。\
	 * 清空缓冲后直接接续播放时，解码器可能仍停留在旧画质的帧上，导致画面卡住而音频继续播放。
	 * @param element - 媒体对象。
	 */
	function flushVideoDecoder(element: PlaybackMedia) {
		return new Promise<void>(resolve => {
			let timeoutId: Timeout | undefined = undefined;
			const done = () => {
				clearTimeout(timeoutId);
				element.removeEventListener("seeked", done);
				resolve();
			};
			timeoutId = setTimeout(done, QUALITY_SWITCH_SEEK_TIMEOUT);
			element.addEventListener("seeked", done);
			element.currentTime = element.currentTime;
		});
	}

	/**
	 * 轮询新画质的缓冲状态，就绪后刷新解码器并结束等待。
	 * @param element - 媒体对象。
	 * @param instance - 播放内核实例。
	 * @param switchId - 本次切换的序号，用于丢弃已被后续切换取代的检查。
	 * @param startTime - 本次切换开始的时间戳（毫秒）。
	 * @param cleared - 是否已观察到旧画质缓冲被清空？
	 */
	function pollQualitySwitch(element: PlaybackMedia, instance: PlaybackEngine, switchId: number, startTime: number, cleared: boolean) {
		clearInterval(qualitySwitchIntervalId);
		qualitySwitchIntervalId = setInterval(async () => {
			const elapsed = Date.now() - startTime;
			if (elapsed >= QUALITY_SWITCH_TIMEOUT) {
				finishQualitySwitch();
				return;
			}
			const ready = isQualitySwitchReady(element, instance);
			if (!ready) cleared = true;
			if (!ready || !cleared && elapsed < QUALITY_SWITCH_CLEAR_GRACE) return;

			clearInterval(qualitySwitchIntervalId);
			await flushVideoDecoder(element);
			if (switchId !== qualitySwitchId || !qualitySwitching.value) return;
			// 刷新后再确认一次，若期间被拖动到未缓冲位置则继续等待。
			if (isQualitySwitchReady(element, instance)) finishQualitySwitch();
			else pollQualitySwitch(element, instance, switchId, startTime, true);
		}, QUALITY_SWITCH_POLL_INTERVAL);
	}

	/**
	 * 结束手动切换画质的等待状态，并按切换前的状态决定是否恢复播放。
	 */
	function finishQualitySwitch() {
		clearInterval(qualitySwitchIntervalId);
		qualitySwitchIntervalId = undefined;
		qualitySwitching.value = false;
		if (!resumeAfterQualitySwitch) {
			playing.value = false;
			return;
		}
		resumeAfterQualitySwitch = false;
		if (engine.value) void playMedia(engine.value, sourceGeneration);
	}

	/**
	 * 手动切换画质：立即暂停并清空缓冲进入加载等待状态，待当前播放位置的新画质缓冲足够后再恢复播放。\
	 * 等待期间允许拖动进度条，完成判定始终基于拖动后的播放位置；等待期间的播放请求会被推迟到加载完成后执行。
	 * @param track - 目标画质轨道。
	 */
	function switchQualityManually(track: PlaybackTrack) {
		const element = media.value, instance = engine.value;
		if (!element || !instance || track.id === activeTrack.value?.id) return;
		// 连续切换时第一次切换已暂停视频，需沿用最初的播放状态。
		resumeAfterQualitySwitch ||= !element.paused;
		qualitySwitching.value = true;
		element.pause();
		instance.selectTrack(track, true);
		pollQualitySwitch(element, instance, ++qualitySwitchId, Date.now(), false);
	}

	/**
	 * 视频开始播放事件；手动切换画质加载期间推迟播放，待新画质就绪后再继续。
	 */
	function onPlay() {
		if (qualitySwitching.value) {
			resumeAfterQualitySwitch = true;
			media.value?.pause();
		}
		playing.value = true;
	}

	/**
	 * 视频恢复播放事件。
	 */
	function onPlaying() {
		waiting.value = false;
	}

	/**
	 * 视频暂停事件；手动切换画质加载期间的暂停由切换逻辑发起，不改变用户期望的播放状态。
	 */
	function onPause() {
		if (!qualitySwitching.value && !loadingSource && !refreshing) playing.value = false;
	}

	let attachedMedia: PlaybackMedia | undefined;
	let attachedMediaListeners: [string, EventListener, AddEventListenerOptions?][] = [];

	/**
	 * 移除当前媒体对象上的全部事件监听器。
	 */
	function detachMediaListeners() {
		if (!attachedMedia) return;
		for (const [type, listener, options] of attachedMediaListeners) attachedMedia.removeEventListener(type, listener, options);
		attachedMedia = undefined;
		attachedMediaListeners = [];
	}

	/**
	 * 绑定当前媒体对象的事件。软解媒体对象不是 DOM 元素，因此不使用按元素自动重绑定的监听器。
	 * @param element - 媒体对象。
	 */
	function attachMediaListeners(element: PlaybackMedia) {
		detachMediaListeners();
		attachedMediaListeners = [
			["play", onPlay],
			["play", () => void refreshExpiredSource(false)],
			["pause", onPause],
			["playing", onPlaying],
			["ratechange", onRateChange],
			["timeupdate", onTimeUpdate],
			["loadedmetadata", () => duration.value = element.duration],
			["canplay", onCanPlay],
			["progress", updateBuffered],
			["ended", () => ended.value = true],
			["waiting", () => waiting.value = true],
		];
		attachedMedia = element;
		for (const [type, listener, options] of attachedMediaListeners) element.addEventListener(type, listener, options);
		if (element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) onCanPlay();
	}

	const selectedTrack = computed({
		get: () => activeTrack.value,
		set: track => {
			if (!track) return;
			switchQualityManually(track);
			playerConfig.quality.preferred = track.height!;
		},
	});

	watch(autoQuality, autoQuality => {
		if (!engine.value) return;
		engine.value.setAutoQuality(autoQuality);
		playerConfig.quality.auto = autoQuality;
	}, { flush: "sync" });

	watch(showStats, showStats => {
		if (showStats) {
			getStats();
			refreshStatsIntervalId.value = setInterval(() => { getStats(); }, 1000);
		} else clearInterval(refreshStatsIntervalId.value);
	});

	const statsPlayer = ref({ manifestType: "", streamBandwidth: 0, estimatedBandwidth: 0, resolution: { width: 0, height: 0 }, frames: { decoded: 0, dropped: 0 }, decoderThreads: 0 });
	const statsVideo = ref({ codec: "", mimeType: "", bitRate: 0, resolution: { width: 0, height: 0 }, frameRate: 0 });
	const statsAudio = ref({ codec: "", mimeType: "", bitRate: 0, sampleRate: 0 });

	/**
	 * 获取视频详细信息
	 */
	function getStats() {
		if (!engine.value || !media.value) return;
		const stats = engine.value.getStats();
		const a = activeTrack.value;

		assign(statsVideo.value, {
			codec: a?.videoCodec ?? "",
			mimeType: a?.videoMimeType ?? "",
			bitRate: a?.videoBandwidth ?? 0,
			resolution: { width: a?.width ?? 0, height: a?.height ?? 0 },
			frameRate: a?.frameRate ?? 0,
		});

		assign(statsAudio.value, {
			codec: a?.audioCodec ?? "",
			mimeType: a?.audioMimeType ?? "",
			bitRate: a?.audioBandwidth ?? 0,
			sampleRate: a?.audioSamplingRate ?? 0,
		});

		assign(statsPlayer.value, {
			manifestType: stats.manifestType,
			streamBandwidth: stats.streamBandwidth,
			estimatedBandwidth: stats.estimatedBandwidth,
			resolution: { width: stats.width, height: stats.height },
			frames: {
				decoded: stats.decodedFrames,
				dropped: stats.droppedFrames,
			},
			decoderThreads: stats.decoderThreads ?? 0,
		});
	}

	/**
	 * 当视频已经准备好可以播放时执行的事件。
	 */
	function onCanPlay() {
		const mediaElement = media.value;
		if (!mediaElement) return;
		duration.value = mediaElement.duration;
		mediaElement.preservesPitch = preservesPitch.value;
		mediaElement.volume = volume.value ** 2; // 使用对数音量。
		mediaElement.muted = muted.value;
		splash.value = false;
		waiting.value = false;
		updateBuffered();
	}

	/**
	 * 视频速度变化事件。
	 */
	function onRateChange() {
		const mediaElement = media.value;
		if (mediaElement && mediaElement.playbackRate !== 0) playbackRate.value = mediaElement.playbackRate;
	}

	/**
	 * 视频时间码变化事件。
	 */
	function onTimeUpdate() {
		const mediaElement = media.value;
		if (!mediaElement) return;
		lastMediaTime = mediaElement.currentTime;
		currentTime.value = lastMediaTime;
		if (ended.value) ended.value = false;
	}

	/**
	 * 更新缓冲进度。
	 */
	function updateBuffered() {
		if (!media.value) return;
		const nextBuffered = fromTimeRanges(media.value.buffered);
		if (!rangesEqual(buffered.value, nextBuffered)) buffered.value = nextBuffered;
	}

	/**
	 * 视频指针松开事件。
	 * @param e - 指针事件。
	 */
	function onVideoPointerUp(e: PointerEvent) {
		dblClickCount.value++;
		if (dblClickCount.value === 1)
			dblClickTimeoutId.value = setTimeout(() => {
				dblClickCount.value = 0;
				useEvent("component:hideAllPlayerVideoMenu");
				if (isMouse(e))
					playing.value = !playing.value;
				else if (fullscreen.value) {
					hideController.value = !hideController.value;
					if (!hideController.value) {
						clearTimeout(hideControllerTimeoutId.value);
						hideControllerTimeoutId.value = setTimeout(() => {
							hideController.value = true;
						}, 3000);
					}
				}
			}, 300);
		else {
			dblClickCount.value = 0;
			clearTimeout(dblClickTimeoutId.value);
			if (isMouse(e))
				toggleFullscreen();
			else
				playing.value = !playing.value;
		}
	}

	/**
	 * 视频控制器触摸开始事件。
	 */
	function onPlayerVideoControllerTouchStart() {
		if (fullscreen.value)
			clearTimeout(hideControllerTimeoutId.value);
	}

	/**
	 * 视频控制器触摸结束事件。
	 */
	function onPlayerVideoControllerTouchEnd() {
		if (fullscreen.value && !hideController.value)
			hideControllerTimeoutId.value = setTimeout(() => {
				hideController.value = true;
				useEvent("component:hideAllPlayerVideoMenu");
			}, 3000);
	}

	/**
	 * 在全屏时自动隐藏控制栏。
	 * @param e - 指针移动事件。
	 */
	function autoHideController(e?: PointerEvent) {
		const BOTTOM = 36;
		if (e && (!fullscreen.value || playerVideoControllerMouseDown.value ||
			window.innerHeight - e.pageY <= BOTTOM || e.pageY <= BOTTOM))
			hideController.value = false;
		else if (e?.pointerType !== "touch")
			hideController.value = true;

		hideCursor.value = false;
		clearTimeout(hideCursorTimeoutId.value);
		if (fullscreen.value && hideController.value)
			hideCursorTimeoutId.value = setTimeout(() => fullscreen.value && (hideCursor.value = true), 1000);
	}

	useEventListener("window", "mouseup", () => playerVideoControllerMouseDown.value = false);

	const fullscreenInertElements: HTMLElement[] = [];
	const fullscreenAncestorTabIndexes: { element: HTMLElement; tabIndex: number; hadAttribute: boolean }[] = [];

	/**
	 * 将播放器路径外的同级元素设为惰性，阻止全屏时 Tab 键焦点离开播放器。
	 */
	function applyFullscreenInert() {
		clearFullscreenInert();
		const root = document.getElementById("root");
		if (!playerVideoMain.value || !root?.contains(playerVideoMain.value)) return;
		let current: HTMLElement = playerVideoMain.value;
		while (current !== root) {
			const parent = current.parentElement;
			if (!parent) break;
			// 可滚动的祖先即使子级均为惰性也可能进入 Tab 顺序，因此单独禁用其焦点。
			if (parent !== root) {
				fullscreenAncestorTabIndexes.push({ element: parent, tabIndex: parent.tabIndex, hadAttribute: parent.hasAttribute("tabindex") });
				parent.tabIndex = -1;
			}
			for (const sibling of parent.children) {
				if (!(sibling instanceof HTMLElement) || sibling === current || sibling.inert) continue;
				sibling.inert = true;
				fullscreenInertElements.push(sibling);
			}
			current = parent;
		}
	}

	/**
	 * 恢复进入全屏时设为惰性的元素。
	 */
	function clearFullscreenInert() {
		for (const element of fullscreenInertElements) element.inert = false;
		fullscreenInertElements.length = 0;
		for (const { element, tabIndex, hadAttribute } of fullscreenAncestorTabIndexes)
			if (hadAttribute) element.tabIndex = tabIndex;
			else element.removeAttribute("tabindex");
		fullscreenAncestorTabIndexes.length = 0;
	}

	/**
	 * 切换全屏。
	 * @param isFullBrowser - 是否是网页全屏？
	 */
	async function toggleFullscreen(isFullBrowser: boolean = false) {
		// 触发全屏 API
		if (fullscreen.value) {
			enteredNativeFullscreen = false;
			await exitFullscreen();
		} else if (!isFullBrowser) {
			await enterFullscreen();
			enteredNativeFullscreen = isNativeFullscreen.value;
		}

		// 处理 tab 失能问题（不然全屏状态下按 tab 键甚至会聚焦到评论区去）
		if (!fullscreen.value) applyFullscreenInert();
		else clearFullscreenInert();

		// 启动视图过渡动画
		startViewTransition(() => {
			fullscreen.value = !fullscreen.value;
		});
	}

	// 通过浏览器（如 Esc 键）退出全屏 API 时，同步退出播放器全屏，避免回落到网页全屏。
	watch(isNativeFullscreen, isNativeFullscreen => {
		if (!isNativeFullscreen && enteredNativeFullscreen && fullscreen.value)
			toggleFullscreen();
	});

	/**
	 * 给视频截个图。
	 * @param scale - 截图缩放比率，默认为 1。
	 * @returns 截图后的图片元素。
	 */
	async function getScreenshot(scale: number = 1) {
		const surface = engine.value?.surface ?? video.value;
		if (!surface) return;

		const canvas = document.createElement("canvas");
		canvas.width = surface.clientWidth * scale;
		canvas.height = surface.clientHeight * scale;
		const frame = engine.value ? await engine.value.captureFrame() : surface;
		canvas.getContext("2d")!.drawImage(frame, 0, 0, canvas.width, canvas.height);

		const image = new Image();
		const blob = await new Promise<Blob>(resolve => canvas.toBlob(resolve as never));
		downloadFile(blob, `${props.title} (kv${props.videoId}) - ${new Duration(currentTime.value).toString()}`);
		return image;
	}

	provide("fullscreen", fullscreen);
</script>

<template>
	<Comp :class="{ fullscreen, dark: fullscreen }">
		<Modal v-model="showStats" icon="info" :title="$t('player.stats')" hideFooter>
			<Accordion class="stats">
				<AccordionItem title="Video File" shown noPadding>
					<table>
						<tbody>
							<tr>
								<td>Codec</td>
								<td>{{ statsVideo.codec }}</td>
							</tr>
							<tr>
								<td>Mime Type</td>
								<td>{{ statsVideo.mimeType }}</td>
							</tr>
							<tr>
								<td>Bit Rate</td>
								<td>{{ `${Math.round(statsVideo.bitRate / 1000)} Kbps` }}</td>
							</tr>
							<tr>
								<td>Resolution</td>
								<td>{{ `${statsVideo.resolution.width} × ${statsVideo.resolution.height}` }}</td>
							</tr>
							<tr>
								<td>Frame Rate</td>
								<td>{{ `${Number(statsVideo.frameRate.toFixed(3))} FPS` }}</td>
							</tr>
						</tbody>
					</table>
				</AccordionItem>
				<AccordionItem title="Audio File" shown noPadding>
					<table>
						<tbody>
							<tr>
								<td>Codec</td>
								<td>{{ statsAudio.codec }}</td>
							</tr>
							<tr>
								<td>Mime Type</td>
								<td>{{ statsAudio.mimeType }}</td>
							</tr>
							<tr>
								<td>Bit Rate</td>
								<td>{{ `${Math.round(statsAudio.bitRate / 1000)} Kbps` }}</td>
							</tr>
							<tr>
								<td>Sample Rate</td>
								<td>{{ `${statsAudio.sampleRate} Hz` }}</td>
							</tr>
						</tbody>
					</table>
				</AccordionItem>
				<AccordionItem title="Player" shown noPadding>
					<table>
						<tbody>
							<tr>
								<td>Core</td>
								<td>{{ playerName }} {{ playerVersion }}</td>
							</tr>
							<tr v-if="engine?.kind === 'soft'">
								<td>Decoder Threads</td>
								<td>{{ statsPlayer.decoderThreads }}</td>
							</tr>
							<tr>
								<td>Manifest Type</td>
								<td>{{ statsPlayer.manifestType }}</td>
							</tr>
							<tr>
								<td>Estimated Bandwidth</td>
								<td>{{ `${Math.round(statsPlayer.estimatedBandwidth / 1000)} Kbps` }}</td>
							</tr>
							<tr>
								<td>Stream Bandwidth</td>
								<td>{{ `${Math.round(statsPlayer.streamBandwidth / 1000)} Kbps` }}</td>
							</tr>
							<tr>
								<td>Resolution</td>
								<td>{{ `${statsPlayer.resolution.width} × ${statsPlayer.resolution.height}` }}</td>
							</tr>
							<tr>
								<td>Frames</td>
								<td>{{ `${statsPlayer.frames.dropped} dropped of ${statsPlayer.frames.decoded}` }}</td>
							</tr>
						</tbody>
					</table>
				</AccordionItem>
			</Accordion>
		</Modal>

		<SvgFilter />

		<div ref="playerVideoMain" class="main" :class="{ 'hide-cursor': hideCursor, fullscreen }">
			<div
				class="screen"
				@contextmenu.prevent="e => menu = e"
				@pointerup.left="onVideoPointerUp"
				@pointermove="autoHideController"
			>
				<video
					v-show="engine?.kind !== 'soft'"
					ref="video"
					class="player"
					crossorigin="anonymous"
					:class="videoFilterClass"
					:style="videoFilterStyle"
					playsinline
				></video>
				<canvas
					:key="softCanvasKey"
					v-show="engine?.kind === 'soft'"
					ref="softCanvas"
					class="player"
					:class="videoFilterClass"
					:style="videoFilterStyle"
				></canvas>
				<Contents>
					<PlayerVideoDanmaku
						v-model="willSendDanmaku"
						:comments="initialDanmaku"
						:media="media"
						:hidden="!showDanmaku"
						:style="{ opacity: settings.danmaku.opacity }"
					/>
					<PlayerVideoSplash v-model="splash" />
					<div v-if="playbackError" class="playback-error" @pointerup.stop>
						<span role="alert">{{ playbackErrorMessage }}</span>
						<Button @click="retryPlayback">{{ t("retry") }}</Button>
					</div>
					<div v-else-if="splash || waiting || qualitySwitching" class="waiting">
						<ProgressRing />
					</div>
					<PlayerVideoAbout v-model="showAboutPlayer" :playing />
				</Contents>
				<PlayerVideoTitle
					v-if="fullscreen"
					:title
					:hidden="hideController"
				/>
			</div>
			<PlayerVideoController
				v-model:currentTime="currentTime"
				v-model:playing="playing"
				v-model:playbackRate="playbackRate"
				v-model:volume="volume"
				v-model:muted="muted"
				v-model:resample="resample"
				v-model:continuousRateControl="continuousRateControl"
				v-model:showDanmaku="showDanmaku"
				v-model:selectedTrack="selectedTrack"
				v-model:autoQuality="autoQuality"
				v-model:waiting="waiting"
				v-model:ended="ended"
				:duration
				:fullscreen="fullscreen"
				:toggleFullscreen
				:buffered
				:tracks
				:transcodingHeights
				:splash
				:settings
				:hidden="hideController"
				@mousedown="playerVideoControllerMouseDown = true"
				@touchstart.passive="onPlayerVideoControllerTouchStart"
				@touchend.passive="onPlayerVideoControllerTouchEnd"
				@focusin="hideController = false"
			/>
		</div>

		<div v-if="!isMobileWidth && !fullscreen" class="panel-container">
			<ClientOnly>
				<LazyPlayerVideoPanel
					v-model:insertDanmaku="willInsertDanmaku"
					v-model:part="part"
					:videoId
					:currentTime
					:playing
					:thumbnail
					:settings
					:parts
				>
					<template #danmaku>
						<slot name="danmaku" />
					</template>
				</LazyPlayerVideoPanel>

				<template #fallback>
					<div class="danmaku-loading">
						<LogoDanmakuLoading />
						<span>{{ $t("danmaku.list.loading") }}</span>
					</div>
				</template>
			</ClientOnly>
		</div>
		<Menu v-model="menu" noFade>
			<MenuItem icon="camera" @click="() => getScreenshot()">{{ $t("player.screenshot") }}</MenuItem>
			<MenuItem icon="info" @click="showStats = true">{{ $t("player.stats") }}</MenuItem>
			<hr />
			<MenuItem icon="yozora" class="version" @click="showAboutPlayer = true">YOZORA PLAYER</MenuItem>
		</Menu>
	</Comp>
</template>

<style scoped lang="scss">
	:comp {
		// @include player-shadow;
		display: flex;
		flex-direction: row;

		&.fullscreen {
			position: fixed;
			inset: 0;
			z-index: $z-fullscreen;
		}
	}

	.main {
		container: player-video-main / inline-size;
		position: relative;
		pointer-events: auto !important;
		view-transition-name: player-video-main;

		.player {
			$turned: ":where(:is(.rotate-180, .h-flip.v-flip):not(.rotate-180.h-flip.v-flip))";
			width: 100cqw;
			height: 100cqh;
			object-fit: contain;
			transition: none;

			&.h-flip:not(.v-flip, .mirror-left, .mirror-right) { scale: -1 1; }
			&.v-flip:not(.h-flip, .mirror-top, .mirror-bottom) { scale: 1 -1; }
			&.rotate-90 { rotate: 90deg; }
			&#{$turned} { rotate: 180deg; }
			&.rotate-270 { rotate: 270deg; }
			&.mirror-left { @include mirror(left, cq); translate: -25cqw; }
			&.mirror-right { @include mirror(right, cq); translate: 25cqw; }
			&.mirror-top { @include mirror(top, cq); translate: 0 -25cqh; }
			&.mirror-bottom { @include mirror(bottom, cq); translate: 0 25cqh; }

			&.mirror-left#{$turned} { translate: 25cqw; }
			&.mirror-right#{$turned} { translate: -25cqw; }
			&.mirror-top#{$turned} { translate: 0 25cqh; }
			&.mirror-bottom#{$turned} { translate: 0 -25cqh; }

			&:is(.rotate-90, .rotate-270) {
				width: 100cqh;
				height: 100cqw;

				&:is(.mirror-left, .mirror-right) {
					width: 50cqh;
					height: 100cqw;
				}

				&:is(.mirror-top, .mirror-bottom) {
					width: 100cqh;
					height: 50cqw;
				}
			}

			&:is(.mirror-left.rotate-90, .mirror-right.rotate-270) { translate: 0 -25cqh; }
			&:is(.mirror-left.rotate-270, .mirror-right.rotate-90) { translate: 0 25cqh; }
			&:is(.mirror-top.rotate-90, .mirror-bottom.rotate-270) { translate: 25cqw; }
			&:is(.mirror-top.rotate-270, .mirror-bottom.rotate-90) { translate: -25cqw; }
		}

		:comp:not(.fullscreen) & {
			width: 100%;
		}

		.fullscreen & {
			@include square(100%);
			display: flex;
			flex-direction: column;

			.screen {
				height: 100dvh;
			}
		}

		&.hide-cursor {
			cursor: none;
		}
	}

	.panel-container {
		flex-shrink: 0;
		width: 350px;
		height: inherit;

		@include tablet {
			display: none;
		}
	}

	table {
		border-radius: 0;
	}

	.screen {
		@include flex-center;
		container: player-video-screen / size;
		position: relative;
		height: calc(100cqw / 16 * 9);
		background-color: black;

		.contents {
			> * {
				position: absolute;
				inset: 0;
			}

			.waiting {
				@include flex-center;
				pointer-events: none;
			}

			.playback-error {
				@include flex-center;
				flex-direction: column;
				gap: 12px;
				color: white;
			}
		}
	}

	.player-video-about {
		cursor: pointer;
	}

	.stats {
		flex-grow: 1;
		min-width: 320px;
		user-select: text;

		td {
			user-select: text;

			&:nth-of-type(2) {
				font-variant-numeric: tabular-nums;
				text-align: right;
			}
		}
	}

	.danmaku-loading {
		@include flex-center;
		flex-direction: column;
		gap: 12px;
		height: 100%;
		color: c(icon-color);

		.icon {
			color: c(accent);
			font-size: 48px;
		}
	}
</style>

<style lang="scss">
	$transition-duration: 500ms;

	::view-transition-old(player-video-main),
	::view-transition-new(player-video-main) {
		height: 100%;
		object-fit: cover;
		overflow: clip;
		animation-duration: 250ms;
	}

	:has(:comp)::view-transition-group(root) {
		animation: fade-from-black $transition-duration $ease-in-material-emphasized;
	}

	:has(:comp.fullscreen)::view-transition-group(root) {
		animation: fade-to-black $transition-duration $ease-in-out-material-emphasized;
	}

	::view-transition-group(player-video-main) {
		animation-duration: $transition-duration;
		animation-timing-function: $ease-in-out-material-emphasized;
	}

	@keyframes fade-to-black {
		to {
			filter: brightness(0);
		}
	}

	@keyframes fade-from-black {
		from {
			filter: brightness(0);
		}
	}
</style>
