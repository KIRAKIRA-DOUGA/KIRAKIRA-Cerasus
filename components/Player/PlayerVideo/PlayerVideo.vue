<docs>
	# YOZORA PLAYER
	视频播放器。
</docs>

<script setup lang="ts">
	import type shaka from "shaka-player";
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
	const isTimeUpdating = ref(false);
	const ended = ref(false);
	const waiting = ref(true);
	/** 是否正在手动切换画质？切换期间 `playing` 表示用户期望的播放状态，视频元素保持暂停。 */
	const qualitySwitching = ref(false);
	let resumeAfterQualitySwitch = false;
	let qualitySwitchIntervalId: Timeout | undefined;
	const showStats = ref(false);
	const splash = ref(true);
	const showAboutPlayer = ref(false);
	const activeTrack = ref<shaka.extern.Track>();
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

	const tracks = ref<shaka.extern.Track[]>([]);
	const video = ref<HTMLVideoElement>();
	const playerVideoMain = ref<HTMLDivElement>();
	const { exit: exitFullscreen, enter: enterFullscreen } = useFullscreen();
	const fullscreen = ref(false); // 是否独占整个浏览器画面？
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
	const willInsertDanmaku = defineModel<DanmakuListItem[]>("insertDanmaku");
	const initialDanmaku = ref<DanmakuComment[]>();
	const screenOrientationBeforeFullscreen = ref<OrientationType>("portrait-primary");
	const playerVideoControllerMouseDown = ref(false);
	const playerConfig = useAppSettingsStore().player;

	watch(playing, playing => {
		if (!video.value) return;
		// 手动切换画质加载期间只记录播放意图，加载完成后再执行。
		if (qualitySwitching.value) {
			resumeAfterQualitySwitch = playing;
			return;
		}
		video.value[playing ? "play" : "pause"]();
	});

	watch(currentTime, currentTime => {
		if (!video.value || isTimeUpdating.value) return;
		video.value.currentTime = currentTime;
	});

	watch(preservesPitch, preservesPitch => {
		if (!video.value) return;
		video.value.preservesPitch = preservesPitch;
		playerConfig.rate.preservesPitch = preservesPitch;
	});

	watch(continuousRateControl, continuousRateControl => {
		playerConfig.rate.continuousControl = continuousRateControl;
	});

	watch(playbackRate, playbackRate => {
		if (!video.value) return;
		video.value.playbackRate = playbackRate;
	});

	watch(volume, volume => {
		const logarithmicVolume = volume ** 2; // 使用对数音量。
		if (video.value) {
			video.value.volume = logarithmicVolume;
			playerConfig.audio.volume = volume;
		}
	});

	watch(muted, muted => {
		if (video.value) {
			video.value.muted = muted;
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

		// 缺少稳定 ID 时，旧接口只能查询首个分 P。
		if (!partId && partNumber !== 1) return;

		try {
			const danmakuListResult = await api.danmaku.getDanmakuByKvid({ videoId, partId });
			if (!active) return;

			if (danmakuListResult.success && danmakuListResult.danmaku?.length) {
				// 初始化视频上的弹幕列表
				initialDanmaku.value = danmakuListResult.danmaku.map(danmaku => ({
					text: danmaku.text,
					mode: danmaku.mode,
					time: danmaku.time,
					style: {
						...basicDanmakuCommentStyle,
						fontSize: `${fontSizes[danmaku.fontSize]}px`,
						color: `#${danmaku.color}`,
					},
				}));
				// 初始化视频旁边的弹幕列表
				willInsertDanmaku.value = danmakuListResult.danmaku.map(danmaku => ({
					videoTime: new Duration(danmaku.time),
					content: danmaku.text,
					sendTime: new Date(danmaku.editDateTime),
				}));
			}
		} catch (error) {
			if (!active) return;
			useToast(t("player.error.getDanmaku"), "error");
			console.error("ERROR", "Failed to get danmaku:", error);
		}
	}, { immediate: true });

	watch(willSendDanmaku, danmaku => {
		if (danmaku)
			willInsertDanmaku.value = danmaku.map(e => ({
				videoTime: new Duration(e.time ?? currentTime.value),
				content: e.text!,
				sendTime: new Date(), // TODO: Get when did the danmaku send.
			}));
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

	const player = shallowRef<shaka.Player>();
	const playerVersion = ref("");

	// 同一分 P 的分片共用签名目录，过期后换取新清单并恢复位置。
	const SOURCE_REFRESH_WINDOW_MS = 60_000;
	const SOURCE_REFRESH_BACKOFF_MS = [2000, 5000];
	const playbackError = ref(false);
	let loadedSource = props.src;
	let refreshing: { controller: AbortController; forced: boolean } | undefined;
	let refreshAttempts: number[] = [];
	let badHttpStatusCode: number | undefined;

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

	/**
	 * 判断 Shaka 报告的错误是否为资源返回 HTTP 403。
	 * @param error - Shaka 错误信息。
	 * @returns 资源是否拒绝了请求？
	 */
	const isForbiddenPlaybackError = (error: unknown) => {
		const detail = error as { code?: number; data?: unknown[] } | null;
		return detail?.code === badHttpStatusCode && detail?.data?.[1] === 403;
	};

	const stopSourceRefresh = () => {
		playbackError.value = true;
		splash.value = false;
		waiting.value = false;
		playing.value = false;
		video.value?.pause();
	};

	/**
	 * 为当前分 P 换取签名清单，加载后恢复之前的播放位置。
	 * @param force - 是否因分片或清单返回 403 强制刷新？
	 */
	const refreshExpiredSource = async (force = false) => {
		if (refreshing) {
			refreshing.forced ||= force;
			return;
		}
		const signed = parseSignedManifestSource(loadedSource);
		if (!signed || !force && signed.expires > Date.now() / 1000 + 30 || playbackError.value || !player.value || !video.value) return;
		const currentRefresh = { controller: new AbortController(), forced: force };
		const { signal } = currentRefresh.controller;
		refreshing = currentRefresh;
		const assetId = props.assetId ?? signed.assetId;
		const element = video.value;
		const instance = player.value;
		const videoId = props.videoId;
		const position = element.currentTime;
		const resume = playing.value || !element.paused;

		try {
			for (let attempt = 0; attempt < SOURCE_REFRESH_BACKOFF_MS.length && !signal.aborted; attempt++) {
				const since = Date.now() - SOURCE_REFRESH_WINDOW_MS;
				refreshAttempts = refreshAttempts.filter(attempt => attempt > since);
				const backoff = SOURCE_REFRESH_BACKOFF_MS[refreshAttempts.length];
				if (backoff === undefined) {
					stopSourceRefresh();
					return;
				}

				await delay(backoff);
				if (signal.aborted) return;
				refreshAttempts.push(Date.now());

				try {
					const link = await api.video.refreshVideoAssetLink(assetId, videoId, signal);
					if (signal.aborted) return;
					loadedSource = link;
					await instance.load(link, position);
				} catch (error) {
					if (signal.aborted) return;
					console.error("Playback link refresh failed:", error);
					const response = error as { statusCode?: number } | null;
					if (response?.statusCode === 403) {
						stopSourceRefresh();
						return;
					}
					if (!currentRefresh.forced && !isForbiddenPlaybackError(error)) return;
					continue;
				}

				if (resume && !signal.aborted)
					await element.play().catch(error => console.error("Failed to resume playback:", error));
				return;
			}

			if (!signal.aborted) stopSourceRefresh();
		} finally {
			if (refreshing === currentRefresh) refreshing = undefined;
		}
	};

	// 切换分 P 时不重新挂载播放器，直接原地加载新的视频源。
	watch(() => props.src, async src => {
		if (!src || src === loadedSource) return;
		refreshing?.controller.abort();
		refreshing = undefined;
		refreshAttempts = [];
		playbackError.value = false;
		loadedSource = src;
		if (!player.value || !video.value) return;
		waiting.value = true;
		const resume = playing.value || !video.value.paused;
		currentTime.value = 0;
		try {
			await player.value.load(src);
			if (resume) await video.value.play();
		} catch (error) {
			if (isForbiddenPlaybackError(error) && src === loadedSource)
				await refreshExpiredSource(true);
			else
				console.error("ERROR", "Failed to load the video:", error);
		}
	});

	onMounted(async () => {
		if (!video.value) return;
		onCanPlay({ target: video.value });

		if (environment.client) {
			const shaka = (await import("shaka-player")).default; // 由于 Shaka Player 无法在服务端下渲染，因此必须动态导入。
			badHttpStatusCode = shaka.util.Error.Code.BAD_HTTP_STATUS;
			player.value = new shaka.Player();
			player.value.attach(video.value);
			const eventManager = new shaka.util.EventManager();

			playerVersion.value = shaka.Player.version;

			/**
			 * 设置 Shaka Player。
			 */
			player.value.configure({
				abr: {
					enabled: autoQuality.value,
					defaultBandwidthEstimate: 10_000_000, // 提高初始带宽估计（10 Mbps），避免未支持 Network Information API 的浏览器首播落入低清档。
				},
				manifest: {
					dash: {
						ignoreMinBufferTime: true, // @see https://shaka-player-demo.appspot.com/docs/api/
					},
				},
			});

			/**
			 * 监听首次加载完毕。
			 */
			eventManager.listenOnce(video.value, "canplaythrough", () => {
				currentTime.value = video.value!.currentTime;
				splash.value = false;
			});

			/**
			 * 监听轨道变化事件。
			 */
			eventManager.listen(player.value, "trackschanged", () => {
				tracks.value = player.value!.getVariantTracks();
				activeTrack.value = tracks.value.find(e => e.active)!;
			});

			/**
			 * 监听自动质量变化事件。
			 */
			eventManager.listen(player.value, "adaptation", e => {
				activeTrack.value = e.newTrack;
			});

			/**
			 * 监听手动质量变化事件。
			 */
			eventManager.listen(player.value, "variantchanged", e => {
				activeTrack.value = e.newTrack;
			});

			/**
			 * 监听错误事件。
			 */
			eventManager.listen(video.value, "play", () => void refreshExpiredSource(false));
			eventManager.listen(player.value, "error", e => {
				if (isForbiddenPlaybackError(e.detail))
					void refreshExpiredSource(true);
				else
					console.error("Error Code:", e.detail.code, "Object:", e.detail);
			});

			/**
			 * 加载视频。
			 */
			const initialSource = loadedSource;
			try {
				await player.value.load(initialSource);
				if (!autoQuality.value)
					for (let id = 0; id < tracks.value.length; id++)
						if (tracks.value[id].height === playerConfig.quality.preferred) {
							player.value.selectVariantTrack(tracks.value[id], true);
							break;
						}
			} catch (error) {
				if (isForbiddenPlaybackError(error) && initialSource === loadedSource)
					await refreshExpiredSource(true);
				else
					console.error("ERROR", "Failed to load the video:", error);
			}
		}
	});

	onBeforeUnmount(async () => {
		refreshing?.controller.abort();
		clearInterval(qualitySwitchIntervalId);
		if (player.value) {
			await player.value.destroy();
			player.value = undefined;
		}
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
	let qualitySwitchId = 0;

	/**
	 * 缓冲区间中是否包含从指定时间开始足够长的连续缓冲？
	 * @param ranges - Shaka 报告的缓冲区间。
	 * @param time - 当前播放位置（秒）。
	 * @param duration - 视频总时长（秒）。
	 * @returns 是否已缓冲足够？
	 */
	function hasBufferAhead(ranges: shaka.extern.BufferedRange[], time: number, duration: number) {
		const target = Math.min(time + QUALITY_SWITCH_READY_AHEAD, duration || Infinity);
		return ranges.some(range => range.start <= time + 0.1 && range.end >= target - 0.1);
	}

	/**
	 * 新画质是否已可以在当前播放位置同步播放音频和画面？\
	 * 分别检查视频轨与音频轨的缓冲，避免只有音频可播时提前结束等待。
	 * @param element - 视频元素。
	 * @param instance - Shaka 播放器实例。
	 * @returns 是否可以播放？
	 */
	function isQualitySwitchReady(element: HTMLVideoElement, instance: shaka.Player) {
		if (element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
		const { video: videoRanges, audio: audioRanges, total } = instance.getBufferedInfo();
		const time = element.currentTime, duration = element.duration;
		return hasBufferAhead(videoRanges.length > 0 ? videoRanges : total, time, duration) &&
			hasBufferAhead(audioRanges.length > 0 ? audioRanges : total, time, duration);
	}

	/**
	 * 原地跳转一次以刷新视频解码器，并等待新画质的画面在当前位置解码完成。\
	 * 清空缓冲后直接接续播放时，解码器可能仍停留在旧画质的帧上，导致画面卡住而音频继续播放。
	 * @param element - 视频元素。
	 */
	function flushVideoDecoder(element: HTMLVideoElement) {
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
	 * @param element - 视频元素。
	 * @param instance - Shaka 播放器实例。
	 * @param switchId - 本次切换的序号，用于丢弃已被后续切换取代的检查。
	 * @param startTime - 本次切换开始的时间戳（毫秒）。
	 * @param cleared - 是否已观察到旧画质缓冲被清空？
	 */
	function pollQualitySwitch(element: HTMLVideoElement, instance: shaka.Player, switchId: number, startTime: number, cleared: boolean) {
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
		video.value?.play().catch(error => {
			playing.value = false;
			console.error("Failed to resume after quality switch:", error);
		});
	}

	/**
	 * 手动切换画质：立即暂停并清空缓冲进入加载等待状态，待当前播放位置的新画质缓冲足够后再恢复播放。\
	 * 等待期间允许拖动进度条，完成判定始终基于拖动后的播放位置；等待期间的播放请求会被推迟到加载完成后执行。
	 * @param track - 目标画质轨道。
	 */
	function switchQualityManually(track: shaka.extern.Track) {
		const element = video.value, instance = player.value;
		if (!element || !instance || track.id === activeTrack.value?.id) return;
		// 连续切换时第一次切换已暂停视频，需沿用最初的播放状态。
		resumeAfterQualitySwitch ||= !element.paused;
		element.pause();
		qualitySwitching.value = true;
		instance.selectVariantTrack(track, true);
		pollQualitySwitch(element, instance, ++qualitySwitchId, Date.now(), false);
	}

	/**
	 * 视频开始播放事件；手动切换画质加载期间推迟播放，待新画质就绪后再继续。
	 */
	function onPlay() {
		if (qualitySwitching.value) {
			resumeAfterQualitySwitch = true;
			video.value?.pause();
		}
		playing.value = true;
	}

	/**
	 * 视频暂停事件；手动切换画质加载期间的暂停由切换逻辑发起，不改变用户期望的播放状态。
	 */
	function onPause() {
		if (!qualitySwitching.value) playing.value = false;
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
		if (!video.value || !player.value) return;
		player.value.configure({ abr: { enabled: autoQuality } });
		playerConfig.quality.auto = autoQuality;
	});

	watch(showStats, showStats => {
		if (showStats) {
			getStats();
			refreshStatsIntervalId.value = setInterval(() => { getStats(); }, 1000);
		} else clearInterval(refreshStatsIntervalId.value);
	});

	const statsPlayer = ref({ manifestType: "", streamBandwidth: 0, estimatedBandwidth: 0, resolution: { width: 0, height: 0 }, frames: { decoded: 0, dropped: 0 } });
	const statsVideo = ref({ codec: "", mimeType: "", bitRate: 0, resolution: { width: 0, height: 0 }, frameRate: 0 });
	const statsAudio = ref({ codec: "", mimeType: "", bitRate: 0, sampleRate: 0 });

	/**
	 * 获取视频详细信息
	 */
	function getStats() {
		if (!player.value || !video.value) return;
		const stats = player.value?.getStats();
		if (!stats) return;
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
			manifestType: player.value.getManifestType() ?? "",
			streamBandwidth: stats.streamBandwidth ?? 0,
			estimatedBandwidth: stats.estimatedBandwidth ?? 0,
			resolution: { width: stats.width ?? 0, height: stats.height ?? 0 },
			frames: {
				decoded: stats.decodedFrames ?? 0,
				dropped: stats.droppedFrames ?? 0,
			},
		});
	}

	/**
	 * 当视频已经准备好可以播放时执行的事件。
	 * @param e - 普通事件。
	 */
	function onCanPlay(e: Event | { target: EventTarget }) {
		const video = e.target as HTMLVideoElement;
		if (!qualitySwitching.value) playing.value = !video.paused;
		duration.value = video.duration;
		video.preservesPitch = preservesPitch.value;
		video.volume = volume.value ** 2; // 使用对数音量。
		video.muted = muted.value;
		waiting.value = false;
		updateBuffered();
	}

	/**
	 * 视频时间码变化事件。
	 * @param e - 普通事件。
	 */
	async function onTimeUpdate(e: Event) {
		const video = e.target as HTMLVideoElement;
		isTimeUpdating.value = true;
		currentTime.value = video.currentTime;
		await nextTick();
		isTimeUpdating.value = false;
		ended.value = false;
	}

	/**
	 * 更新缓冲进度。
	 */
	function updateBuffered() {
		if (!video.value) return;
		const videoBuffered = video.value.buffered;
		buffered.value = forMap(videoBuffered.length, index => [videoBuffered.start(index), videoBuffered.end(index)]);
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

	/**
	 * 切换全屏。
	 * @param isFullBrowser - 是否是网页全屏？
	 */
	async function toggleFullscreen(isFullBrowser: boolean = false) {
		// 触发全屏 API
		if (fullscreen.value)
			await exitFullscreen();
		else if (!isFullBrowser)
			await enterFullscreen();

		// 处理 tab 失能问题（不然全屏状态下按 tab 键甚至会聚焦到评论区去）
		if (playerVideoMain.value)
			for (const element of document.getElementById("root")?.querySelectorAll("*") ?? []) {
				if (!(element instanceof HTMLElement) || playerVideoMain.value.contains(element)) continue;
				if (!fullscreen.value) {
					if (element.tabIndex === -1) continue;
					if (!element.getAttribute("tabIndex")) element.dataset.defaultTabIndex = "true";
					element.dataset.tabIndex = String(element.tabIndex);
					element.tabIndex = -1;
				} else {
					if (element.dataset.tabIndex === undefined) continue;
					if (!element.dataset.defaultTabIndex)
						element.tabIndex = parseInt(element.dataset.tabIndex, 10);
					else
						element.removeAttribute("tabIndex");
					delete element.dataset.tabIndex;
					delete element.dataset.defaultTabIndex;
				}
			}

		// 启动视图过渡动画
		startViewTransition(() => {
			fullscreen.value = !fullscreen.value;
		});
	}

	/**
	 * 给视频截个图。
	 * @param scale - 截图缩放比率，默认为 1。
	 * @returns 截图后的图片元素。
	 */
	async function getScreenshot(scale: number = 1) {
		if (!video.value) return;

		const canvas = document.createElement("canvas");
		canvas.width = video.value.clientWidth * scale;
		canvas.height = video.value.clientHeight * scale;
		canvas.getContext("2d")!.drawImage(video.value, 0, 0, canvas.width, canvas.height);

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
								<td>Shaka Player {{ playerVersion }}</td>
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
					ref="video"
					class="player"
					:class="videoFilterClass"
					:style="videoFilterStyle"
					@play="onPlay"
					@pause="onPause"
					@ratechange="(video!.playbackRate !== 0) && (playbackRate = video!.playbackRate)"
					@timeupdate="onTimeUpdate"
					@canplay="onCanPlay"
					@progress="updateBuffered"
					@ended="ended = true"
					@waiting="waiting = true"
					:autoplay="settings.autoplay"
					playsinline
				></video>
				<Contents>
					<PlayerVideoDanmaku
						v-model="willSendDanmaku"
						:comments="initialDanmaku"
						:media="video"
						:hidden="!showDanmaku"
						:style="{ opacity: settings.danmaku.opacity }"
					/>
					<PlayerVideoSplash v-model="splash" />
					<div v-if="playbackError" class="playback-error" role="alert">{{ t("player.error.loadMedia") }}</div>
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
				:key="tracks.length"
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

		video {
			$turned: ":where(:is(.rotate-180, .h-flip.v-flip):not(.rotate-180.h-flip.v-flip))";
			width: 100cqw;
			height: 100cqh;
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

			.waiting,
			.playback-error {
				@include flex-center;
				pointer-events: none;
			}

			.playback-error {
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
